/**
 * @fileoverview Tests for the fcc_get_provider tool.
 * @module tests/tools/get-provider.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getProviderTool } from '@/mcp-server/tools/definitions/get-provider.tool.js';
import { runToolContract } from './run-tool-contract.js';

const mockGetProviderSummary = vi.fn();

vi.mock('@/services/open-data/open-data-service.js', () => ({
  getOpenDataService: () => ({ getProviderSummary: mockGetProviderSummary }),
}));

/** Comcast Corporation's live tech=all national population figures. */
const MOCK_SUMMARY = {
  hoconum: '130317',
  holdingCompanyName: 'Comcast Corporation',
  techCodes: ['41', '50'],
  speedTierPopulation: {
    d_1: 0,
    d_2: 0,
    d_3: 0,
    d_4: 120819661,
    d_5: 120686133,
    d_6: 118750429,
    d_7: 118706136,
    d_8: 118706136,
  },
  uploadSpeedTierPopulation: {},
  technologyPopulation: [
    {
      techCode: '41',
      speedTierPopulation: { d_4: 116116597, d_5: 116062391 },
      uploadSpeedTierPopulation: {},
    },
    {
      techCode: '50',
      speedTierPopulation: { d_4: 4588764, d_8: 4565678 },
      uploadSpeedTierPopulation: {},
    },
  ],
};

