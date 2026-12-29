/**
 * @fileoverview Tests for the fcc_find_underserved tool.
 * @module tests/tools/find-underserved.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findUnderservedTool } from '@/mcp-server/tools/definitions/find-underserved.tool.js';
import { runToolContract } from './run-tool-contract.js';

const mockGetAreaStatsByType = vi.fn();
const mockGetGeographyNames = vi.fn();

vi.mock('@/services/open-data/open-data-service.js', () => ({
  getOpenDataService: () => ({
    getAreaStatsByType: mockGetAreaStatsByType,
    getGeographyNames: mockGetGeographyNames,
  }),
}));

const MOCK_STATS = [
  {
    id: '28049',
    noCoverage: 30000,
    oneProvider: 20000,
    twoProviders: 5000,
    threeOrMore: 1000,
    total: 56000,
  },
  {
    id: '28071',
    noCoverage: 15000,
    oneProvider: 10000,
    twoProviders: 3000,
    threeOrMore: 500,
    total: 28500,
  },
  {
    id: '28001',
    noCoverage: 5000,
    oneProvider: 8000,
    twoProviders: 2000,
    threeOrMore: 500,
    total: 15500,
  },
];

/** One genuinely underserved area alongside two that are fully covered. */
const WITH_FULLY_COVERED = [
  {
    id: '28049',
    noCoverage: 30000,
    oneProvider: 20000,
    twoProviders: 5000,
    threeOrMore: 1000,
    total: 56000,
  },
  {
    id: '53001',
    noCoverage: 0,
    oneProvider: 1200,
    twoProviders: 800,
    threeOrMore: 400,
    total: 2400,
  },
  {
    id: '53003',
    noCoverage: 0,
    oneProvider: 900,
    twoProviders: 600,
    threeOrMore: 300,
    total: 1800,
  },
];

/** The scan envelope getAreaStatsByType returns — complete unless overridden. */
function scan(
  stats: unknown[],
  overrides: { scanTruncated?: boolean; scanRowCap?: number } = {},
): Record<string, unknown> {
  return { stats, scanTruncated: false, scanRowCap: 50_000, ...overrides };
}

