/**
 * @fileoverview Tests for the fcc_search_availability tool.
 * @module tests/tools/search-availability.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchAvailabilityTool } from '@/mcp-server/tools/definitions/search-availability.tool.js';
import { runToolContract } from './run-tool-contract.js';

const mockGetDeploymentByBlock = vi.fn();

vi.mock('@/services/open-data/open-data-service.js', () => ({
  getOpenDataService: () => ({ getDeploymentByBlock: mockGetDeploymentByBlock }),
}));

const MOCK_PROVIDER = {
  blockFips: '530330081021016',
  providerId: '0001234',
  providerName: 'Comcast Cable',
  holdingCompanyName: 'Comcast',
  hoconum: '130152',
  stateAbbr: 'WA',
  techCode: '41',
  maxDownloadMbps: 1200,
  maxUploadMbps: 35,
  consumer: true,
  business: false,
};

describe('searchAvailabilityTool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDeploymentByBlock.mockResolvedValue([MOCK_PROVIDER]);
  });

  it.each([undefined, '', '2021-06-30', '2018-12-31'])(
    'selects the filing for as_of_date=%s on both surfaces',
    async (as_of_date) => {
      const result = await runToolContract(searchAvailabilityTool, {
        block_fips: '530330081021016',
        ...(as_of_date !== undefined && { as_of_date }),
      });
      const asOfDate = as_of_date || '2021-06-30';
      expect(mockGetDeploymentByBlock).toHaveBeenCalledWith(
        '530330081021016',
        expect.objectContaining({ asOfDate }),
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        appliedFilters: { asOfDate },
        dataVintage:
          asOfDate === '2021-06-30'
            ? 'June 2021 (latest Form 477 snapshot served here)'
            : '2018-12-31',
      });
      expect(JSON.stringify(result.content)).toContain(asOfDate);
    },
  );
  it('rejects unsupported filings before reading deployments', async () => {
    const result = await runToolContract(searchAvailabilityTool, {
      block_fips: '530330081021016',
      as_of_date: '2022-06-30',
    });
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(mockGetDeploymentByBlock).not.toHaveBeenCalled();
  });
  it('returns providers for a valid block FIPS', async () => {
    const ctx = createMockContext({ errors: searchAvailabilityTool.errors });
    const input = searchAvailabilityTool.input.parse({ block_fips: '530330081021016' });
    const result = await searchAvailabilityTool.handler(input, ctx);
    expect(result.blockFips).toBe('530330081021016');
    expect(result.providers).toHaveLength(1);
    expect(result.providers[0]!.hoconum).toBe('130152');
    expect(result.providers[0]!.techLabel).toBe('Cable modem (DOCSIS 1, 1.1, 2.0)');
    expect(result.totalProviders).toBe(1);
    // enrichment
    const enrichment = getEnrichment(ctx);
    expect(result.dataVintage).toBe('June 2021 (latest Form 477 snapshot served here)');
    expect(enrichment.appliedFilters).toBeDefined();
    expect(enrichment.notice).toBeUndefined();
  });

  it('keeps the filing number and registered provider name when identity details are absent', async () => {
    const result = await runToolContract(searchAvailabilityTool, { block_fips: '530330081021016' });
    const { providers } = searchAvailabilityTool.output.parse(result.structuredContent);
    expect(providers).toMatchObject([{ providerId: '0001234', providerName: 'Comcast Cable' }]);
    expect(JSON.stringify(result.content)).toContain('0001234');
    expect(providers[0]).not.toHaveProperty('frn');
    expect(providers[0]).not.toHaveProperty('dbaName');
  });

  it('labels the speed basis for business-only and dual-market filings', async () => {
    mockGetDeploymentByBlock.mockResolvedValue([
      {
        ...MOCK_PROVIDER,
        blockFips: '530330081002024',
        providerId: '75890',
        consumer: false,
        business: true,
        maxDownloadMbps: 0,
        maxUploadMbps: 0,
      },
      {
        ...MOCK_PROVIDER,
        blockFips: '530330081002024',
        providerId: '75896',
        business: true,
        maxDownloadMbps: 940,
        maxUploadMbps: 940,
      },
    ]);
    const result = await runToolContract(searchAvailabilityTool, {
      block_fips: '530330081002024',
      consumer: false,
    });
    expect(result.structuredContent).toMatchObject({
      blockFips: '530330081002024',
      blocks: [{ blockFips: '530330081002024', totalProviders: 1, hasFiling: true }],
      providers: [
        {
          blockFips: '530330081002024',
          providerId: '75890',
          speedBasis: 'not_reported',
          maxDownloadMbps: 0,
          maxUploadMbps: 0,
        },
        {
          blockFips: '530330081002024',
          providerId: '75896',
          speedBasis: 'consumer',
          maxDownloadMbps: 940,
          maxUploadMbps: 940,
        },
      ],
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain('speed not reported (business-only offering)');
    expect(text).toContain('940 Mbps down / 940 Mbps up');
  });

  it.each([
    [
      '130152',
      'Different filed name',
      1,
      [{ hoconum: '130152' }, { hoconum: '130152', holdingCompanyName: 'Different filed name' }],
    ],
    [
      '130079',
      'Comcast',
      2,
      [{ hoconum: '130079', holdingCompanyName: 'Comcast' }, { hoconum: '130152' }],
    ],
  ])(
    'counts company %s filed as %s by its number in deterministic hoconum order',
    async (hoconum, holdingCompanyName, expected, expectedProviders) => {
      const base = { ...MOCK_PROVIDER, blockFips: '530330081002024' };
      mockGetDeploymentByBlock.mockResolvedValue([base, { ...base, hoconum, holdingCompanyName }]);
      const result = await runToolContract(searchAvailabilityTool, {
        block_fips: '530330081002024',
      });
      expect(result.structuredContent).toMatchObject({
        blockFips: '530330081002024',
        blocks: [{ blockFips: '530330081002024', totalProviders: expected, hasFiling: true }],
        totalProviders: expected,
        providers: expectedProviders,
      });
      expect(JSON.stringify(result.content)).toContain(`Distinct Providers:** ${expected}`);
    },
  );

  it('returns the filing number, FRN, and DBA through both response surfaces', async () => {
    expect(searchAvailabilityTool.output.shape.providers.element.shape.providerId.description).toBe(
      'FCC-assigned Form 477 filing number.',
    );
    mockGetDeploymentByBlock.mockResolvedValue([
      { ...MOCK_PROVIDER, providerId: '76499', frn: '0001857952', dbaName: 'AT&T Mississippi' },
    ]);
    const result = await runToolContract(searchAvailabilityTool, { block_fips: '530330081021016' });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      providers: [{ providerId: '76499', frn: '0001857952', dbaName: 'AT&T Mississippi' }],
    });
    const rendered = JSON.stringify(result.content);
    expect(rendered).toContain('76499');
    expect(rendered).toContain('FRN:** 0001857952');
    expect(rendered).toContain('DBA:** AT&T Mississippi');
  });

  it('renders the missing legacy metadata notice alongside the local offerings', async () => {
    const notice =
      'FCC registration numbers and DBA names are temporarily unavailable for some mirrored offerings. Retry to fetch the missing details.';
    mockGetDeploymentByBlock.mockImplementationOnce(
      async (_blockFips: string, _options: unknown, ctx: ReturnType<typeof createMockContext>) => {
        ctx.enrich.notice(notice);
        return [MOCK_PROVIDER];
      },
    );
    const result = await runToolContract(searchAvailabilityTool, { block_fips: '530330081021016' });
    expect(result.structuredContent).toMatchObject({
      providers: [{ providerId: '0001234' }],
      notice,
    });
    expect(JSON.stringify(result.content)).toContain(notice);
  });

  it.each([true, false])(
    'renders all applied filters for consumer=%s through both surfaces',
    async (consumer) => {
      const result = await runToolContract(searchAvailabilityTool, {
        block_fips: '530330081021016',
        tech_filter: ['50'],
        min_speed_down: 100,
        consumer,
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        totalProviders: 1,
        appliedFilters: { techFilter: ['50'], minSpeedDown: 100, consumerFilter: consumer },
      });
      const rendered = JSON.stringify(result.content);
      expect(rendered).toContain('Tech filter:** 50');
      expect(rendered).toContain('Min speed:** 100');
      expect(rendered).toContain(
        consumer
          ? 'Consumer service (includes dual-market filings)'
          : 'Business service (includes dual-market filings)',
      );
    },
  );

  it('renders the unfiltered and empty-filtered outcomes through both surfaces', async () => {
    const normal = await runToolContract(searchAvailabilityTool, { block_fips: '530330081021016' });
    expect(JSON.stringify(normal.content)).toContain('Filing date:** 2021-06-30');
    mockGetDeploymentByBlock.mockResolvedValue([]);
    const empty = await runToolContract(searchAvailabilityTool, {
      block_fips: '530330081021016',
      min_speed_down: 100,
    });
    expect(empty.structuredContent).toMatchObject({ providers: [], totalProviders: 0 });
    expect(JSON.stringify(empty.content)).toContain('530330081021016');
  });

  it('passes tech filter and min speed to service', async () => {
    const ctx = createMockContext({ errors: searchAvailabilityTool.errors });
    const input = searchAvailabilityTool.input.parse({
      block_fips: '530330081021016',
      tech_filter: ['50'],
      min_speed_down: 100,
      consumer: true,
    });
    await searchAvailabilityTool.handler(input, ctx);
    expect(mockGetDeploymentByBlock).toHaveBeenCalledWith(
      '530330081021016',
      expect.objectContaining({ techCodes: ['50'], minSpeedDown: 100, consumer: true }),
      expect.objectContaining({ requestId: ctx.requestId, signal: expect.any(AbortSignal) }),
    );
  });

  it('omits optional params when not provided', async () => {
    const ctx = createMockContext({ errors: searchAvailabilityTool.errors });
    const input = searchAvailabilityTool.input.parse({ block_fips: '530330081021016' });
    await searchAvailabilityTool.handler(input, ctx);
    const callArgs = mockGetDeploymentByBlock.mock.calls[0]![1] as Record<string, unknown>;
    expect(callArgs).not.toHaveProperty('techCodes');
    expect(callArgs).not.toHaveProperty('minSpeedDown');
    expect(callArgs).not.toHaveProperty('consumer');
  });

  it('deduplicates distinct holding companies for totalProviders', async () => {
    const sameHolco = {
      ...MOCK_PROVIDER,
      techCode: '50',
      techLabel: 'Fiber to premises',
    };
    mockGetDeploymentByBlock.mockResolvedValue([MOCK_PROVIDER, sameHolco]);
    const ctx = createMockContext({ errors: searchAvailabilityTool.errors });
    const input = searchAvailabilityTool.input.parse({ block_fips: '530330081021016' });
    const result = await searchAvailabilityTool.handler(input, ctx);
    expect(result.providers).toHaveLength(2);
    expect(result.totalProviders).toBe(1); // same hoconum/holding company
  });

  it('sets notice in enrichment when no providers match filters', async () => {
    mockGetDeploymentByBlock.mockResolvedValue([]);
    const ctx = createMockContext({ errors: searchAvailabilityTool.errors });
    const input = searchAvailabilityTool.input.parse({
      block_fips: '530330081021016',
      tech_filter: ['50'],
    });
    const result = await searchAvailabilityTool.handler(input, ctx);
    expect(result.providers).toHaveLength(0);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.notice).toBeDefined();
    expect(enrichment.notice).toContain('530330081021016');
  });

  it('throws block_not_found when service returns empty with no filters', async () => {
    mockGetDeploymentByBlock.mockResolvedValue([]);
    const ctx = createMockContext({ errors: searchAvailabilityTool.errors });
    const input = searchAvailabilityTool.input.parse({ block_fips: '530330081021016' });
    await expect(searchAvailabilityTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'block_not_found' },
    });
  });

  it('formats output with hoconum, provider name, speed, and techLabel', () => {
    const output = {
      blockFips: '530330081021016',
      blocks: [{ blockFips: '530330081021016', totalProviders: 1, hasFiling: true }],
      providers: [
        {
          ...MOCK_PROVIDER,
          techLabel: 'Cable modem (DOCSIS 1, 1.1, 2.0)',
          speedBasis: 'consumer' as const,
        },
      ],
      totalProviders: 1,
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
    };
    const blocks = searchAvailabilityTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('530330081021016');
    expect(text).toContain('hasFiling: true');
    expect(text).toContain('130152');
    expect(text).toContain('Comcast');
    expect(text).toContain('1200');
    expect(text).toContain('Cable modem');
    expect(text).toContain('1');
  });

  /*
   * The FCC's own techcode definition on the deployment dataset (jdr4-3q4p):
   * 10=Asymetrical xDSL | 11=ADSL2 | 12=VDSL | 20=Symetrical xDSL | 30=Other
   * Copper Wireline | 40=Cable Modem | 41=Cable Modem-DOCSIS1,1.1, and 2.0 |
   * 42=Cable Modem-DOCSIS 3.0 | 43=Cable Modem-DOCSIS 3.1 | 50=Optical
   * Carrier/Fiber to the End User | 60=Satellite | 70=Terrestrial Fixed
   * Wireless | 90=Electric Power Line | 0=All Other.
   */
  describe('Form 477 technology taxonomy', () => {
    it.each([
      ['0', 'All other'],
      ['10', 'DSL (ADSL)'],
      ['11', 'DSL (ADSL2)'],
      ['12', 'DSL (VDSL)'],
      ['20', 'DSL (symmetric xDSL)'],
      ['30', 'Other copper wireline'],
      ['40', 'Cable modem'],
      ['41', 'Cable modem (DOCSIS 1, 1.1, 2.0)'],
      ['42', 'Cable modem (DOCSIS 3.0)'],
      ['43', 'Cable modem (DOCSIS 3.1)'],
      ['50', 'Fiber to premises'],
      ['60', 'Satellite'],
      ['70', 'Fixed wireless'],
      ['90', 'Electric power line'],
    ])('labels technology code %s as "%s"', async (techCode, expected) => {
      mockGetDeploymentByBlock.mockResolvedValue([
        { ...MOCK_PROVIDER, blockFips: '530330081002024', techCode },
      ]);
      const ctx = createMockContext({ errors: searchAvailabilityTool.errors });
      const input = searchAvailabilityTool.input.parse({ block_fips: '530330081002024' });
      const result = await searchAvailabilityTool.handler(input, ctx);
      expect(result.providers[0]!.techLabel).toBe(expected);
    });

    it.each(['0', '10', '11', '12', '20', '30', '40', '41', '42', '43', '50', '60', '70', '90'])(
      'accepts technology code %s in tech_filter',
      (techCode) => {
        expect(
          searchAvailabilityTool.input.parse({
            block_fips: '530330081002024',
            tech_filter: [techCode],
          }).tech_filter,
        ).toEqual([techCode]);
      },
    );

    it('rejects a technology code outside the FCC taxonomy', () => {
      expect(() =>
        searchAvailabilityTool.input.parse({
          block_fips: '530330081002024',
          tech_filter: ['99'],
        }),
      ).toThrow();
    });

    it('passes a previously-rejected code through to the service filter', async () => {
      mockGetDeploymentByBlock.mockResolvedValue([
        { ...MOCK_PROVIDER, blockFips: '530330081002024', techCode: '30' },
      ]);
      const ctx = createMockContext({ errors: searchAvailabilityTool.errors });
      const input = searchAvailabilityTool.input.parse({
        block_fips: '530330081002024',
        tech_filter: ['30'],
      });
      const result = await searchAvailabilityTool.handler(input, ctx);
      expect(mockGetDeploymentByBlock).toHaveBeenCalledWith(
        '530330081002024',
        expect.objectContaining({ techCodes: ['30'] }),
        expect.objectContaining({ requestId: ctx.requestId, signal: expect.any(AbortSignal) }),
      );
      expect(result.providers[0]!.techLabel).toBe('Other copper wireline');
    });

    it('falls back to a generic label for a code the dataset has not documented', async () => {
      mockGetDeploymentByBlock.mockResolvedValue([
        { ...MOCK_PROVIDER, blockFips: '530330081002024', techCode: '99' },
      ]);
      const ctx = createMockContext({ errors: searchAvailabilityTool.errors });
      const input = searchAvailabilityTool.input.parse({ block_fips: '530330081002024' });
      const result = await searchAvailabilityTool.handler(input, ctx);
      expect(result.providers[0]!.techLabel).toBe('Technology 99');
    });
  });

  it('formats empty provider list gracefully', () => {
    const output = {
      blockFips: '530330081021016',
      blocks: [{ blockFips: '530330081021016', totalProviders: 0, hasFiling: true }],
      providers: [],
      totalProviders: 0,
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
    };
    const blocks = searchAvailabilityTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('530330081021016');
    expect(text).toContain('0');
  });

  describe('input validation and argument repair (characterization)', () => {
    it.each(['', '12345', '53033008100202a', '5303300810020240'])(
      'rejects malformed single block_fips %j with InvalidParams (-32602)',
      async (badBlock) => {
        const result = await runToolContract(searchAvailabilityTool, { block_fips: badBlock });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams },
        });
        expect(mockGetDeploymentByBlock).not.toHaveBeenCalled();
      },
    );

    it('repairs a 15-digit integer block_fips to a string through parseToolArguments', async () => {
      const result = await runToolContract(searchAvailabilityTool, {
        block_fips: 530330081021016 as unknown as string,
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        blockFips: '530330081021016',
        totalProviders: 1,
      });
    });
  });

  describe('multi-block availability lookup (#83)', () => {
    it.each([
      ['empty array', []],
      ['array with empty string', ['']],
      ['array with malformed entry', ['530330081021016', 'bad']],
      ['array with 16-digit entry', ['5303300810210160']],
    ])('rejects %s with InvalidParams (-32602)', async (_label, badInput) => {
      const result = await runToolContract(searchAvailabilityTool, { block_fips: badInput });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams },
      });
      expect(mockGetDeploymentByBlock).not.toHaveBeenCalled();
    });

    it('repairs JSON-stringified arrays and integer elements through parseToolArguments', async () => {
      const b1 = '530330081021016';
      const b2 = '120950170151015';
      mockGetDeploymentByBlock.mockResolvedValue([
        { ...MOCK_PROVIDER, blockFips: b1, hoconum: '130152' },
        { ...MOCK_PROVIDER, blockFips: b2, hoconum: '130077', stateAbbr: 'FL' },
      ]);

      const fromJsonString = await runToolContract(searchAvailabilityTool, {
        block_fips: JSON.stringify([b1, b2]),
      });
      expect(fromJsonString.isError).not.toBe(true);
      expect(fromJsonString.structuredContent).toMatchObject({
        blocks: [
          { blockFips: b1, totalProviders: 1, hasFiling: true },
          { blockFips: b2, totalProviders: 1, hasFiling: true },
        ],
        totalProviders: 2,
      });
      expect(fromJsonString.structuredContent).not.toHaveProperty('blockFips');

      const fromMixedInt = await runToolContract(searchAvailabilityTool, {
        block_fips: [530330081021016, b2] as unknown as string[],
      });
      expect(fromMixedInt.isError).not.toBe(true);
      expect(fromMixedInt.structuredContent).toMatchObject({
        blocks: [
          { blockFips: b1, totalProviders: 1, hasFiling: true },
          { blockFips: b2, totalProviders: 1, hasFiling: true },
        ],
      });
    });

    it('keeps top-level blockFips for 1-distinct-block arrays including duplicates', async () => {
      const singleArr = await runToolContract(searchAvailabilityTool, {
        block_fips: ['530330081021016'],
      });
      expect(singleArr.structuredContent).toMatchObject({
        blockFips: '530330081021016',
        blocks: [{ blockFips: '530330081021016', totalProviders: 1, hasFiling: true }],
      });

      const dupArr = await runToolContract(searchAvailabilityTool, {
        block_fips: ['530330081021016', '530330081021016'],
      });
      expect(dupArr.structuredContent).toMatchObject({
        blockFips: '530330081021016',
        blocks: [{ blockFips: '530330081021016', totalProviders: 1, hasFiling: true }],
      });
      expect(mockGetDeploymentByBlock).toHaveBeenLastCalledWith(
        '530330081021016',
        expect.any(Object),
        expect.any(Object),
      );
    });

    it('omits top-level blockFips, preserves request order, counts cross-block distinct providers, and succeeds on mixed valid/unknown blocks', async () => {
      const b1 = '120950170151015';
      const b2 = '120950170151016';
      const b3 = '261279900000003';
      const missing = '999999999999999';
      mockGetDeploymentByBlock.mockImplementationOnce(
        async (_blocks: unknown, opts: { filedBlocks?: Set<string> }) => {
          opts.filedBlocks?.add(b1);
          opts.filedBlocks?.add(b2);
          opts.filedBlocks?.add(b3);
          return [
            { ...MOCK_PROVIDER, blockFips: b3, hoconum: '290111', stateAbbr: 'MI', techCode: '60' },
            { ...MOCK_PROVIDER, blockFips: b2, hoconum: '130235', stateAbbr: 'FL', techCode: '43' },
            { ...MOCK_PROVIDER, blockFips: b1, hoconum: '290111', stateAbbr: 'FL', techCode: '60' },
            { ...MOCK_PROVIDER, blockFips: b1, hoconum: '130077', stateAbbr: 'FL', techCode: '12' },
          ];
        },
      );

      // Include duplicates to verify first-occurrence deduplication in request order
      const result = await runToolContract(searchAvailabilityTool, {
        block_fips: [b2, b1, b2, missing, b3, b1],
        as_of_date: '2018-12-31',
      });
      expect(result.isError).not.toBe(true);
      expect(mockGetDeploymentByBlock).toHaveBeenCalledWith(
        [b2, b1, missing, b3],
        expect.any(Object),
        expect.any(Object),
      );

      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc).not.toHaveProperty('blockFips');
      expect(sc).not.toHaveProperty('remainingBlocks');
      expect(sc).toMatchObject({
        blocks: [
          { blockFips: b2, totalProviders: 1, hasFiling: true },
          { blockFips: b1, totalProviders: 2, hasFiling: true },
          { blockFips: missing, totalProviders: 0, hasFiling: false },
          { blockFips: b3, totalProviders: 1, hasFiling: true },
        ],
        // 130235, 130077, 290111 (290111 appears in both b1 and b3 — counted once globally)
        totalProviders: 3,
        providers: [
          { blockFips: b2, hoconum: '130235' },
          { blockFips: b1, hoconum: '130077' },
          { blockFips: b1, hoconum: '290111' },
          { blockFips: b3, hoconum: '290111' },
        ],
      });
      expect(sc.notice).toContain(missing);
      expect(sc.notice).toContain('2018-12-31');

      const rendered = JSON.stringify(result.content);
      expect(rendered).toContain('4 Census Blocks');
      expect(rendered).toContain(`**${missing}:** 0 distinct provider(s) (hasFiling: false)`);
      expect(rendered).toContain(`**Block:** ${b1}`);
      expect(rendered).toContain(missing);
    });

    it('caps reads at 100 distinct blocks, returns overflow in remainingBlocks, and combines notices', async () => {
      const blocks103 = Array.from(
        { length: 103 },
        (_, i) => `36061007600${String(1000 + i).padStart(4, '0')}`,
      );
      const legacyNotice =
        'FCC registration numbers and DBA names are temporarily unavailable for some mirrored offerings. Retry to fetch the missing details.';
      mockGetDeploymentByBlock.mockImplementationOnce(
        async (queried: string[], opts: { filedBlocks?: Set<string>; notices?: string[] }) => {
          for (const fips of queried) opts.filedBlocks?.add(fips);
          opts.notices?.push(legacyNotice);
          return queried.map((fips) => ({ ...MOCK_PROVIDER, blockFips: fips }));
        },
      );

      // Add duplicates inside the first 100 so deduplication runs before slicing at 100
      const result = await runToolContract(searchAvailabilityTool, {
        block_fips: [blocks103[0]!, blocks103[1]!, ...blocks103],
      });
      expect(result.isError).not.toBe(true);
      expect(mockGetDeploymentByBlock).toHaveBeenCalledWith(
        blocks103.slice(0, 100),
        expect.any(Object),
        expect.any(Object),
      );
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.remainingBlocks).toEqual(blocks103.slice(100));
      expect(sc.blocks).toHaveLength(100);
      expect(sc.notice).toContain('remainingBlocks');
      expect(sc.notice).toContain(legacyNotice);

      const rendered = JSON.stringify(result.content);
      expect(rendered).toContain('Remaining Blocks (3)');
      expect(rendered).toContain(blocks103[102]!);
      expect(rendered).toContain(legacyNotice);
    });

    it('throws block_not_found when unfiltered multi-block request has zero filings', async () => {
      mockGetDeploymentByBlock.mockResolvedValue([]);
      const result = await runToolContract(searchAvailabilityTool, {
        block_fips: ['999999999999998', '999999999999999'],
        as_of_date: '2018-12-31',
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain('2018-12-31');
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.NotFound,
          data: { reason: 'block_not_found' },
        },
      });
    });

    it('returns remainingBlocks instead of throwing block_not_found when first 100 of >100 blocks are unfiled', async () => {
      const blocks105 = Array.from(
        { length: 105 },
        (_, i) => `99999000000${String(1000 + i).padStart(4, '0')}`,
      );
      mockGetDeploymentByBlock.mockResolvedValueOnce([]);
      const result = await runToolContract(searchAvailabilityTool, {
        block_fips: blocks105,
        as_of_date: '2018-12-31',
      });
      expect(result.isError).not.toBe(true);
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.blocks).toHaveLength(100);
      expect(sc.providers).toEqual([]);
      expect(sc.totalProviders).toBe(0);
      expect(sc.remainingBlocks).toEqual(blocks105.slice(100));
      expect(sc.notice).toContain('remainingBlocks');
      expect(sc.notice).not.toContain('independent of active filters');
      expect(sc.notice).toContain('as_of_date=2018-12-31');

      const rendered = JSON.stringify(result.content);
      expect(rendered).toContain('Remaining Blocks (5)');
      expect(rendered).toContain(blocks105[104]!);
    });

    it('distinguishes filtered-out filings (hasFiling: true) from unfiled blocks (hasFiling: false)', async () => {
      const filed = '120950170151015';
      const unfiled = '999999999999999';

      // Case 1: single block with filings filtered out
      mockGetDeploymentByBlock.mockImplementationOnce(
        async (_blocks: unknown, opts: { filedBlocks?: Set<string> }) => {
          opts.filedBlocks?.add(filed);
          return [];
        },
      );
      const singleFiltered = await runToolContract(searchAvailabilityTool, {
        block_fips: filed,
        tech_filter: ['90'],
      });
      expect(singleFiltered.isError).not.toBe(true);
      expect(singleFiltered.structuredContent).toMatchObject({
        blockFips: filed,
        blocks: [{ blockFips: filed, totalProviders: 0, hasFiling: true }],
        providers: [],
        totalProviders: 0,
      });
      expect((singleFiltered.structuredContent as Record<string, unknown>).notice).toContain(
        'FCC Form 477 filings exist',
      );

      // Case 2: single block with no filings at all under a filter
      mockGetDeploymentByBlock.mockResolvedValueOnce([]);
      const singleUnfiled = await runToolContract(searchAvailabilityTool, {
        block_fips: unfiled,
        tech_filter: ['90'],
      });
      expect(singleUnfiled.isError).not.toBe(true);
      expect(singleUnfiled.structuredContent).toMatchObject({
        blockFips: unfiled,
        blocks: [{ blockFips: unfiled, totalProviders: 0, hasFiling: false }],
        providers: [],
        totalProviders: 0,
      });
      expect((singleUnfiled.structuredContent as Record<string, unknown>).notice).toContain(
        'No FCC Form 477 filings exist',
      );

      // Case 3: mixed filtered-out + unfiled multi-block
      mockGetDeploymentByBlock.mockImplementationOnce(
        async (_blocks: unknown, opts: { filedBlocks?: Set<string> }) => {
          opts.filedBlocks?.add(filed);
          return [];
        },
      );
      const mixed = await runToolContract(searchAvailabilityTool, {
        block_fips: [filed, unfiled],
        tech_filter: ['90'],
      });
      expect(mixed.isError).not.toBe(true);
      expect(mixed.structuredContent).toMatchObject({
        blocks: [
          { blockFips: filed, totalProviders: 0, hasFiling: true },
          { blockFips: unfiled, totalProviders: 0, hasFiling: false },
        ],
        providers: [],
        totalProviders: 0,
      });
      const mixedNotice = String((mixed.structuredContent as Record<string, unknown>).notice);
      expect(mixedNotice).toContain(filed);
      expect(mixedNotice).toContain(unfiled);
    });

    it('deterministically sorts duplicate (block, hoconum, techCode, providerId) rows by dbaName', async () => {
      const dcBlock = '110010010012023';
      const base = {
        blockFips: dcBlock,
        providerId: '78364',
        frn: '0003721396',
        providerName: 'US LEC LLC',
        holdingCompanyName: 'Windstream Holdings, Inc.',
        hoconum: '131413',
        stateAbbr: 'DC',
        techCode: '11',
        maxDownloadMbps: 0,
        maxUploadMbps: 0,
        consumer: false,
        business: true,
      };
      mockGetDeploymentByBlock.mockResolvedValueOnce([
        { ...base, dbaName: 'US LEC of Virginia, LLC' },
        { ...base, dbaName: 'PAETEC Business Services' },
      ]);

      const result = await runToolContract(searchAvailabilityTool, { block_fips: dcBlock });
      const sc = result.structuredContent as { providers: Array<{ dbaName?: string }> };
      expect(sc.providers.map((p) => p.dbaName)).toEqual([
        'PAETEC Business Services',
        'US LEC of Virginia, LLC',
      ]);
    });
  });
});
