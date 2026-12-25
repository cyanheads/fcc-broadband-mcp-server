/**
 * @fileoverview Tests for the fcc_search_providers tool.
 * @module tests/tools/search-providers.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchProvidersTool } from '@/mcp-server/tools/definitions/search-providers.tool.js';
import type { ProviderRecord, ProviderSearchResult } from '@/services/open-data/types.js';

const mockSearchProviders = vi.fn();

vi.mock('@/services/open-data/open-data-service.js', () => ({
  getOpenDataService: () => ({ searchProviders: mockSearchProviders }),
}));

const MOCK_PROVIDERS: ProviderRecord[] = [
  {
    hoconum: '130152',
    holdingCompanyName: 'Comcast',
    statesServed: ['WA', 'CA'],
    techCodes: ['41', '50'],
  },
];

/** A complete scan returning `providers` — the shape the mirror path produces. */
function completeScan(providers: ProviderRecord[] = MOCK_PROVIDERS): ProviderSearchResult {
  return { matched: providers.length, providers, scanRowCap: 500, scanTruncated: false };
}

/** A live scan that filled its window, so `providers` is a sample of the match. */
function sampledScan(providers: ProviderRecord[] = MOCK_PROVIDERS): ProviderSearchResult {
  return { matched: providers.length, providers, scanRowCap: 1_000, scanTruncated: true };
}