describe('getProviderTool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetProviderSummary.mockResolvedValue(MOCK_SUMMARY);
  });

  describe('hoconum input validation', () => {
    it('accepts a numeric hoconum and defaults as_of_date to June 2021', () => {
      expect(getProviderTool.input.parse({ hoconum: '130317' })).toEqual({
        hoconum: '130317',
        as_of_date: '2021-06-30',
      });
    });

    it('maps blank as_of_date to the June 2021 default', () => {
      expect(getProviderTool.input.parse({ hoconum: '130317', as_of_date: '' })).toEqual({
        hoconum: '130317',
        as_of_date: '2021-06-30',
      });
    });

    it.each([
      ['non-numeric', 'not-a-number'],
      ['quote-bearing', "x'"],
      ['empty', ''],
      ['whitespace-padded', ' 130317 '],
      ['SoQL injection attempt', "130317' OR '1'='1"],
    ])('rejects a %s hoconum before the service is reached', (_label, hoconum) => {
      expect(() => getProviderTool.input.parse({ hoconum })).toThrow();
      expect(mockGetProviderSummary).not.toHaveBeenCalled();
    });

    it.each(['2016-06-30', '2022-06-30', '2021-6-30'])(
      'rejects unsupported as_of_date %s before the service is reached',
      (as_of_date) => {
        expect(() => getProviderTool.input.parse({ hoconum: '130317', as_of_date })).toThrow();
        expect(mockGetProviderSummary).not.toHaveBeenCalled();
      },
    );
  });

  it('returns provider profile for a valid hoconum', async () => {
    const ctx = createMockContext({ errors: getProviderTool.errors });
    const input = getProviderTool.input.parse({ hoconum: '130317' });
    const result = await getProviderTool.handler(input, ctx);
    expect(result.hoconum).toBe('130317');
    expect(result.holdingCompanyName).toBe('Comcast Corporation');
    expect(result.techCodes).toEqual(['41', '50']);
    expect(result.techLabels).toEqual(['Cable modem (DOCSIS 1, 1.1, 2.0)', 'Fiber to premises']);
    expect(result.technologyPopulation).toEqual([
      {
        techCode: '41',
        techLabel: 'Cable modem (DOCSIS 1, 1.1, 2.0)',
        speedTierPopulation: [
          { tier: '25 Mbps', population: 116116597 },
          { tier: '100 Mbps', population: 116062391 },
        ],
        uploadSpeedTierPopulation: [],
      },
      {
        techCode: '50',
        techLabel: 'Fiber to premises',
        speedTierPopulation: [
          { tier: '25 Mbps', population: 4588764 },
          { tier: '1000 Mbps', population: 4565678 },
        ],
        uploadSpeedTierPopulation: [],
      },
    ]);
    expect(mockGetProviderSummary).toHaveBeenCalledWith('130317', ctx, '2021-06-30');
  });

  it('labels every FCC deployment technology code the provider reports', async () => {
    const codes = ['0', '20', '30', '42', '43', '90'];
    mockGetProviderSummary.mockResolvedValue({
      ...MOCK_SUMMARY,
      techCodes: codes,
      technologyPopulation: codes.map((techCode) => ({
        techCode,
        speedTierPopulation: {},
        uploadSpeedTierPopulation: {},
      })),
    });
    const ctx = createMockContext({ errors: getProviderTool.errors });
    const input = getProviderTool.input.parse({ hoconum: '130317' });
    const result = await getProviderTool.handler(input, ctx);
    expect(result.techLabels).toEqual([
      'All other',
      'DSL (symmetric xDSL)',
      'Other copper wireline',
      'Cable modem (DOCSIS 3.0)',
      'Cable modem (DOCSIS 3.1)',
      'Electric power line',
    ]);
  });

  it('falls back to Technology <code> for undocumented numeric tech codes and renders June 2021 dataVintage on both surfaces', async () => {
    mockGetProviderSummary.mockResolvedValue({
      ...MOCK_SUMMARY,
      hoconum: '260049',
      holdingCompanyName: 'SMR Communications',
      techCodes: ['44'],
      speedTierPopulation: { d_2: 4 },
      uploadSpeedTierPopulation: { u_2: 4 },
      technologyPopulation: [
        {
          techCode: '44',
          speedTierPopulation: { d_1: 4, d_2: 4 },
          uploadSpeedTierPopulation: { u_1: 4, u_2: 4 },
        },
      ],
    });
    const wire = await runToolContract(getProviderTool, { hoconum: '260049' });
    expect(wire.structuredContent).toMatchObject({
      hoconum: '260049',
      techCodes: ['44'],
      techLabels: ['Technology 44'],
      technologyPopulation: [
        {
          techCode: '44',
          techLabel: 'Technology 44',
          speedTierPopulation: [
            { tier: '0.2 Mbps or any', population: 4 },
            { tier: '4 Mbps', population: 4 },
          ],
          uploadSpeedTierPopulation: [
            { tier: '0.2 Mbps or any', population: 4 },
            { tier: '1 Mbps', population: 4 },
          ],
        },
      ],
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
    });
    const rendered = JSON.stringify(wire.content);
    expect(rendered).toContain('Technology 44');
    expect(rendered).toContain('0.2 Mbps or any');
    expect(rendered).toContain('June 2021 (latest Form 477 snapshot served here)');
  });

  it('labels d_1 as "0.2 Mbps or any" and orders download tiers by FCC threshold regardless of key order', async () => {
    mockGetProviderSummary.mockResolvedValue({
      ...MOCK_SUMMARY,
      techCodes: ['50'],
      speedTierPopulation: { d_8: 100, d_4: 200, d_1: 300 },
      uploadSpeedTierPopulation: { u_9: 50, u_1: 300 },
      technologyPopulation: [
        {
          techCode: '50',
          speedTierPopulation: { d_8: 90, d_1: 250 },
          uploadSpeedTierPopulation: { u_1: 250 },
        },
      ],
    });
    const wire = await runToolContract(getProviderTool, { hoconum: '130317' });
    expect(wire.structuredContent).toMatchObject({
      speedTierPopulation: [
        { tier: '0.2 Mbps or any', population: 300 },
        { tier: '25 Mbps', population: 200 },
        { tier: '1000 Mbps', population: 100 },
      ],
      technologyPopulation: [
        {
          techCode: '50',
          techLabel: 'Fiber to premises',
          speedTierPopulation: [
            { tier: '0.2 Mbps or any', population: 250 },
            { tier: '1000 Mbps', population: 90 },
          ],
          uploadSpeedTierPopulation: [{ tier: '0.2 Mbps or any', population: 250 }],
        },
      ],
    });
  });

  it('labels speed tiers with the FCC published thresholds', async () => {
    const ctx = createMockContext({ errors: getProviderTool.errors });
    const input = getProviderTool.input.parse({ hoconum: '130317' });
    const result = await getProviderTool.handler(input, ctx);
    expect(result.speedTierPopulation).toEqual([
      { tier: '25 Mbps', population: 120819661 },
      { tier: '100 Mbps', population: 120686133 },
      { tier: '250 Mbps', population: 118750429 },
      { tier: '500 Mbps', population: 118706136 },
      { tier: '1000 Mbps', population: 118706136 },
    ]);
  });

  it('filters zero-count speed tiers from speedTierPopulation', async () => {
    const ctx = createMockContext({ errors: getProviderTool.errors });
    const input = getProviderTool.input.parse({ hoconum: '130317' });
    const result = await getProviderTool.handler(input, ctx);
    // d_1, d_2, d_3 are 0 and should be filtered out
    expect(result.speedTierPopulation.some((t) => t.population === 0)).toBe(false);
    expect(result.speedTierPopulation.length).toBe(5);
  });

  it('reports published upload population as a separate direction in both result surfaces', async () => {
    mockGetProviderSummary.mockResolvedValue({
      hoconum: '130079',
      holdingCompanyName: 'Radiate Holdings, LP',
      techCodes: ['30'],
      speedTierPopulation: { d_5: 8952853 },
      uploadSpeedTierPopulation: { u_1: 8957060, u_4: 8952835, u_5: 3056565, u_9: 0 },
      technologyPopulation: [
        {
          techCode: '30',
          speedTierPopulation: { d_5: 8952853 },
          uploadSpeedTierPopulation: { u_1: 8957060, u_4: 8952835, u_5: 3056565, u_9: 0 },
        },
      ],
    });
    const wire = await runToolContract(getProviderTool, { hoconum: '130079' });
    expect(wire.structuredContent).toMatchObject({
      speedTierPopulation: [{ tier: '100 Mbps', population: 8952853 }],
      uploadSpeedTierPopulation: [
        { tier: '0.2 Mbps or any', population: 8957060 },
        { tier: '10 Mbps', population: 8952835 },
        { tier: '25 Mbps', population: 3056565 },
      ],
      technologyPopulation: [
        {
          techCode: '30',
          techLabel: 'Other copper wireline',
          speedTierPopulation: [{ tier: '100 Mbps', population: 8952853 }],
          uploadSpeedTierPopulation: [
            { tier: '0.2 Mbps or any', population: 8957060 },
            { tier: '10 Mbps', population: 8952835 },
            { tier: '25 Mbps', population: 3056565 },
          ],
        },
      ],
    });
    const rendered = JSON.stringify(wire.content);
    expect(rendered).toContain('Download Speed');
    expect(rendered).toContain('Upload Speed');
    expect(rendered).toContain('Coverage by Technology');
    expect(rendered).toContain('must not be summed');
    expect(rendered).toContain('8,952,835');
    expect(rendered).toContain('3,056,565');
  });

  it('keeps an all-zero technology row in technologyPopulation and renders cleanly without an empty table', async () => {
    mockGetProviderSummary.mockResolvedValue({
      hoconum: '220069',
      holdingCompanyName: 'Zero Pop Cable Co',
      techCodes: ['43'],
      speedTierPopulation: { d_1: 0, d_2: 0 },
      uploadSpeedTierPopulation: { u_1: 0 },
      technologyPopulation: [
        {
          techCode: '43',
          speedTierPopulation: { d_1: 0, d_2: 0 },
          uploadSpeedTierPopulation: { u_1: 0 },
        },
      ],
    });
    const wire = await runToolContract(getProviderTool, { hoconum: '220069' });
    expect(wire.structuredContent).toMatchObject({
      techCodes: ['43'],
      technologyPopulation: [
        {
          techCode: '43',
          techLabel: 'Cable modem (DOCSIS 3.1)',
          speedTierPopulation: [],
          uploadSpeedTierPopulation: [],
        },
      ],
    });
    const rendered = JSON.stringify(wire.content);
    expect(rendered).toContain('Cable modem (DOCSIS 3.1) (code: 43)');
    expect(rendered).toContain('No covered population reported at any speed tier.');
    expect(rendered).not.toContain('| Speed Tier |');
  });

  it('returns an empty profile body when the provider reports no national coverage', async () => {
    mockGetProviderSummary.mockResolvedValue({
      hoconum: '130982',
      holdingCompanyName: 'Zayo Group, LLC',
      techCodes: [],
      speedTierPopulation: {},
      uploadSpeedTierPopulation: {},
      technologyPopulation: [],
    });
    const ctx = createMockContext({ errors: getProviderTool.errors });
    const input = getProviderTool.input.parse({ hoconum: '130982' });
    const result = await getProviderTool.handler(input, ctx);
    expect(result.holdingCompanyName).toBe('Zayo Group, LLC');
    expect(result.techCodes).toEqual([]);
    expect(result.techLabels).toEqual([]);
    expect(result.speedTierPopulation).toEqual([]);
    expect(result.uploadSpeedTierPopulation).toEqual([]);
    expect(result.technologyPopulation).toEqual([]);
    const wire = await runToolContract(getProviderTool, { hoconum: '130982' });
    expect(wire.structuredContent).toMatchObject({
      notice: expect.stringContaining('fcc_search_availability'),
    });
    expect(JSON.stringify(wire.content)).toContain(
      getProviderTool.enrichment!.notice.parse(Reflect.get(wire.structuredContent!, 'notice')),
    );
  });

  it('qualifies the empty population notice for historical filings', async () => {
    mockGetProviderSummary.mockResolvedValue({
      hoconum: '130982',
      holdingCompanyName: 'Historical Business Carrier',
      techCodes: [],
      speedTierPopulation: {},
      uploadSpeedTierPopulation: {},
      technologyPopulation: [],
    });
    const wire = await runToolContract(getProviderTool, {
      hoconum: '130982',
      as_of_date: '2017-06-30',
    });
    expect(wire.structuredContent).toMatchObject({
      dataVintage: '2017-06-30',
      vintageNotice: expect.stringContaining('Provider Table series'),
      notice: expect.stringContaining('fcc_search_availability with as_of_date=2017-06-30'),
    });
    expect(String(Reflect.get(wire.structuredContent!, 'vintageNotice'))).not.toContain(
      'Area Table',
    );
    const rendered = JSON.stringify(wire.content);
    expect(rendered).toContain('Provider Table series');
    expect(rendered).not.toContain('Area Table');
    expect(rendered).toContain('fcc_search_availability with as_of_date=2017-06-30');
  });

  it('omits vintageNotice for 2020-12-31 and 2021-06-30 and includes provider-scoped vintageNotice for earlier dates', async () => {
    for (const date of ['2016-12-31', '2017-06-30', '2020-06-30'] as const) {
      const wire = await runToolContract(getProviderTool, {
        hoconum: '130317',
        as_of_date: date,
      });
      expect(wire.structuredContent).toMatchObject({
        dataVintage: date,
        vintageNotice: expect.stringContaining('December 2020'),
      });
      expect(String(Reflect.get(wire.structuredContent!, 'vintageNotice'))).toContain(
        'Provider Table',
      );
      expect(String(Reflect.get(wire.structuredContent!, 'vintageNotice'))).not.toContain(
        'Area Table',
      );
      expect(JSON.stringify(wire.content)).toContain('Provider Table series');
    }

    for (const [date, expectedVintage] of [
      ['2020-12-31', '2020-12-31'],
      ['2021-06-30', 'June 2021 (latest Form 477 snapshot served here)'],
    ] as const) {
      const wire = await runToolContract(getProviderTool, {
        hoconum: '130317',
        as_of_date: date,
      });
      expect(wire.structuredContent).toMatchObject({ dataVintage: expectedVintage });
      expect(wire.structuredContent).not.toHaveProperty('vintageNotice');
      expect(JSON.stringify(wire.content)).not.toContain('discontinuity');
    }
  });

  it('omits the empty population notice when only upload coverage is reported', async () => {
    mockGetProviderSummary.mockResolvedValue({
      ...MOCK_SUMMARY,
      speedTierPopulation: {},
      uploadSpeedTierPopulation: { u_4: 500 },
    });
    const wire = await runToolContract(getProviderTool, { hoconum: '130317' });
    expect(wire.structuredContent).toMatchObject({
      speedTierPopulation: [],
      uploadSpeedTierPopulation: [{ tier: '10 Mbps', population: 500 }],
    });
    expect(wire.structuredContent).not.toHaveProperty('notice');
    expect(JSON.stringify(wire.content)).not.toContain('No national population coverage');
  });

  it('throws provider_not_found when service returns null', async () => {
    mockGetProviderSummary.mockResolvedValue(null);
    const ctx = createMockContext({ errors: getProviderTool.errors });
    const input = getProviderTool.input.parse({ hoconum: '999999' });
    await expect(getProviderTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'provider_not_found' },
    });
  });

  it('includes the historical filing date in provider_not_found message for earlier dates', async () => {
    mockGetProviderSummary.mockResolvedValue(null);
    const wire = await runToolContract(getProviderTool, {
      hoconum: '130403',
      as_of_date: '2017-06-30',
    });
    expect(wire.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        message: expect.stringContaining('2017-06-30'),
        data: { reason: 'provider_not_found' },
      },
    });
  });

  it('formats output with hoconum, company name, tech labels, speed tiers, and per-technology coverage', () => {
    const output = {
      hoconum: '130317',
      holdingCompanyName: 'Comcast Corporation',
      techCodes: ['41', '50'],
      techLabels: ['Cable modem (DOCSIS 1, 1.1, 2.0)', 'Fiber to premises'],
      speedTierPopulation: [
        { tier: '25 Mbps', population: 120819661 },
        { tier: '100 Mbps', population: 120686133 },
      ],
      uploadSpeedTierPopulation: [],
      technologyPopulation: [
        {
          techCode: '41',
          techLabel: 'Cable modem (DOCSIS 1, 1.1, 2.0)',
          speedTierPopulation: [{ tier: '25 Mbps', population: 116116597 }],
          uploadSpeedTierPopulation: [],
        },
        {
          techCode: '50',
          techLabel: 'Fiber to premises',
          speedTierPopulation: [{ tier: '25 Mbps', population: 4588764 }],
          uploadSpeedTierPopulation: [],
        },
      ],
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
    };
    const blocks = getProviderTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('130317');
    expect(text).toContain('Comcast Corporation');
    expect(text).toContain('Cable modem');
    expect(text).toContain('Fiber');
    expect(text).toContain('120,819,661');
    expect(text).toContain('116,116,597');
    expect(text).toContain('4,588,764');
    expect(text).toContain('25 Mbps');
    expect(text).toContain('Population');
    expect(text).toContain('Coverage by Technology');
    expect(text).toContain('must not be summed');
    expect(text).not.toContain('Locations');
  });

  it('formats the no-national-coverage case without an empty coverage table', async () => {
    mockGetProviderSummary.mockResolvedValue({
      hoconum: '130982',
      holdingCompanyName: 'Zayo Group, LLC',
      techCodes: [],
      speedTierPopulation: {},
      uploadSpeedTierPopulation: {},
      technologyPopulation: [],
    });
    const wire = await runToolContract(getProviderTool, { hoconum: '130982' });
    const text = JSON.stringify(wire.content);
    expect(text).toContain('130982');
    expect(text).toContain('Zayo Group, LLC');
    expect(text).toContain('No national population coverage');
    expect(text).not.toContain('| Speed Tier |');
  });

  it('handles sparse speed tier data — no zero tiers in output', () => {
    const output = {
      hoconum: '130317',
      holdingCompanyName: 'Comcast Corporation',
      techCodes: ['50'],
      techLabels: ['Fiber to premises'],
      speedTierPopulation: [],
      uploadSpeedTierPopulation: [],
      technologyPopulation: [
        {
          techCode: '50',
          techLabel: 'Fiber to premises',
          speedTierPopulation: [],
          uploadSpeedTierPopulation: [],
        },
      ],
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
    };
    const blocks = getProviderTool.format!(output);
    expect(blocks.length).toBeGreaterThan(0);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('130317');
    expect(text).not.toContain('| Speed Tier |');
  });
});