describe('findUnderservedTool', () => {
  it('pages the global ranking and distinguishes exhausted pages on both surfaces', async () => {
    const page = await runToolContract(findUnderservedTool, { offset: 1, limit: 1 });
    expect(page.structuredContent).toMatchObject({
      offset: 1,
      nextOffset: 2,
      areas: [{ id: '28071', rank: 2 }],
    });
    expect(JSON.stringify(page.content)).toContain('Next offset');
    const end = await runToolContract(findUnderservedTool, { offset: 3, limit: 1 });
    expect(end.structuredContent).toMatchObject({ offset: 3, areas: [] });
    expect(JSON.stringify(end.content)).toContain('exhausted');
    expect(JSON.stringify(end.content)).not.toContain('No underserved areas found');
  });

  it('reports a clamp without continuation when the complete ranking fits', async () => {
    const result = await runToolContract(findUnderservedTool, { limit: 1001 });
    const page = result.structuredContent as { areas: { rank: number }[]; notice: string };
    expect(page.areas.map(({ rank }) => rank)).toEqual([1, 2, 3]);
    expect(page).not.toHaveProperty('nextOffset');
    expect(page.notice).toContain('Requested limit 1001 exceeds the page cap of 1000');
    expect(JSON.stringify(result.content)).toContain(page.notice);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAreaStatsByType.mockResolvedValue(scan(MOCK_STATS));
    mockGetGeographyNames.mockResolvedValue(new Map());
  });

  it('uses CBSA state membership and discloses unknown membership alongside paging', async () => {
    mockGetAreaStatsByType.mockResolvedValue({
      ...scan(MOCK_STATS),
      cbsaMembership: { names: new Map([['28071', 'A metro, MS']]), unresolvedIds: ['37770'] },
    });
    const result = await runToolContract(findUnderservedTool, {
      geography_type: 'cbsa',
      state: 'MS',
      limit: 1,
    });
    const [options] = mockGetAreaStatsByType.mock.calls[0]!;
    expect(options).toMatchObject({ cbsaState: 'MS' });
    expect(options).not.toHaveProperty('stateFipsPrefix');
    for (const fragment of ['whole CBSA', '37770', 'Continue with offset=1']) {
      expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(fragment));
      expect(JSON.stringify(result.content)).toContain(fragment);
    }
  });

  it.each([
    ['AS', '60'],
    ['GU', '66'],
    ['MP', '69'],
    ['PR', '72'],
    ['VI', '78'],
  ])('forwards territory %s with prefix %s', async (state, prefix) => {
    const result = await runToolContract(findUnderservedTool, { state });
    expect(result.isError).not.toBe(true);
    expect(mockGetAreaStatsByType).toHaveBeenCalledWith(
      expect.objectContaining({ stateFipsPrefix: prefix }),
      expect.anything(),
    );
  });

  it.each([-1, 0.5])('rejects invalid offset %s before scanning', async (offset) => {
    expect((await runToolContract(findUnderservedTool, { offset })).isError).toBe(true);
    expect(mockGetAreaStatsByType).not.toHaveBeenCalled();
  });

  it('breaks tied global ranks by GEOID across page boundaries', async () => {
    mockGetAreaStatsByType.mockResolvedValue(
      scan([
        { ...MOCK_STATS[0], id: '00003' },
        { ...MOCK_STATS[0], id: '00001' },
        { ...MOCK_STATS[0], id: '00002' },
      ]),
    );
    for (const [offset, id] of [
      [0, '00001'],
      [1, '00002'],
      [2, '00003'],
    ] as const) {
      const result = await runToolContract(findUnderservedTool, { offset, limit: 1 });
      expect(result.structuredContent).toMatchObject({
        areas: [{ id, rank: offset + 1 }],
        ...(offset < 2 ? { nextOffset: offset + 1 } : {}),
      });
      expect(JSON.stringify(result.content)).toContain(`| ${offset + 1} | ${id}`);
    }
  });

  it('wires terrestrial default and new combinations through both surfaces', async () => {
    const result = await runToolContract(findUnderservedTool, { state: 'MS' });
    expect(result.structuredContent).toMatchObject({ appliedFilters: { techFilter: 'acfow' } });
    expect(JSON.stringify(result.content)).toContain('acfow');
    expect(mockGetAreaStatsByType).toHaveBeenCalledWith(
      expect.objectContaining({ techFilter: 'acfow' }),
      expect.anything(),
    );
    const combined = await runToolContract(findUnderservedTool, { state: 'MS', tech_filter: 'cf' });
    expect(combined.structuredContent).toMatchObject({ appliedFilters: { techFilter: 'cf' } });
    expect(JSON.stringify(combined.content)).toContain('cf');
    expect(mockGetAreaStatsByType).toHaveBeenLastCalledWith(
      expect.objectContaining({ techFilter: 'cf' }),
      expect.anything(),
    );
  });

  it.each(['abort', 'caller'])(
    'rethrows optional-name cancellation at the handler seam: %s',
    async (kind) => {
      const controller = new AbortController();
      const error =
        kind === 'abort'
          ? new DOMException('cancelled', 'AbortError')
          : new Error('caller stopped');
      mockGetGeographyNames.mockImplementation(() => {
        if (kind === 'caller') controller.abort(error);
        return Promise.reject(error);
      });
      await expect(
        findUnderservedTool.handler(
          findUnderservedTool.input.parse({}),
          createMockContext({ errors: findUnderservedTool.errors, signal: controller.signal }),
        ),
      ).rejects.toBe(error);
    },
  );

  it('returns underserved areas ranked by noCoverage descending', async () => {
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({ geography_type: 'county' });
    const result = await findUnderservedTool.handler(input, ctx);
    expect(result.areas[0]!.id).toBe('28049');
    expect(result.areas[0]!.rank).toBe(1);
    expect(result.areas[0]!.noCoverage).toBe(30000);
    expect(getEnrichment(ctx).totalFound).toBe(3);
  });

  it('filters by min_unserved_pop', async () => {
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({
      geography_type: 'county',
      min_unserved_pop: 10000,
    });
    const result = await findUnderservedTool.handler(input, ctx);
    expect(result.areas.length).toBe(2);
    expect(result.areas.every((a) => a.noCoverage >= 10000)).toBe(true);
  });

  describe('fully covered areas', () => {
    beforeEach(() => {
      mockGetAreaStatsByType.mockResolvedValue(scan(WITH_FULLY_COVERED));
    });

    it('excludes zero-unserved areas under the default min_unserved_pop', async () => {
      const ctx = createMockContext({ errors: findUnderservedTool.errors });
      const input = findUnderservedTool.input.parse({ geography_type: 'county' });
      const result = await findUnderservedTool.handler(input, ctx);
      expect(result.areas.map((a) => a.id)).toEqual(['28049']);
      expect(getEnrichment(ctx).totalFound).toBe(1);
    });

    it('echoes the applied min_unserved_pop default of 1', async () => {
      const ctx = createMockContext({ errors: findUnderservedTool.errors });
      const input = findUnderservedTool.input.parse({ geography_type: 'county' });
      await findUnderservedTool.handler(input, ctx);
      expect(getEnrichment(ctx).appliedFilters).toMatchObject({ minUnservedPop: 1 });
    });

    it('keeps zero-unserved areas but discloses them at min_unserved_pop 0', async () => {
      const ctx = createMockContext({ errors: findUnderservedTool.errors });
      const input = findUnderservedTool.input.parse({
        geography_type: 'county',
        min_unserved_pop: 0,
      });
      const result = await findUnderservedTool.handler(input, ctx);
      expect(result.areas).toHaveLength(3);
      expect(result.areas.filter((a) => a.noCoverage === 0)).toHaveLength(2);
      expect(String(getEnrichment(ctx).notice)).toMatch(/no unserved population/i);
    });

    it('says nothing about zero-unserved rows when none are returned', async () => {
      const ctx = createMockContext({ errors: findUnderservedTool.errors });
      const input = findUnderservedTool.input.parse({
        geography_type: 'county',
        min_unserved_pop: 0,
        limit: 1,
      });
      const result = await findUnderservedTool.handler(input, ctx);
      expect(result.areas.map((a) => a.id)).toEqual(['28049']);
      expect(String(getEnrichment(ctx).notice)).not.toMatch(/no unserved population/i);
    });

    it('composes the list cap and the zero-unserved disclosure into one notice', async () => {
      const ctx = createMockContext({ errors: findUnderservedTool.errors });
      const input = findUnderservedTool.input.parse({
        geography_type: 'county',
        min_unserved_pop: 0,
        limit: 2,
      });
      await findUnderservedTool.handler(input, ctx);
      const enrichment = getEnrichment(ctx);
      expect(enrichment).toMatchObject({ truncated: true, shown: 2, cap: 2 });
      expect(String(enrichment.notice)).toMatch(/Showing the top 2 of 3/);
      expect(String(enrichment.notice)).toMatch(/no unserved population/i);
    });

    it('returns an empty ranking when every area is fully covered', async () => {
      mockGetAreaStatsByType.mockResolvedValue(scan(WITH_FULLY_COVERED.slice(1)));
      const ctx = createMockContext({ errors: findUnderservedTool.errors });
      const input = findUnderservedTool.input.parse({ geography_type: 'county' });
      const result = await findUnderservedTool.handler(input, ctx);
      expect(result.areas).toHaveLength(0);
      expect(String(getEnrichment(ctx).notice)).toContain('min_unserved_pop');
    });
  });

  it('respects limit parameter', async () => {
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({
      geography_type: 'county',
      limit: 1,
    });
    const result = await findUnderservedTool.handler(input, ctx);
    expect(result.areas).toHaveLength(1);
    expect(getEnrichment(ctx).totalFound).toBe(3);
  });

  it('returns empty areas with notice in enrichment when no data after filter', async () => {
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({
      geography_type: 'county',
      min_unserved_pop: 999999,
    });
    const result = await findUnderservedTool.handler(input, ctx);
    expect(result.areas).toHaveLength(0);
    expect(getEnrichment(ctx).notice).toBeDefined();
  });

  it('points an empty state-scoped search at the nationwide fallback', async () => {
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({
      geography_type: 'county',
      state: 'WY',
      min_unserved_pop: 999999,
    });
    const result = await findUnderservedTool.handler(input, ctx);
    expect(result.areas).toHaveLength(0);
    expect(String(getEnrichment(ctx).notice)).toContain('Dropping state="WY" searches nationwide.');
  });

  it('omits the nationwide fallback when the empty search was already nationwide', async () => {
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({
      geography_type: 'county',
      min_unserved_pop: 999999,
    });
    await findUnderservedTool.handler(input, ctx);
    expect(String(getEnrichment(ctx).notice)).not.toContain('nationwide');
  });

  describe('upstream row scan', () => {
    it('imposes no row budget of its own on the scan', async () => {
      const ctx = createMockContext({ errors: findUnderservedTool.errors });
      const input = findUnderservedTool.input.parse({ geography_type: 'county' });
      await findUnderservedTool.handler(input, ctx);
      const callArgs = mockGetAreaStatsByType.mock.calls[0]![0] as Record<string, unknown>;
      expect(callArgs).not.toHaveProperty('limit');
    });

    it('discloses a truncated scan through enrichment and the notice', async () => {
      mockGetAreaStatsByType.mockResolvedValue(
        scan(MOCK_STATS, { scanTruncated: true, scanRowCap: 50_000 }),
      );
      const ctx = createMockContext({ errors: findUnderservedTool.errors });
      const input = findUnderservedTool.input.parse({ geography_type: 'county' });
      const result = await findUnderservedTool.handler(input, ctx);

      expect(result.areas).toHaveLength(3);
      const enrichment = getEnrichment(ctx);
      expect(enrichment.scanTruncated).toBe(true);
      expect(enrichment.scanRowCap).toBe(50_000);
      expect(String(enrichment.notice)).toContain('50,000');
    });

    it('leaves the scan-truncation fields absent when the scan was complete', async () => {
      const ctx = createMockContext({ errors: findUnderservedTool.errors });
      const input = findUnderservedTool.input.parse({ geography_type: 'county' });
      await findUnderservedTool.handler(input, ctx);
      const enrichment = getEnrichment(ctx);
      expect(enrichment.scanTruncated).toBeUndefined();
      expect(enrichment.scanRowCap).toBeUndefined();
    });
  });

  it('forwards state abbreviation as FIPS prefix to service', async () => {
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({
      geography_type: 'county',
      state: 'WA',
    });
    await findUnderservedTool.handler(input, ctx);
    const callArgs = mockGetAreaStatsByType.mock.calls[0]![0] as Record<string, unknown>;
    expect(callArgs).toHaveProperty('stateFipsPrefix', '53');
  });

  it('forwards a territory abbreviation as its FIPS prefix', async () => {
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({ geography_type: 'county', state: 'PR' });
    await findUnderservedTool.handler(input, ctx);
    const callArgs = mockGetAreaStatsByType.mock.calls[0]![0] as Record<string, unknown>;
    expect(callArgs).toHaveProperty('stateFipsPrefix', '72');
  });

  it('rejects a well-formed but unrecognized state code instead of going nationwide', async () => {
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({ geography_type: 'county', state: 'XX' });
    await expect(findUnderservedTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'unknown_state' },
    });
    expect(mockGetAreaStatsByType).not.toHaveBeenCalled();
  });

  it.each(['mt', 'Mt', 'MT'])(
    'normalizes state=%s identically to uppercase MT on service call and both surfaces',
    async (state) => {
      const result = await runToolContract(findUnderservedTool, {
        state,
        geography_type: 'county',
      });
      expect(result.isError).toBeFalsy();
      expect(mockGetAreaStatsByType).toHaveBeenCalledWith(
        expect.objectContaining({ stateFipsPrefix: '30' }),
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({ appliedFilters: { state: 'MT' } });
      expect(JSON.stringify(result.content)).toContain('- **State:** MT');
    },
  );

  it('normalizes lowercase state for CBSA membership filtering', async () => {
    mockGetAreaStatsByType.mockResolvedValue({
      ...scan(MOCK_STATS),
      cbsaMembership: { names: new Map([['28071', 'A metro, MT']]), unresolvedIds: [] },
    });
    const result = await runToolContract(findUnderservedTool, {
      geography_type: 'cbsa',
      state: 'mt',
    });
    expect(result.isError).toBeFalsy();
    expect(mockGetAreaStatsByType).toHaveBeenCalledWith(
      expect.objectContaining({ cbsaState: 'MT' }),
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({ appliedFilters: { state: 'MT' } });
  });

  it.each(['zz', 'Zz'])(
    'rejects unknown lowercase/mixed state %s with unknown_state',
    async (state) => {
      const result = await runToolContract(findUnderservedTool, {
        geography_type: 'county',
        state,
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.ValidationError,
          data: { reason: 'unknown_state' },
        },
      });
      expect(mockGetAreaStatsByType).not.toHaveBeenCalled();
    },
  );

  it.each(['m', 'USA', '12', ' MT', '   '])(
    'rejects malformed state %j with InvalidParams',
    async (state) => {
      const result = await runToolContract(findUnderservedTool, { state });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams },
      });
      expect(mockGetAreaStatsByType).not.toHaveBeenCalled();
    },
  );

  it('treats blank state and optional enums as unset/defaults while rejecting whitespace-only', async () => {
    const ok = await runToolContract(findUnderservedTool, {
      state: '',
      geography_type: '',
      as_of_date: '',
      speed_down: '',
      tech_filter: '',
      urban_rural_filter: '',
    });
    expect(ok.isError).toBeFalsy();
    const [call] = mockGetAreaStatsByType.mock.calls[0]!;
    expect(call).not.toHaveProperty('stateFipsPrefix');
    expect(call).toMatchObject({
      asOfDate: '2021-06-30',
      geographyType: 'county',
      speedDown: '25',
      techFilter: 'acfow',
      urbanRuralFilter: 'R',
    });
    expect(ok.structuredContent).not.toHaveProperty('appliedFilters.state');
  });

  it('advertises no failure for filters that match no area', () => {
    // An empty match is a successful empty ranking carrying a notice. A declared
    // not-found reason would tell a client to plan for a failure no caller can
    // observe.
    const codes = (findUnderservedTool.errors ?? []).map((e) => e.code);
    expect(codes).not.toContain(JsonRpcErrorCode.NotFound);
  });

  it('carries a recovery hint naming both fixes for an unrecognized state code', async () => {
    // The framework fills the declared hint on the wire, so assert the envelope a caller receives.
    const result = await runToolContract(findUnderservedTool, {
      geography_type: 'county',
      state: 'ZZ',
    });
    const { error: envelope } = (result.structuredContent ?? {}) as {
      error?: { data?: { reason?: string; recovery?: { hint?: string } } };
    };
    expect(envelope?.data?.reason).toBe('unknown_state');
    expect(envelope?.data?.recovery?.hint).toMatch(/abbreviation/i);
    expect(envelope?.data?.recovery?.hint).toMatch(/omit/i);
  });

  it('does not set stateFipsPrefix when state is omitted', async () => {
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({ geography_type: 'county' });
    await findUnderservedTool.handler(input, ctx);
    const callArgs = mockGetAreaStatsByType.mock.calls[0]![0] as Record<string, unknown>;
    expect(callArgs.stateFipsPrefix).toBeUndefined();
  });

  it('resolves geography names for returned rows only (post-limit)', async () => {
    mockGetGeographyNames.mockResolvedValue(new Map([['28049', 'Hinds County, MS']]));
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({
      geography_type: 'county',
      limit: 1,
    });
    const result = await findUnderservedTool.handler(input, ctx);
    expect(result.areas[0]!.name).toBe('Hinds County, MS');
    expect(mockGetGeographyNames).toHaveBeenCalledWith(
      'county',
      ['28049'],
      expect.anything(),
      '2021-06-30',
      expect.objectContaining({ unavailableIds: expect.any(Set) }),
    );
  });

  it('omits name for a GEOID with no lookup match', async () => {
    mockGetGeographyNames.mockResolvedValue(new Map([['28049', 'Hinds County, MS']]));
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({ geography_type: 'county' });
    const result = await findUnderservedTool.handler(input, ctx);
    expect(result.areas[0]!.name).toBe('Hinds County, MS');
    expect(result.areas[1]!.name).toBeUndefined();
  });

  it('succeeds without names when name resolution fails', async () => {
    mockGetGeographyNames.mockRejectedValue(new Error('lookup unavailable'));
    const ctx = createMockContext({ errors: findUnderservedTool.errors });
    const input = findUnderservedTool.input.parse({ geography_type: 'county' });
    const result = await findUnderservedTool.handler(input, ctx);
    expect(result.areas).toHaveLength(3);
    expect(result.areas.every((a) => a.name === undefined)).toBe(true);
  });

  it('renders resolved names in the format table', () => {
    const output = {
      areas: [
        {
          id: '28049',
          name: 'Hinds County, MS',
          rank: 1,
          noCoverage: 30000,
          oneProvider: 20000,
          twoProviders: 5000,
          threeOrMore: 1000,
          total: 56000,
          unservedPct: 53.6,
          coveragePct: 46.4,
          competitivePct: 10.7,
        },
      ],
      offset: 0,
      geographyType: 'county',
      speedDownMbps: 25,
      urbanRuralFilter: 'R',
      tribalFilter: 'all',
      sortBy: 'unserved_pop',
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
    };
    const blocks = findUnderservedTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('Name (GEOID)');
    expect(text).toContain('Hinds County, MS (28049)');
    expect(text).toContain('2 Providers');
    expect(text).toContain('3+ Providers');
    expect(text).toContain('Competitive%');
    expect(text).toContain('10.7%');
  });

  it('formats output with rank, unserved, oneProvider, and competitive columns', () => {
    const output = {
      offset: 0,
      areas: [
        {
          id: '28049',
          rank: 1,
          noCoverage: 30000,
          oneProvider: 20000,
          twoProviders: 5000,
          threeOrMore: 1000,
          total: 56000,
          unservedPct: 53.6,
          coveragePct: 46.4,
          competitivePct: 10.7,
        },
      ],
      geographyType: 'county',
      speedDownMbps: 25,
      urbanRuralFilter: 'R',
      tribalFilter: 'T',
      sortBy: 'unserved_pct',
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
    };
    const blocks = findUnderservedTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('28049');
    expect(text).toContain('30,000');
    expect(text).toContain('20,000');
    expect(text).toContain('5,000');
    expect(text).toContain('1,000');
    expect(text).toContain('53.6');
    expect(text).toContain('10.7%');
    expect(text).toContain('R');
    expect(text).toContain('Tribal (T)');
    expect(text).toContain('Unserved % (unserved_pct)');
    expect(text).toContain('county');
    expect(text).toContain('25');
  });

  /*
   * The disclosure this tool computes lives in `enrichment`, which `format()`
   * never receives — the framework mirrors it into `content[]` as a trailer
   * after `format()` runs. These cases assert on that joined markdown, the
   * whole of what a `content[]`-only client reads, so the disclosure is pinned
   * on the surface a reader actually sees rather than only in the store.
   */
  describe('markdown surface (content[])', () => {
    /** Every text block of the real dual-surface result, joined as one document. */
    async function renderMarkdown(input: Record<string, unknown>): Promise<string> {
      const result = await runToolContract(findUnderservedTool, input);
      return (result.content as Array<{ type: string; text?: string }>)
        .filter((b) => b.type === 'text')
        .map((b) => b.text ?? '')
        .join('');
    }

    it('names the match total in words, not as a raw field key', async () => {
      const markdown = await renderMarkdown({ geography_type: 'county' });
      expect(markdown).toContain('**Total matching areas:** 3');
      expect(markdown).not.toContain('totalFound');
    });

    it('discloses the list cap when more areas matched than were shown', async () => {
      const markdown = await renderMarkdown({ geography_type: 'county', limit: 2 });
      expect(markdown).toContain('**Areas shown:** 2');
      expect(markdown).toContain('**Limit applied:** 2');
      expect(markdown).toContain('**List truncated:** true');
      expect(markdown).toContain('Showing the top 2 of 3 matching areas');
      expect(markdown).not.toContain('**shown:**');
      expect(markdown).not.toContain('**cap:**');
    });

    it('names the scan row ceiling with separators when the scan truncated', async () => {
      mockGetAreaStatsByType.mockResolvedValue(scan(MOCK_STATS, { scanTruncated: true }));
      const markdown = await renderMarkdown({ geography_type: 'county' });
      expect(markdown).toContain('**Upstream scan truncated:** true');
      expect(markdown).toContain('**Scan row ceiling:** 50,000');
      expect(markdown).not.toContain('scanRowCap');
      expect(markdown).not.toContain('50000');
    });

    it('discloses fully covered rows on the markdown surface', async () => {
      mockGetAreaStatsByType.mockResolvedValue(scan(WITH_FULLY_COVERED));
      const markdown = await renderMarkdown({
        geography_type: 'county',
        min_unserved_pop: 0,
      });
      expect(markdown).toMatch(/no unserved population at 25 Mbps/);
      expect(markdown).toContain('**Min unserved pop:** 0');
    });

    it('discloses an empty ranking and how to broaden it', async () => {
      const markdown = await renderMarkdown({
        geography_type: 'county',
        min_unserved_pop: 999999,
      });
      expect(markdown).toContain('No underserved areas found with current filters.');
      expect(markdown).toContain('**Total matching areas:** 0');
      expect(markdown).toContain('Try lowering min_unserved_pop');
    });

    it('carries all three disclosures at once when all three apply', async () => {
      mockGetAreaStatsByType.mockResolvedValue(scan(WITH_FULLY_COVERED, { scanTruncated: true }));
      const markdown = await renderMarkdown({
        geography_type: 'county',
        min_unserved_pop: 0,
        limit: 2,
      });
      expect(markdown).toContain('Showing the top 2 of 3 matching areas');
      expect(markdown).toContain('50,000-row ceiling');
      expect(markdown).toMatch(/no unserved population/);
      expect(markdown).toContain('**Scan row ceiling:** 50,000');
    });

    it('adds no truncation or scan lines when there is nothing to disclose', async () => {
      mockGetGeographyNames.mockResolvedValue(
        new Map(MOCK_STATS.map(({ id }) => [id, `County ${id}`])),
      );
      const markdown = await renderMarkdown({ geography_type: 'county' });
      expect(markdown).not.toContain('List truncated');
      expect(markdown).not.toContain('Areas shown');
      expect(markdown).not.toContain('Limit applied');
      expect(markdown).not.toContain('Upstream scan truncated');
      expect(markdown).not.toContain('Scan row ceiling');
      // No stray blockquote — the notice is the only source of one.
      expect(markdown).not.toContain('\n> ');
    });

    it('leaves structuredContent carrying the raw declared field names', async () => {
      mockGetAreaStatsByType.mockResolvedValue(scan(MOCK_STATS, { scanTruncated: true }));
      const result = await runToolContract(findUnderservedTool, {
        geography_type: 'county',
        limit: 2,
      });
      // The trailer labels are presentation only; the wire contract is unchanged.
      expect(result.structuredContent).toMatchObject({
        totalFound: 3,
        truncated: true,
        shown: 2,
        cap: 2,
        scanTruncated: true,
        scanRowCap: 50_000,
      });
      expect(JSON.stringify(result.structuredContent)).not.toContain('Scan row ceiling');
    });
  });

  describe('zero-population omission (#80) and sort_by / tribal / competitive columns (#81)', () => {
    it('omits zero-population areas at min_unserved_pop=0 and excludes them from fully-covered notice', async () => {
      mockGetAreaStatsByType.mockResolvedValue(
        scan([
          {
            id: '60030',
            noCoverage: 0,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 0,
          },
          {
            id: '42101',
            noCoverage: 0,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 0,
          },
          {
            id: '53001',
            noCoverage: 0,
            oneProvider: 1200,
            twoProviders: 800,
            threeOrMore: 400,
            total: 2400,
          },
        ]),
      );
      const result = await runToolContract(findUnderservedTool, {
        geography_type: 'county',
        min_unserved_pop: 0,
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        totalFound: 1,
        areas: [
          {
            id: '53001',
            rank: 1,
            twoProviders: 800,
            threeOrMore: 400,
            competitivePct: 50,
          },
        ],
      });
      expect(String((result.structuredContent as { notice?: string }).notice)).toContain(
        '1 of the 1 returned areas have no unserved population',
      );
    });

    it('rejects tribal + state with invalid_geography_combo before unknown_state', async () => {
      for (const state of ['AZ', 'XX']) {
        const result = await runToolContract(findUnderservedTool, {
          geography_type: 'tribal',
          state,
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: JsonRpcErrorCode.ValidationError,
            data: { reason: 'invalid_geography_combo' },
          },
        });
      }
      expect(mockGetAreaStatsByType).not.toHaveBeenCalled();
    });

    it('ranks by unrounded unserved_pct desc, noCoverage desc, id asc', async () => {
      mockGetAreaStatsByType.mockResolvedValue(
        scan([
          {
            id: '02188',
            noCoverage: 7644,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 7644,
          },
          {
            id: '02050',
            noCoverage: 18437,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 18437,
          },
          {
            id: '02158',
            noCoverage: 7996,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 7996,
          },
          {
            id: '13125',
            noCoverage: 2958,
            oneProvider: 26,
            twoProviders: 0,
            threeOrMore: 0,
            total: 2984,
          },
        ]),
      );
      const result = await runToolContract(findUnderservedTool, {
        geography_type: 'county',
        urban_rural_filter: 'all',
        sort_by: 'unserved_pct',
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        sortBy: 'unserved_pct',
        tribalFilter: 'all',
        appliedFilters: { sortBy: 'unserved_pct', tribalFilter: 'all' },
        areas: [
          {
            id: '02050',
            rank: 1,
            unservedPct: 100,
            twoProviders: 0,
            threeOrMore: 0,
            competitivePct: 0,
          },
          {
            id: '02158',
            rank: 2,
            unservedPct: 100,
            twoProviders: 0,
            threeOrMore: 0,
            competitivePct: 0,
          },
          {
            id: '02188',
            rank: 3,
            unservedPct: 100,
            twoProviders: 0,
            threeOrMore: 0,
            competitivePct: 0,
          },
          {
            id: '13125',
            rank: 4,
            unservedPct: 99.1,
            twoProviders: 0,
            threeOrMore: 0,
            competitivePct: 0,
          },
        ],
      });
      const text = JSON.stringify(result.content);
      expect(text).toContain('Unserved % (unserved_pct)');
      expect(text).toContain('- **Sorted by:** unserved_pct');
      expect(text).toContain('- **Tribal filter:** all');
    });

    it('breaks unrounded unserved_pct ties by noCoverage desc then id asc and paginates stably', async () => {
      mockGetAreaStatsByType.mockResolvedValue(
        scan([
          // Unrounded 50.04% vs 50.01% both round to 50.0%
          {
            id: '01001',
            noCoverage: 5001,
            oneProvider: 4999,
            twoProviders: 0,
            threeOrMore: 0,
            total: 10000,
          },
          {
            id: '01002',
            noCoverage: 5004,
            oneProvider: 4996,
            twoProviders: 0,
            threeOrMore: 0,
            total: 10000,
          },
          // Exact 100% ties with equal noCoverage broken by id asc
          {
            id: '02009',
            noCoverage: 500,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 500,
          },
          {
            id: '02001',
            noCoverage: 500,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 500,
          },
          // Zero-total omitted
          { id: '60030', noCoverage: 0, oneProvider: 0, twoProviders: 0, threeOrMore: 0, total: 0 },
        ]),
      );

      const page1 = await runToolContract(findUnderservedTool, {
        sort_by: 'unserved_pct',
        min_unserved_pop: 0,
        offset: 0,
        limit: 2,
      });
      expect(page1.structuredContent).toMatchObject({
        totalFound: 4,
        nextOffset: 2,
        areas: [
          { id: '02001', rank: 1, unservedPct: 100 },
          { id: '02009', rank: 2, unservedPct: 100 },
        ],
      });

      const page2 = await runToolContract(findUnderservedTool, {
        sort_by: 'unserved_pct',
        min_unserved_pop: 0,
        offset: 2,
        limit: 2,
      });
      expect(page2.structuredContent).toMatchObject({
        totalFound: 4,
        areas: [
          { id: '01002', rank: 3, unservedPct: 50 },
          { id: '01001', rank: 4, unservedPct: 50 },
        ],
      });
      expect(page2.structuredContent).not.toHaveProperty('nextOffset');
    });

    it('ranks tribal areas nationwide and accepts blank state as unset', async () => {
      mockGetAreaStatsByType.mockResolvedValue(
        scan([
          {
            id: '5590R',
            noCoverage: 66636,
            oneProvider: 87037,
            twoProviders: 46524,
            threeOrMore: 34070,
            total: 234267,
          },
          {
            id: '2430R',
            noCoverage: 101261,
            oneProvider: 56172,
            twoProviders: 2494,
            threeOrMore: 0,
            total: 159927,
          },
        ]),
      );
      mockGetGeographyNames.mockResolvedValue(
        new Map([
          ['2430R', 'Navajo Nation Reservation'],
          ['5590R', 'Choctaw OTSA'],
        ]),
      );

      const result = await runToolContract(findUnderservedTool, {
        geography_type: 'tribal',
        state: '',
        urban_rural_filter: 'all',
      });
      expect(result.isError).toBeFalsy();
      expect(mockGetAreaStatsByType).toHaveBeenCalledWith(
        expect.objectContaining({
          geographyType: 'tribal',
          urbanRuralFilter: 'all',
          tribalFilter: 'all',
        }),
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        geographyType: 'tribal',
        sortBy: 'unserved_pop',
        areas: [
          {
            id: '2430R',
            name: 'Navajo Nation Reservation',
            rank: 1,
            noCoverage: 101261,
            oneProvider: 56172,
            twoProviders: 2494,
            threeOrMore: 0,
            total: 159927,
            competitivePct: 1.6,
          },
          {
            id: '5590R',
            name: 'Choctaw OTSA',
            rank: 2,
            noCoverage: 66636,
            twoProviders: 46524,
            threeOrMore: 34070,
            competitivePct: 34.4,
          },
        ],
      });
      const text = JSON.stringify(result.content);
      expect(text).toContain('Navajo Nation Reservation (2430R)');
      expect(text).toContain('2,494');
      expect(text).toContain('1.6%');
      expect(text).toContain('34.4%');
    });

    it('forwards tribal_filter and echoes it in output, trailer, and empty-result notice', async () => {
      mockGetAreaStatsByType.mockResolvedValue(scan([]));
      const result = await runToolContract(findUnderservedTool, {
        geography_type: 'county',
        tribal_filter: 'T',
      });
      expect(result.isError).toBeFalsy();
      expect(mockGetAreaStatsByType).toHaveBeenCalledWith(
        expect.objectContaining({ tribalFilter: 'T' }),
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        tribalFilter: 'T',
        appliedFilters: { tribalFilter: 'T' },
        notice: expect.stringContaining('tribal_filter'),
      });
      const text = JSON.stringify(result.content);
      expect(text).toContain('**Tribal Filter:** Tribal (T)');
      expect(text).toContain('- **Tribal filter:** T');
    });

    it('includes recovery guidance on invalid_geography_combo for tribal + state', async () => {
      const result = await runToolContract(findUnderservedTool, {
        geography_type: 'tribal',
        state: 'az',
      });
      expect(result.isError).toBe(true);
      const envelope = (
        result.structuredContent as {
          error?: { data?: { reason?: string; recovery?: { hint?: string } } };
        }
      ).error;
      expect(envelope?.data?.reason).toBe('invalid_geography_combo');
      expect(envelope?.data?.recovery?.hint).toMatch(/Omit state/i);
      expect(mockGetAreaStatsByType).not.toHaveBeenCalled();
    });
  });
});