describe('searchProvidersTool', () => {
  it('rejects unknown states with recovery on both surfaces before service I/O', async () => {
    const result = await runToolContract(searchProvidersTool, { state: 'ZZ' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'unknown_state' } },
    });
    expect(JSON.stringify(result.content)).toContain('USPS');
    expect(mockSearchProviders).not.toHaveBeenCalled();
  });

  it('omits blank name fragments from the service query and both response surfaces', async () => {
    const result = await runToolContract(searchProvidersTool, { name_search: '   ' });
    expect(mockSearchProviders).toHaveBeenCalledWith({ limit: 50, offset: 0 }, expect.anything());
    expect(result.structuredContent).toMatchObject({ appliedFilters: {} });
    expect(result.structuredContent).not.toHaveProperty('appliedFilters.nameSearch');
    expect(JSON.stringify(result.content)).not.toContain('Name search');
  });

  it('reports county and market scope and the live cap on both surfaces', async () => {
    mockSearchProviders.mockResolvedValue(sampledScan());
    const result = await runToolContract(searchProvidersTool, {
      county_fips: '28115',
      state: 'MS',
      market: 'consumer',
      tech_filter: ['50'],
    });
    expect(mockSearchProviders).toHaveBeenCalledWith(
      {
        countyFips: '28115',
        state: 'MS',
        market: 'consumer',
        techCodes: ['50'],
        limit: 50,
        offset: 0,
      },
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({
      scanTruncated: true,
      appliedFilters: { countyFips: '28115', state: 'MS', market: 'consumer', techFilter: ['50'] },
    });
    expect(result.structuredContent).not.toHaveProperty('totalCount');
    const content = JSON.stringify(result.content);
    for (const fragment of [
      '28115',
      'consumer',
      'Upstream scan truncated',
      'at least one matching block',
    ]) {
      expect(content).toContain(fragment);
    }
  });

  it('rejects a county from a different state with recovery before service I/O', async () => {
    const result = await runToolContract(searchProvidersTool, {
      county_fips: '28115',
      state: 'WA',
    });
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'county_state_mismatch' } },
    });
    expect(JSON.stringify(result.content)).toContain('Omit state');
    expect(mockSearchProviders).not.toHaveBeenCalled();
  });

  it.each([{ county_fips: '2811' }, { market: 'residential' }])(
    'rejects invalid filing filters before service I/O: %j',
    async (input) => {
      const result = await runToolContract<Parameters<typeof runToolContract>[0]>(
        searchProvidersTool,
        input,
      );
      expect(result.isError).toBe(true);
      expect(mockSearchProviders).not.toHaveBeenCalled();
    },
  );

  it('forwards offset and renders continuation and exhausted pages', async () => {
    mockSearchProviders.mockResolvedValue({ ...completeScan(), matched: 3 });
    const result = await runToolContract(searchProvidersTool, { offset: 1, limit: 1 });
    expect(result.structuredContent).toMatchObject({ offset: 1, nextOffset: 2 });
    expect(JSON.stringify(result.content)).toContain('Next offset');
    expect(mockSearchProviders).toHaveBeenCalledWith(
      expect.objectContaining({ offset: 1 }),
      expect.anything(),
    );
    mockSearchProviders.mockResolvedValue({ ...completeScan([]), matched: 3 });
    const end = await runToolContract(searchProvidersTool, { offset: 3 });
    expect(JSON.stringify(end.content)).toContain('exhausted');
    expect(JSON.stringify(end.content)).not.toContain('No providers matched');
  });

  it('reports a clamped limit alongside the live sample disclosure without continuation', async () => {
    mockSearchProviders.mockResolvedValue(sampledScan());
    const result = await runToolContract(searchProvidersTool, { limit: 201, tech_filter: [] });
    expect(mockSearchProviders).toHaveBeenCalledWith({ limit: 200, offset: 0 }, expect.anything());
    const notice = (result.structuredContent as { notice: string }).notice;
    expect(notice).toContain('Requested limit 201 exceeds the page cap of 200');
    expect(notice).toContain('the upstream sample may differ between calls');
    expect(JSON.stringify(result.content)).toContain(notice);
    expect(result.structuredContent).not.toHaveProperty('nextOffset');
  });
  it.each([false, true])('renders provider search filters when populated=%s', async (filtered) => {
    mockSearchProviders.mockResolvedValue({ providers: MOCK_PROVIDERS, matched: 1 });
    const result = await runToolContract(
      searchProvidersTool,
      filtered ? { name_search: 'Comcast', state: 'WA', tech_filter: ['50'] } : {},
    );
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ totalFound: 1 });
    const rendered = JSON.stringify(result.content);
    if (filtered) {
      for (const value of ['Name search:', 'Comcast', 'State:** WA', 'Tech filter:** 50'])
        expect(rendered).toContain(value);
    } else expect(rendered).toContain('Applied Filters:** none');
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchProviders.mockResolvedValue(completeScan());
  });

  it.each(['AS', 'GU', 'MP', 'PR', 'VI'])(
    'accepts territory %s without narrowing its national footprint',
    async (state) => {
      const result = await runToolContract(searchProvidersTool, { state });
      expect(result.isError).not.toBe(true);
      expect(mockSearchProviders).toHaveBeenCalledWith(
        expect.objectContaining({ state }),
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        providers: [{ statesServed: ['WA', 'CA'] }],
      });
      expect(JSON.stringify(result.content)).toContain('WA, CA');
    },
  );

  it.each([-1, 0.5])('rejects invalid offset %s before the service', async (offset) => {
    const result = await runToolContract(searchProvidersTool, { offset });
    expect(result.isError).toBe(true);
    expect(mockSearchProviders).not.toHaveBeenCalled();
  });

  it('treats blank state, county_fips, and market as unset while rejecting whitespace-only', async () => {
    const result = await runToolContract(searchProvidersTool, {
      state: '',
      county_fips: '',
      market: '',
    });
    expect(result.isError).toBeFalsy();
    expect(mockSearchProviders).toHaveBeenCalledWith({ limit: 50, offset: 0 }, expect.anything());
    expect(result.structuredContent).toMatchObject({ appliedFilters: {} });
    expect(JSON.stringify(result.content)).toContain('Applied Filters:** none');

    for (const bad of [{ state: '   ' }, { county_fips: '   ' }, { market: '   ' }]) {
      const invalid = await runToolContract(searchProvidersTool, bad as never);
      expect(invalid.isError).toBe(true);
      expect(invalid.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams },
      });
    }
  });

  it.each(['mt', 'Mt', 'MT'])(
    'normalizes state=%s to uppercase MT across service call and both surfaces',
    async (state) => {
      const result = await runToolContract(searchProvidersTool, { state, market: '' });
      expect(result.isError).toBeFalsy();
      expect(mockSearchProviders).toHaveBeenCalledWith(
        { state: 'MT', limit: 50, offset: 0 },
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({ appliedFilters: { state: 'MT' } });
      expect(JSON.stringify(result.content)).toContain('State:** MT');
    },
  );

  it.each(['zz', 'Zz'])(
    'rejects unknown lowercase/mixed state %s with unknown_state',
    async (state) => {
      const result = await runToolContract(searchProvidersTool, { state });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'unknown_state' } },
      });
      expect(mockSearchProviders).not.toHaveBeenCalled();
    },
  );

  it('rejects a county mismatched with a lowercase state using county_state_mismatch', async () => {
    const result = await runToolContract(searchProvidersTool, {
      state: 'wa',
      county_fips: '06037',
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        message: expect.stringContaining('"WA"'),
        data: { reason: 'county_state_mismatch' },
      },
    });
    expect(mockSearchProviders).not.toHaveBeenCalled();
  });

  it.each(['m', 'USA', '12', ' WA'])(
    'rejects malformed state %j with InvalidParams',
    async (state) => {
      const result = await runToolContract(searchProvidersTool, { state });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams },
      });
      expect(mockSearchProviders).not.toHaveBeenCalled();
    },
  );

  it('returns providers for a name search', async () => {
    const ctx = createMockContext({ errors: searchProvidersTool.errors });
    const input = searchProvidersTool.input.parse({ name_search: 'Comcast' });
    const result = await searchProvidersTool.handler(input, ctx);
    expect(result.providers).toHaveLength(1);
    expect(result.providers[0]!.hoconum).toBe('130152');
    expect(result.totalFound).toBe(1);
  });

  it('returns empty result with notice in enrichment when no providers found', async () => {
    mockSearchProviders.mockResolvedValue(completeScan([]));
    const ctx = createMockContext({ errors: searchProvidersTool.errors });
    const input = searchProvidersTool.input.parse({
      name_search: 'NonexistentISP',
      state: 'WA',
    });
    const result = await searchProvidersTool.handler(input, ctx);
    expect(result.providers).toHaveLength(0);
    expect(result.totalFound).toBe(0);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.notice).toBeDefined();
    expect(enrichment.notice).toContain('NonexistentISP');
  });

  it('notices an empty unfiltered search without naming absent criteria', async () => {
    mockSearchProviders.mockResolvedValue(completeScan([]));
    const ctx = createMockContext({ errors: searchProvidersTool.errors });
    const input = searchProvidersTool.input.parse({});
    await searchProvidersTool.handler(input, ctx);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.notice).toContain('No providers matched.');
    expect(enrichment.notice).not.toContain('undefined');
  });

  it('points an empty name-plus-filing search at the whole-company answer', async () => {
    mockSearchProviders.mockResolvedValue(completeScan([]));
    const ctx = createMockContext({ errors: searchProvidersTool.errors });
    const input = searchProvidersTool.input.parse({ name_search: 'Comcast', tech_filter: ['40'] });
    await searchProvidersTool.handler(input, ctx);

    /*
     * The filters meet on one deployment filing, and a holding company number
     * can file a technology under an acquired brand name — so this pairing comes
     * back empty while each half matches alone. Generic "remove filters"
     * guidance leaves the caller believing the company lacks the technology.
     */
    const notice = getEnrichment(ctx).notice as string;
    expect(notice).toContain('one deployment filing together');
    expect(notice).toContain('acquired brand name');
    expect(notice).toContain('name="Comcast" alone');
  });

  it('gives generic filter guidance for an empty search with no name', async () => {
    mockSearchProviders.mockResolvedValue(completeScan([]));
    const ctx = createMockContext({ errors: searchProvidersTool.errors });
    const input = searchProvidersTool.input.parse({ state: 'WA', tech_filter: ['60'] });
    await searchProvidersTool.handler(input, ctx);

    const notice = getEnrichment(ctx).notice as string;
    expect(notice).toContain('Try a shorter name fragment or remove filters.');
    expect(notice).not.toContain('acquired brand name');
  });

  it('omits optional params from service call when not provided', async () => {
    const ctx = createMockContext({ errors: searchProvidersTool.errors });
    const input = searchProvidersTool.input.parse({ limit: 50 });
    await searchProvidersTool.handler(input, ctx);
    const callArgs = mockSearchProviders.mock.calls[0]![0] as Record<string, unknown>;
    expect(callArgs).not.toHaveProperty('nameSearch');
    expect(callArgs).not.toHaveProperty('state');
    expect(callArgs).not.toHaveProperty('techCodes');
    expect(callArgs).toHaveProperty('limit', 50);
  });

  it('passes filters to service correctly', async () => {
    const ctx = createMockContext({ errors: searchProvidersTool.errors });
    const input = searchProvidersTool.input.parse({
      name_search: 'Comcast',
      state: 'WA',
      tech_filter: ['50'],
      limit: 10,
    });
    await searchProvidersTool.handler(input, ctx);
    expect(mockSearchProviders).toHaveBeenCalledWith(
      expect.objectContaining({
        nameSearch: 'Comcast',
        state: 'WA',
        techCodes: ['50'],
        limit: 10,
      }),
      ctx,
    );
  });

  describe('sample disclosure', () => {
    it('reports the match count when the scan read every matching row', async () => {
      const ctx = createMockContext({ errors: searchProvidersTool.errors });
      await searchProvidersTool.handler(searchProvidersTool.input.parse({ state: 'WA' }), ctx);

      const enrichment = getEnrichment(ctx);
      expect(enrichment.totalCount).toBe(1);
      expect(enrichment.scanTruncated).toBeUndefined();
      expect(enrichment.scanRowCap).toBeUndefined();
    });

    it('withholds the match count and flags the scan when the window filled', async () => {
      mockSearchProviders.mockResolvedValue(sampledScan());
      const ctx = createMockContext({ errors: searchProvidersTool.errors });
      await searchProvidersTool.handler(searchProvidersTool.input.parse({ state: 'WA' }), ctx);

      const enrichment = getEnrichment(ctx);
      // A count taken from a partial scan is not the match count.
      expect(enrichment.totalCount).toBeUndefined();
      expect(enrichment.scanTruncated).toBe(true);
      expect(enrichment.scanRowCap).toBe(1_000);
      expect(enrichment.notice).toContain('sample');
      expect(enrichment.notice).toContain('1,000');
      expect(enrichment.notice).toContain('FCC_MIRROR_ENABLED');
    });

    it('scopes the sample to which companies came back, not what each one reports', async () => {
      mockSearchProviders.mockResolvedValue(sampledScan());
      const ctx = createMockContext({ errors: searchProvidersTool.errors });
      await searchProvidersTool.handler(searchProvidersTool.input.parse({ state: 'WA' }), ctx);

      /*
       * One account of what is and is not complete: the notice that calls the
       * list a sample has to say the per-provider detail is not one, or a reader
       * carries the caveat onto fields it does not cover.
       */
      const notice = getEnrichment(ctx).notice as string;
      expect(notice).toContain('complete national states and technologies');
      expect(notice).toContain('missing is companies, not detail');
    });

    it('settles every per-provider field as either whole-company or window-scoped', () => {
      const provider = searchProvidersTool.output.shape.providers.element;
      const described = (key: 'holdingCompanyName' | 'statesServed' | 'techCodes'): string =>
        provider.shape[key].description ?? '';

      // Resolved per company: every filtered search hands back a footprint
      // wider than its own filter, so the field says so where the reader meets it.
      expect(described('statesServed')).toContain('complete footprint');
      expect(described('statesServed')).toContain('Not narrowed by the state filter');
      expect(described('techCodes')).toContain('Not narrowed by tech_filter');
      // The one place a reader can see why fcc_get_provider may report fewer.
      expect(described('techCodes')).toContain('fcc_get_provider');

      // Read off the matched rows, not resolved: a hoconum can carry more than
      // one filed name, and this is the one the search matched.
      expect(described('holdingCompanyName')).toContain('deployment rows this search matched');
      expect(described('holdingCompanyName')).toContain('more than one name');
    });

    it('discloses the cap and the sample together when both apply', async () => {
      const providers = Array.from({ length: 5 }, (_, i) => ({
        hoconum: `13000${i}`,
        holdingCompanyName: `Provider ${i}`,
        statesServed: ['WA'],
        techCodes: ['50'],
      }));
      mockSearchProviders.mockResolvedValue({
        matched: 461,
        providers,
        scanRowCap: 1_000,
        scanTruncated: true,
      });
      const ctx = createMockContext({ errors: searchProvidersTool.errors });
      await searchProvidersTool.handler(
        searchProvidersTool.input.parse({ name_search: 'Tele', limit: 5 }),
        ctx,
      );

      const enrichment = getEnrichment(ctx);
      expect(enrichment.truncated).toBe(true);
      expect(enrichment.shown).toBe(5);
      expect(enrichment.cap).toBe(5);
      expect(enrichment.notice).toContain('Showing 5 of the 461');
      expect(enrichment.notice).toContain('sample');
    });

    it('does not flag truncation when the matches fit inside the limit', async () => {
      const ctx = createMockContext({ errors: searchProvidersTool.errors });
      await searchProvidersTool.handler(
        searchProvidersTool.input.parse({ name_search: 'Comcast', limit: 1 }),
        ctx,
      );

      const enrichment = getEnrichment(ctx);
      // One match, one slot — the list was filled, not cut short.
      expect(enrichment.truncated).toBeUndefined();
      expect(enrichment.notice).toBeUndefined();
    });

    it('renders the sample disclosure into content[] via the enrichment trailer', () => {
      const trailer = searchProvidersTool.enrichmentTrailer;
      expect(trailer?.scanTruncated?.label).toBe('Upstream scan truncated');
      expect(trailer?.scanRowCap?.render?.(1_000)).toBe('**Scan row ceiling:** 1,000');
    });
  });

  it('formats output with hoconum and provider names', () => {
    const output = {
      offset: 0,
      providers: MOCK_PROVIDERS,
      totalFound: 1,
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
    };
    const blocks = searchProvidersTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('130152');
    expect(text).toContain('Comcast');
    expect(text).toContain('WA, CA');
    expect(text).toContain('41, 50');
    expect(text).toContain('Returned:** 1');
  });

  it('declares the non-retryable live_search_timeout contract entry', () => {
    const entry = searchProvidersTool.errors?.find((e) => e.reason === 'live_search_timeout');
    expect(entry).toBeDefined();
    expect(entry?.code).toBe(JsonRpcErrorCode.Timeout);
    expect(entry?.retryable).toBe(false);
    expect(entry?.recovery).toContain('FCC_MIRROR_ENABLED');
    // Narrowing the input does not decide whether the query completes (issue #18).
    expect(entry?.recovery).not.toContain('state filter');
    // OpenDataService raises it, not the handler — the marker is what keeps the
    // unthrown-reason lint from reading the entry as dead.
    expect(entry?.thrownBy).toBe('service');
  });

  it('advertises no failure for a search that matches nothing', () => {
    // An empty match is a successful empty result carrying a notice. A declared
    // not-found reason would tell a client to plan for a failure no caller can
    // observe.
    const codes = (searchProvidersTool.errors ?? []).map((e) => e.code);
    expect(codes).not.toContain(JsonRpcErrorCode.NotFound);
  });

  it('formats empty provider list with fallback text', () => {
    const output = {
      providers: [],
      offset: 0,
      totalFound: 0,
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
    };
    const blocks = searchProvidersTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('No providers matched the search criteria.');
  });
});
