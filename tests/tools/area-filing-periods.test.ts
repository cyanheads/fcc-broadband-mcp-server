/**
 * @fileoverview Integration tests for historical Form 477 Area Table routing.
 * @module tests/tools/area-filing-periods.test
 */

import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compareAreasTool } from '@/mcp-server/tools/definitions/compare-areas.tool.js';
import { findUnderservedTool } from '@/mcp-server/tools/definitions/find-underserved.tool.js';
import { getCoverageSummaryTool } from '@/mcp-server/tools/definitions/get-coverage-summary.tool.js';
import { getProviderTool } from '@/mcp-server/tools/definitions/get-provider.tool.js';
import {
  AREA_FILING_DATES_OLDEST_FIRST,
  AREA_TABLE_BY_DATE,
  type AreaFilingDate,
  DEPLOYMENT_TABLE_BY_DATE,
  PROVIDER_TABLE_BY_DATE,
} from '@/services/open-data/area-filing-periods.js';
import { Form477Mirror } from '@/services/open-data/mirror/form477-mirror.js';
import { initOpenDataService } from '@/services/open-data/open-data-service.js';

describe('historical Area Table tools', () => {
  beforeEach(() => {
    initOpenDataService({} as AppConfig, {} as StorageService, {
      mirrorEnabled: false,
      mirrorPath: 'unused',
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('keeps an explicit June 2021 selection byte-identical to the default national read', async () => {
    const fetchMock = vi.fn((_url: string) => Response.json([{ has_0: '15', has_1: '30' }]));
    vi.stubGlobal('fetch', fetchMock);
    const args = { geography_type: 'nation' } as const;
    const defaultResult = await runToolContract(getCoverageSummaryTool, args);
    const explicitResult = await runToolContract(getCoverageSummaryTool, {
      ...args,
      as_of_date: '2021-06-30',
    });
    expect(defaultResult.structuredContent).toMatchObject({
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
      population: { total: 45 },
    });
    expect(defaultResult.structuredContent).not.toHaveProperty('vintageNotice');
    expect(JSON.stringify(defaultResult.content)).toContain('latest Form 477 snapshot served here');
    expect(defaultResult.structuredContent).toEqual(explicitResult.structuredContent);
    expect(defaultResult.content).toEqual(explicitResult.content);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [url] of fetchMock.mock.calls) {
      const request = new URL(url);
      expect(request.pathname).toBe('/resource/xvwq-qtaj.json');
      expect(request.searchParams.get('$where')).toBe(
        "type='nation' AND id='0' AND tech='acfow' AND speed='25'",
      );
    }
  });

  it.each(['2015-06-30', '2015-12-31', '2016-06-30', '2022-06-30', '2021-6-30'])(
    'rejects unsupported date %s in all three tools before a network read',
    async (as_of_date) => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      // Exercise raw wire input before the narrower per-tool schema accepts it.
      const call = runToolContract<Parameters<typeof runToolContract>[0]>;
      const results = await Promise.all([
        call(getCoverageSummaryTool, { geography_type: 'nation', as_of_date }),
        call(compareAreasTool, {
          geography_type: 'state',
          geography_ids: ['28', '11'],
          as_of_date,
        }),
        call(findUnderservedTool, { as_of_date }),
      ]);
      for (const result of results) {
        expect(result.structuredContent).toMatchObject({
          error: {
            code: -32602,
            data: {
              reason: 'invalid_arguments',
              recovery: { hint: expect.stringContaining('as_of_date') },
            },
          },
        });
        expect(JSON.stringify(result.content)).toContain('invalid_arguments');
        expect(JSON.stringify(result.content)).toContain('as_of_date');
      }
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('selects the older dataset for the filtered read and unfiltered confirmation, and looks up names for the same year', async () => {
    const queries: URL[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      const request = new URL(url);
      queries.push(request);
      const where = request.searchParams.get('$where') ?? '';
      if (request.pathname.endsWith('/v5vt-e7vw.json')) {
        return Response.json([{ name: 'Austin-Round Rock, TX' }]);
      }
      return Response.json(
        where.includes("tribal_non='T'")
          ? []
          : [{ id: '12420', urban_rural: 'U', tribal_non: 'N', has_0: '15', has_1: '30' }],
      );
    });
    const result = await runToolContract(getCoverageSummaryTool, {
      geography_type: 'cbsa',
      geography_id: '12420',
      tribal_filter: 'T',
      as_of_date: '2016-12-31',
    });
    expect(result.structuredContent).toMatchObject({
      dataVintage: '2016-12-31',
      geography: { name: 'Austin-Round Rock, TX' },
      population: { total: 0 },
      notice: expect.stringContaining('No population rows'),
      vintageNotice: expect.stringContaining('December 2020'),
    });
    expect(JSON.stringify(result.content)).toContain('2016-12-31');
    expect(JSON.stringify(result.content)).toContain('December 2020');
    expect(JSON.stringify(result.content)).toContain('Austin-Round Rock, TX');
    expect(queries.filter((url) => url.pathname.endsWith('/xv2f-wqqz.json'))).toHaveLength(2);
    expect(queries.filter((url) => url.pathname.endsWith('/v5vt-e7vw.json'))).toEqual([
      expect.objectContaining({ search: expect.stringContaining('2016') }),
    ]);
  });

  it('selects the comparison snapshot and its batch name year', async () => {
    const queries: URL[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      const request = new URL(url);
      queries.push(request);
      return Response.json(
        request.pathname.endsWith('/v5vt-e7vw.json')
          ? [{ geoid: '12420', name: 'Austin-Round Rock, TX' }]
          : [{ id: '12420', has_0: '15', has_1: '30' }],
      );
    });
    const result = await runToolContract(compareAreasTool, {
      geography_type: 'cbsa',
      geography_ids: ['12420', '10540'],
      as_of_date: '2017-12-31',
    });
    expect(result.structuredContent).toMatchObject({
      dataVintage: '2017-12-31',
      vintageNotice: expect.stringContaining('December 2020'),
      unmatchedIds: ['10540'],
      areas: [{ id: '12420', name: 'Austin-Round Rock, TX', noCoverage: 15 }],
    });
    expect(JSON.stringify(result.content)).toContain('2017-12-31');
    expect(JSON.stringify(result.content)).toContain('December 2020');
    expect(queries[0]?.pathname).toBe('/resource/fnid-qg8r.json');
    expect(queries[1]?.searchParams.get('$where')).toContain("year='2017'");
  });

  it('retains the historical vintage and comparison notice past an exhausted ranking page', async () => {
    const fetchMock = vi.fn((_url: string) =>
      Response.json([{ id: '28115', has_0: '14008', has_1: '4182' }]),
    );
    vi.stubGlobal('fetch', fetchMock);
    const result = await runToolContract(findUnderservedTool, {
      state: 'MS',
      as_of_date: '2020-06-30',
      offset: 1,
    });
    expect(result.structuredContent).toMatchObject({
      areas: [],
      offset: 1,
      dataVintage: '2020-06-30',
      vintageNotice: expect.stringContaining('December 2020'),
    });
    expect(JSON.stringify(result.content)).toContain('2020-06-30');
    expect(JSON.stringify(result.content)).toContain('December 2020');
    expect(JSON.stringify(result.content)).toContain('This page is exhausted.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URL(fetchMock.mock.calls[0]![0]).pathname).toBe('/resource/wxit-5xtm.json');
  });

  it('ranks the selected snapshot before paging and requests only the returned names', async () => {
    const fetchMock = vi.fn((url: string) => {
      const request = new URL(url);
      if (request.pathname === '/resource/v5vt-e7vw.json') {
        return Response.json([
          { geoid: '28115', name: 'Pontotoc County, MS' },
          { geoid: '28115', name: 'Pontotoc County, MS' },
        ]);
      }
      return Response.json([
        { id: '28115', has_0: '14008', has_1: '4182' },
        { id: '28049', has_0: '15000', has_1: '5000' },
        { id: '28045', has_0: '5000', has_1: '9000' },
      ]);
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await runToolContract(findUnderservedTool, {
      state: 'MS',
      as_of_date: '2020-06-30',
      offset: 1,
      limit: 1,
    });
    expect(result.structuredContent).toMatchObject({
      areas: [{ id: '28115', rank: 2, name: 'Pontotoc County, MS', noCoverage: 14_008 }],
      offset: 1,
      nextOffset: 2,
      dataVintage: '2020-06-30',
      vintageNotice: expect.stringContaining('December 2020'),
    });
    expect(JSON.stringify(result.content)).toContain('Pontotoc County, MS (28115)');
    expect(JSON.stringify(result.content)).toContain('14,008');
    expect(JSON.stringify(result.content)).toContain('December 2020');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [areaRequest, nameRequest] = fetchMock.mock.calls.map(([url]) => new URL(url));
    expect(areaRequest?.pathname).toBe('/resource/wxit-5xtm.json');
    expect(nameRequest?.pathname).toBe('/resource/v5vt-e7vw.json');
    expect(nameRequest?.searchParams.get('$where')).toBe(
      "year='2020' AND type='county' AND geoid IN ('28115')",
    );
  });

  it('returns December 2020 without the pre-December comparison notice', async () => {
    const fetchMock = vi.fn((_url: string) => Response.json([]));
    vi.stubGlobal('fetch', fetchMock);
    const result = await runToolContract(findUnderservedTool, {
      state: 'MS',
      as_of_date: '2020-12-31',
    });
    expect(result.structuredContent).toMatchObject({ areas: [], dataVintage: '2020-12-31' });
    expect(result.structuredContent).not.toHaveProperty('vintageNotice');
    expect(JSON.stringify(result.content)).not.toContain('discontinuity');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URL(fetchMock.mock.calls[0]![0]).pathname).toBe('/resource/ymd4-xaiz.json');
  });
});

/** Captured live FCC Provider Table rows for Frontier (130258, 2021-06-30, yd9y-6jqe). */
const LIVE_FRONTIER_2021_ROWS = [
  {
    hoconum: '130258',
    tech: 'all',
    d_1: '35450706',
    d_2: '34388790',
    d_3: '32771056',
    d_4: '23703404',
    d_5: '15149676',
    d_6: '11557400',
    d_7: '11546797',
    d_8: '11527428',
    u_1: '35037567',
    u_2: '35037567',
    u_3: '19546013',
    u_4: '11608796',
    u_5: '11604350',
    u_6: '11598659',
    u_7: '11554049',
    u_8: '11543492',
    u_9: '11525195',
  },
  {
    hoconum: '130258',
    tech: 'adsl',
    d_1: '34762891',
    d_2: '32425357',
    d_3: '26657148',
    d_4: '13234435',
    d_5: '4011669',
    d_6: '0',
    d_7: '0',
    d_8: '0',
    u_1: '34071884',
    u_2: '34071884',
    u_3: '8354340',
    u_4: '0',
    u_5: '0',
    u_6: '0',
    u_7: '0',
    u_8: '0',
    u_9: '0',
  },
  {
    hoconum: '130258',
    tech: '10',
    d_1: '33851209',
    d_2: '30048870',
    d_3: '0',
    d_4: '0',
    d_5: '0',
    d_6: '0',
    d_7: '0',
    d_8: '0',
    u_1: '32510829',
    u_2: '32510829',
    u_3: '0',
    u_4: '0',
    u_5: '0',
    u_6: '0',
    u_7: '0',
    u_8: '0',
    u_9: '0',
  },
  {
    hoconum: '130258',
    tech: '11',
    d_1: '32995323',
    d_2: '29990285',
    d_3: '26657080',
    d_4: '0',
    d_5: '0',
    d_6: '0',
    d_7: '0',
    d_8: '0',
    u_1: '32095603',
    u_2: '32095603',
    u_3: '0',
    u_4: '0',
    u_5: '0',
    u_6: '0',
    u_7: '0',
    u_8: '0',
    u_9: '0',
  },
  {
    hoconum: '130258',
    tech: '12',
    d_1: '17164803',
    d_2: '17164803',
    d_3: '15379505',
    d_4: '13234435',
    d_5: '4011669',
    d_6: '0',
    d_7: '0',
    d_8: '0',
    u_1: '17164803',
    u_2: '17164803',
    u_3: '8354340',
    u_4: '0',
    u_5: '0',
    u_6: '0',
    u_7: '0',
    u_8: '0',
    u_9: '0',
  },
  {
    hoconum: '130258',
    tech: '50',
    d_1: '11610065',
    d_2: '11610065',
    d_3: '11610065',
    d_4: '11608923',
    d_5: '11599896',
    d_6: '11557400',
    d_7: '11546797',
    d_8: '11527428',
    u_1: '11610065',
    u_2: '11610065',
    u_3: '11610065',
    u_4: '11608796',
    u_5: '11604350',
    u_6: '11598659',
    u_7: '11554049',
    u_8: '11543492',
    u_9: '11525195',
  },
  {
    hoconum: '130258',
    tech: '70',
    d_1: '917047',
    d_2: '917047',
    d_3: '917047',
    d_4: '673978',
    d_5: '0',
    d_6: '0',
    d_7: '0',
    d_8: '0',
    u_1: '917047',
    u_2: '917047',
    u_3: '673978',
    u_4: '0',
    u_5: '0',
    u_6: '0',
    u_7: '0',
    u_8: '0',
    u_9: '0',
  },
];

/** Captured live FCC Provider Table rows for AT&T (130077, 2021-06-30, yd9y-6jqe). */
const LIVE_ATT_2021_ROWS = [
  {
    hoconum: '130077',
    tech: 'all',
    d_1: '132100571',
    d_2: '126324777',
    d_3: '118765004',
    d_4: '101225470',
    d_5: '79743252',
    d_6: '42903405',
    d_7: '42903405',
    d_8: '42901530',
    u_1: '132025534',
    u_2: '126897859',
    u_3: '99557856',
    u_4: '96232608',
    u_5: '42908434',
    u_6: '42903405',
    u_7: '42901530',
    u_8: '42901530',
    u_9: '42901530',
  },
  { hoconum: '130077', tech: 'adsl', d_1: '127240203', u_1: '127123600' },
  { hoconum: '130077', tech: 'other', d_1: '46507', u_1: '46507' },
  { hoconum: '130077', tech: '10', d_1: '31481643', d_2: '16471923', u_1: '30577410' },
  {
    hoconum: '130077',
    tech: '11',
    d_1: '119460054',
    d_2: '111844407',
    d_3: '105577191',
    d_4: '5834640',
    u_1: '119460054',
    u_2: '117235454',
    u_3: '302696',
  },
  {
    hoconum: '130077',
    tech: '12',
    d_1: '84696390',
    d_2: '84696390',
    d_3: '84696372',
    d_4: '84610329',
    d_5: '52801922',
    u_1: '84696390',
    u_2: '84696390',
    u_3: '84667824',
    u_4: '78544022',
  },
  {
    hoconum: '130077',
    tech: '20',
    d_1: '46507',
    d_2: '0',
    d_3: '0',
    d_4: '0',
    d_5: '0',
    d_6: '0',
    d_7: '0',
    d_8: '0',
    u_1: '46507',
    u_2: '0',
    u_3: '0',
    u_4: '0',
    u_5: '0',
    u_6: '0',
    u_7: '0',
    u_8: '0',
    u_9: '0',
  },
  {
    hoconum: '130077',
    tech: '50',
    d_1: '42911518',
    d_2: '42911518',
    d_3: '42911518',
    d_4: '42908552',
    d_5: '42903405',
    d_6: '42903405',
    d_7: '42903405',
    d_8: '42901530',
    u_1: '42911518',
    u_2: '42911518',
    u_3: '42908552',
    u_4: '42908434',
    u_5: '42908434',
    u_6: '42903405',
    u_7: '42901530',
    u_8: '42901530',
    u_9: '42901530',
  },
  {
    hoconum: '130077',
    tech: '70',
    d_1: '2342708',
    d_2: '2342708',
    d_3: '2342708',
    d_4: '0',
    u_1: '2342708',
    u_2: '2342708',
    u_3: '0',
  },
];

describe('historical Provider Table routing and per-technology coverage (#74, #79)', () => {
  beforeEach(() => {
    initOpenDataService({} as AppConfig, {} as StorageService, {
      mirrorEnabled: false,
      mirrorPath: 'unused',
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('keeps default, explicit 2021-06-30, and blank as_of_date byte-identical on fcc_get_provider', async () => {
    const fetchMock = vi.fn((url: string) => {
      const path = new URL(url).pathname;
      if (path === '/resource/jdr4-3q4p.json') {
        return Response.json([
          { hoconum: '130258', holdingcompanyname: 'Frontier Communications Corporation' },
        ]);
      }
      if (path === '/resource/yd9y-6jqe.json') {
        return Response.json(LIVE_FRONTIER_2021_ROWS);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const defaulted = await runToolContract(getProviderTool, { hoconum: '130258' });
    const explicit = await runToolContract(getProviderTool, {
      hoconum: '130258',
      as_of_date: '2021-06-30',
    });
    const blank = await runToolContract(getProviderTool, {
      hoconum: '130258',
      as_of_date: '' as never,
    });

    expect(defaulted.structuredContent).toEqual(explicit.structuredContent);
    expect(defaulted.structuredContent).toEqual(blank.structuredContent);
    expect(defaulted.content).toEqual(explicit.content);
    expect(defaulted.content).toEqual(blank.content);
    expect(fetchMock).toHaveBeenCalledTimes(6);

    const parsed = getProviderTool.output.parse(defaulted.structuredContent);
    expect(parsed.techCodes).toEqual(['10', '11', '12', '50', '70']);
    expect(parsed.speedTierPopulation[0]).toEqual({
      tier: '0.2 Mbps or any',
      population: 35450706,
    });
    expect(parsed.vintageNotice).toBeUndefined();

    const fiber = parsed.technologyPopulation.find((t) => t.techCode === '50');
    expect(fiber?.techLabel).toBe('Fiber to premises');
    expect(fiber?.speedTierPopulation).toContainEqual({ tier: '25 Mbps', population: 11608923 });
    expect(fiber?.speedTierPopulation).toContainEqual({ tier: '1000 Mbps', population: 11527428 });
    expect(fiber?.uploadSpeedTierPopulation).toContainEqual({
      tier: '3 Mbps',
      population: 11610065,
    });

    const vdsl = parsed.technologyPopulation.find((t) => t.techCode === '12');
    expect(vdsl?.speedTierPopulation).toContainEqual({ tier: '25 Mbps', population: 13234435 });
    expect(vdsl?.speedTierPopulation.some((t) => t.tier === '1000 Mbps')).toBe(false);
    expect(vdsl?.uploadSpeedTierPopulation).toContainEqual({ tier: '3 Mbps', population: 8354340 });

    const fw = parsed.technologyPopulation.find((t) => t.techCode === '70');
    expect(fw?.speedTierPopulation).toContainEqual({ tier: '25 Mbps', population: 673978 });
    expect(fw?.uploadSpeedTierPopulation).toContainEqual({ tier: '3 Mbps', population: 673978 });

    const rendered = JSON.stringify(defaulted.content);
    expect(rendered).toContain('0.2 Mbps or any');
    expect(rendered).toContain('11,608,923');
    expect(rendered).toContain('13,234,435');
    expect(rendered).toContain('673,978');
    expect(rendered).toContain('must not be summed');
  });

  it('excludes all/adsl/other rollups and keeps code 20 on AT&T (130077)', async () => {
    vi.stubGlobal('fetch', (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/resource/jdr4-3q4p.json') {
        return Response.json([{ hoconum: '130077', holdingcompanyname: 'AT&T Inc.' }]);
      }
      return Response.json(LIVE_ATT_2021_ROWS);
    });
    const wire = await runToolContract(getProviderTool, { hoconum: '130077' });
    const parsed = getProviderTool.output.parse(wire.structuredContent);
    expect(parsed.techCodes).toEqual(['10', '11', '12', '20', '50', '70']);
    expect(parsed.technologyPopulation.map((t) => t.techCode)).toEqual([
      '10',
      '11',
      '12',
      '20',
      '50',
      '70',
    ]);
    const tech20 = parsed.technologyPopulation.find((t) => t.techCode === '20');
    expect(tech20).toEqual({
      techCode: '20',
      techLabel: 'DSL (symmetric xDSL)',
      speedTierPopulation: [{ tier: '0.2 Mbps or any', population: 46507 }],
      uploadSpeedTierPopulation: [{ tier: '0.2 Mbps or any', population: 46507 }],
    });
  });

  it.each(Object.keys(PROVIDER_TABLE_BY_DATE) as AreaFilingDate[])(
    'routes %s to its exact Deployment and Provider tables in 2 parallel queries',
    async (asOfDate) => {
      const expectedDep = `/resource/${DEPLOYMENT_TABLE_BY_DATE[asOfDate]}.json`;
      const expectedProv = `/resource/${PROVIDER_TABLE_BY_DATE[asOfDate]}.json`;
      const fetchMock = vi.fn((url: string) => {
        const path = new URL(url).pathname;
        if (path === expectedDep) {
          return Response.json([
            { hoconum: '130258', holdingcompanyname: 'Frontier Communications Corporation' },
          ]);
        }
        if (path === expectedProv) {
          return Response.json([
            { hoconum: '130258', tech: 'all', d_1: '100', u_1: '90' },
            { hoconum: '130258', tech: '50', d_1: '60', u_1: '60' },
          ]);
        }
        throw new Error(`Unexpected path for ${asOfDate}: ${path}`);
      });
      vi.stubGlobal('fetch', fetchMock);

      const wire = await runToolContract(getProviderTool, {
        hoconum: '130258',
        as_of_date: asOfDate,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const paths = fetchMock.mock.calls.map(([url]) => new URL(url).pathname).sort();
      expect(paths).toEqual([expectedDep, expectedProv].sort());

      const parsed = getProviderTool.output.parse(wire.structuredContent);
      expect(parsed.dataVintage).toBe(
        asOfDate === '2021-06-30' ? 'June 2021 (latest Form 477 snapshot served here)' : asOfDate,
      );
      if (asOfDate < '2020-12-31') {
        expect(parsed.vintageNotice).toContain('Provider Table series');
        expect(parsed.vintageNotice).not.toContain('Area Table');
        expect(JSON.stringify(wire.content)).toContain('Provider Table series');
      } else {
        expect(parsed.vintageNotice).toBeUndefined();
        expect(JSON.stringify(wire.content)).not.toContain('discontinuity');
      }
    },
  );

  it.each(['2015-06-30', '2016-06-30', '2022-06-30', '2021-6-30'])(
    'rejects unsupported date %s on fcc_get_provider before a network read',
    async (as_of_date) => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const wire = await runToolContract(getProviderTool, {
        hoconum: '130258',
        as_of_date: as_of_date as never,
      });
      expect(wire.structuredContent).toMatchObject({
        error: {
          code: -32602,
          data: {
            reason: 'invalid_arguments',
            recovery: { hint: expect.stringContaining('as_of_date') },
          },
        },
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('serves historical-only carrier 250078, rejects absent 130403, and preserves rebrand 130982 in 2017-06-30 vs 2021-06-30', async () => {
    const fetchMock = vi.fn((url: string) => {
      const parsed = new URL(url);
      const where = parsed.searchParams.get('$where') ?? '';
      if (parsed.pathname === '/resource/9r8r-g7ut.json') {
        if (where.includes("'250078'")) {
          return Response.json([{ hoconum: '250078', holdingcompanyname: 'Trinity Cable LLC' }]);
        }
        if (where.includes("'130982'")) {
          return Response.json([
            { hoconum: '130982', holdingcompanyname: 'Allstream Business US, Inc.' },
          ]);
        }
        return Response.json([]);
      }
      if (parsed.pathname === '/resource/sh3h-3cea.json') {
        if (where.includes("'250078'")) {
          return Response.json([
            { hoconum: '250078', tech: 'all', d_1: '5000', d_4: '4000', u_1: '5000' },
            { hoconum: '250078', tech: '42', d_1: '5000', d_4: '4000', u_1: '5000' },
          ]);
        }
        if (where.includes("'130982'")) {
          return Response.json([
            { hoconum: '130982', tech: 'all', d_1: '12000', u_1: '12000' },
            { hoconum: '130982', tech: '50', d_1: '12000', u_1: '12000' },
          ]);
        }
        return Response.json([]);
      }
      if (parsed.pathname === '/resource/jdr4-3q4p.json' && where.includes("'130982'")) {
        return Response.json([{ hoconum: '130982', holdingcompanyname: 'Zayo Group, LLC' }]);
      }
      return Response.json([]);
    });
    vi.stubGlobal('fetch', fetchMock);

    // Historical-only carrier succeeds in 2017-06-30
    const historicalOnly = await runToolContract(getProviderTool, {
      hoconum: '250078',
      as_of_date: '2017-06-30',
    });
    expect(historicalOnly.structuredContent).toMatchObject({
      hoconum: '250078',
      holdingCompanyName: 'Trinity Cable LLC',
      dataVintage: '2017-06-30',
      techCodes: ['42'],
      vintageNotice: expect.stringContaining('Provider Table series'),
    });

    // Carrier absent in 2017-06-30 fails with provider_not_found
    const absent = await runToolContract(getProviderTool, {
      hoconum: '130403',
      as_of_date: '2017-06-30',
    });
    expect(absent.structuredContent).toMatchObject({
      error: {
        data: { reason: 'provider_not_found' },
        message: expect.stringContaining('2017-06-30'),
      },
    });

    // Rebrand: Allstream in 2017-06-30 vs Zayo (business-only) in 2021-06-30
    const zayo2017 = await runToolContract(getProviderTool, {
      hoconum: '130982',
      as_of_date: '2017-06-30',
    });
    expect(zayo2017.structuredContent).toMatchObject({
      holdingCompanyName: 'Allstream Business US, Inc.',
      techCodes: ['50'],
      dataVintage: '2017-06-30',
    });

    const zayo2021 = await runToolContract(getProviderTool, {
      hoconum: '130982',
      as_of_date: '2021-06-30',
    });
    expect(zayo2021.structuredContent).toMatchObject({
      holdingCompanyName: 'Zayo Group, LLC',
      techCodes: [],
      technologyPopulation: [],
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
      notice: expect.stringContaining('fcc_search_availability'),
    });
  });

  it('handles undocumented tech=44 (260049 in 2020-12-31) cleanly without vintageNotice', async () => {
    vi.stubGlobal('fetch', (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/resource/hicn-aujz.json') {
        return Response.json([{ hoconum: '260049', holdingcompanyname: 'SMR Communications' }]);
      }
      if (path === '/resource/2ra3-4jd4.json') {
        return Response.json([
          {
            hoconum: '260049',
            tech: 'all',
            d_1: '4',
            d_2: '4',
            d_3: '4',
            d_4: '0',
            u_1: '4',
            u_2: '4',
            u_3: '4',
            u_4: '0',
          },
          {
            hoconum: '260049',
            tech: '44',
            d_1: '4',
            d_2: '4',
            d_3: '4',
            d_4: '0',
            u_1: '4',
            u_2: '4',
            u_3: '4',
            u_4: '0',
          },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    const wire = await runToolContract(getProviderTool, {
      hoconum: '260049',
      as_of_date: '2020-12-31',
    });
    const parsed = getProviderTool.output.parse(wire.structuredContent);
    expect(parsed.dataVintage).toBe('2020-12-31');
    expect(parsed.vintageNotice).toBeUndefined();
    expect(parsed.techCodes).toEqual(['44']);
    expect(parsed.techLabels).toEqual(['Technology 44']);
    expect(parsed.technologyPopulation).toEqual([
      {
        techCode: '44',
        techLabel: 'Technology 44',
        speedTierPopulation: [
          { tier: '0.2 Mbps or any', population: 4 },
          { tier: '4 Mbps', population: 4 },
          { tier: '10 Mbps', population: 4 },
        ],
        uploadSpeedTierPopulation: [
          { tier: '0.2 Mbps or any', population: 4 },
          { tier: '1 Mbps', population: 4 },
          { tier: '3 Mbps', population: 4 },
        ],
      },
    ]);
    expect(JSON.stringify(wire.content)).toContain('Technology 44 (code: 44)');
  });
});

/** Map Socrata dataset path to filing date for fixture routing. */
const DATE_BY_AREA_PATH = new Map<string, AreaFilingDate>(
  (Object.entries(AREA_TABLE_BY_DATE) as Array<[AreaFilingDate, string]>).map(([date, id]) => [
    `/resource/${id}.json`,
    date,
  ]),
);

/** Captured live FCC Area Table rows across all 10 filings for Wetzel County, WV (54103, acfow, 25 Mbps). */
const LIVE_WETZEL_TEN_FILINGS: Record<AreaFilingDate, Array<Record<string, string>>> = {
  '2016-12-31': [
    {
      type: 'county',
      id: '54103',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '8103',
      has_1: '576',
      has_2: '0',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '54103',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '449',
      has_1: '6543',
      has_2: '0',
      has_3more: '0',
    },
  ],
  '2017-06-30': [
    {
      type: 'county',
      id: '54103',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '8096',
      has_1: '583',
      has_2: '0',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '54103',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '421',
      has_1: '6527',
      has_2: '44',
      has_3more: '0',
    },
  ],
  '2017-12-31': [
    {
      type: 'county',
      id: '54103',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '7998',
      has_1: '567',
      has_2: '0',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '54103',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '420',
      has_1: '6322',
      has_2: '130',
      has_3more: '0',
    },
  ],
  '2018-06-30': [
    {
      type: 'county',
      id: '54103',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '7998',
      has_1: '567',
      has_2: '0',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '54103',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '420',
      has_1: '6408',
      has_2: '44',
      has_3more: '0',
    },
  ],
  '2018-12-31': [
    {
      type: 'county',
      id: '54103',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '7206',
      has_1: '1266',
      has_2: '0',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '54103',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '31',
      has_1: '6723',
      has_2: '44',
      has_3more: '0',
    },
  ],
  '2019-06-30': [
    {
      type: 'county',
      id: '54103',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '7016',
      has_1: '1295',
      has_2: '161',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '54103',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '25',
      has_1: '3692',
      has_2: '3037',
      has_3more: '44',
    },
  ],
  '2019-12-31': [
    {
      type: 'county',
      id: '54103',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '7093',
      has_1: '1125',
      has_2: '153',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '54103',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '350',
      has_1: '3644',
      has_2: '2656',
      has_3more: '44',
    },
  ],
  '2020-06-30': [
    {
      type: 'county',
      id: '54103',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '5971',
      has_1: '2247',
      has_2: '153',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '54103',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '327',
      has_1: '3657',
      has_2: '2666',
      has_3more: '44',
    },
  ],
  '2020-12-31': [
    {
      type: 'county',
      id: '54103',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '6012',
      has_1: '1896',
      has_2: '365',
      has_3more: '13',
    },
    {
      type: 'county',
      id: '54103',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '16',
      has_1: '1529',
      has_2: '3567',
      has_3more: '1506',
    },
  ],
  '2021-06-30': [
    {
      type: 'county',
      id: '54103',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '5116',
      has_1: '2419',
      has_2: '674',
      has_3more: '77',
    },
    {
      type: 'county',
      id: '54103',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '45',
      has_1: '937',
      has_2: '3001',
      has_3more: '2635',
    },
  ],
};

/** Captured live FCC Area Table rows for Valdez-Cordova, AK (02261, present 2016–2019, absent 2020–2021). */
const LIVE_VALDEZ_TEN_FILINGS: Record<AreaFilingDate, Array<Record<string, string>>> = {
  '2016-12-31': [
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '2330',
      has_1: '4859',
      has_2: '536',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'T',
      has_0: '1372',
      has_1: '237',
      has_2: '0',
      has_3more: '0',
    },
  ],
  '2017-06-30': [
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'T',
      has_0: '533',
      has_1: '1076',
      has_2: '0',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '830',
      has_1: '3738',
      has_2: '3157',
      has_3more: '0',
    },
  ],
  '2017-12-31': [
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '826',
      has_1: '3750',
      has_2: '3105',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'T',
      has_0: '427',
      has_1: '1170',
      has_2: '0',
      has_3more: '0',
    },
  ],
  '2018-06-30': [
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '705',
      has_1: '3943',
      has_2: '3033',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'T',
      has_0: '427',
      has_1: '1170',
      has_2: '0',
      has_3more: '0',
    },
  ],
  '2018-12-31': [
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '1035',
      has_1: '3318',
      has_2: '3223',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'T',
      has_0: '327',
      has_1: '1261',
      has_2: '0',
      has_3more: '0',
    },
  ],
  '2019-06-30': [
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '1000',
      has_1: '3353',
      has_2: '3223',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'T',
      has_0: '388',
      has_1: '1200',
      has_2: '0',
      has_3more: '0',
    },
  ],
  '2019-12-31': [
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '978',
      has_1: '3351',
      has_2: '3182',
      has_3more: '0',
    },
    {
      type: 'county',
      id: '02261',
      urban_rural: 'R',
      tribal_non: 'T',
      has_0: '459',
      has_1: '1232',
      has_2: '0',
      has_3more: '0',
    },
  ],
  '2020-06-30': [],
  '2020-12-31': [],
  '2021-06-30': [],
};

/** Captured live FCC Area Table rows for PA CD 4201 (pre-2018 rural total=0, redistricting jump in Jun 2018). */
const LIVE_CD4201_TEN_FILINGS: Record<AreaFilingDate, Array<Record<string, string>>> = {
  '2016-12-31': [
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '0',
      has_1: '0',
      has_2: '0',
      has_3more: '0',
    },
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '6573',
      has_1: '45942',
      has_2: '561177',
      has_3more: '108776',
    },
  ],
  '2017-06-30': [
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '0',
      has_1: '0',
      has_2: '0',
      has_3more: '0',
    },
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '6043',
      has_1: '41588',
      has_2: '565907',
      has_3more: '108930',
    },
  ],
  '2017-12-31': [
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '0',
      has_1: '0',
      has_2: '0',
      has_3more: '0',
    },
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '7853',
      has_1: '35368',
      has_2: '576333',
      has_3more: '109066',
    },
  ],
  '2018-06-30': [
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '199',
      has_1: '2660',
      has_2: '46425',
      has_3more: '6660',
    },
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '8488',
      has_1: '23979',
      has_2: '621649',
      has_3more: '1254',
    },
  ],
  '2018-12-31': [
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '199',
      has_1: '15413',
      has_2: '37331',
      has_3more: '3027',
    },
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '8535',
      has_1: '23573',
      has_2: '621775',
      has_3more: '1616',
    },
  ],
  '2019-06-30': [
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '199',
      has_1: '15134',
      has_2: '37610',
      has_3more: '3027',
    },
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '8532',
      has_1: '23751',
      has_2: '620996',
      has_3more: '2220',
    },
  ],
  '2019-12-31': [
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '170',
      has_1: '15161',
      has_2: '37507',
      has_3more: '3143',
    },
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '8503',
      has_1: '23598',
      has_2: '621455',
      has_3more: '2220',
    },
  ],
  '2020-06-30': [
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '218',
      has_1: '13644',
      has_2: '38248',
      has_3more: '3871',
    },
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '8455',
      has_1: '23071',
      has_2: '620901',
      has_3more: '3349',
    },
  ],
  '2020-12-31': [
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '173',
      has_1: '3855',
      has_2: '29052',
      has_3more: '22908',
    },
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '6443',
      has_1: '12881',
      has_2: '476417',
      has_3more: '160040',
    },
  ],
  '2021-06-30': [
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: '202',
      has_1: '4315',
      has_2: '16850',
      has_3more: '34621',
    },
    {
      type: 'cd',
      id: '4201',
      urban_rural: 'U',
      tribal_non: 'N',
      has_0: '7401',
      has_1: '13397',
      has_2: '208388',
      has_3more: '426595',
    },
  ],
};

describe('fcc_get_coverage_summary include_history live-fixture integration (#82)', () => {
  beforeEach(() => {
    initOpenDataService({} as AppConfig, {} as StorageService, {
      mirrorEnabled: false,
      mirrorPath: 'unused',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('exports AREA_FILING_DATES_OLDEST_FIRST in chronological order', () => {
    expect(AREA_FILING_DATES_OLDEST_FIRST).toHaveLength(10);
    expect(AREA_FILING_DATES_OLDEST_FIRST[0]).toBe('2016-12-31');
    expect(AREA_FILING_DATES_OLDEST_FIRST.at(-1)).toBe('2021-06-30');
  });

  it('returns Wetzel County (54103) 10-filing oldest-first trend in exactly 10 area + 1 name requests with Dec 2020 boundary marked', async () => {
    const fetchMock = vi.fn((url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/resource/v5vt-e7vw.json') {
        return Response.json([{ name: 'Wetzel County, WV' }]);
      }
      const date = DATE_BY_AREA_PATH.get(parsed.pathname);
      if (!date) throw new Error(`Unexpected path: ${parsed.pathname}`);
      expect(parsed.searchParams.get('$where')).not.toContain('urban_rural');
      expect(parsed.searchParams.get('$where')).not.toContain('tribal_non');
      return Response.json(LIVE_WETZEL_TEN_FILINGS[date]);
    });
    vi.stubGlobal('fetch', fetchMock);

    const wire = await runToolContract(getCoverageSummaryTool, {
      geography_type: 'county',
      geography_id: '54103',
      include_history: true,
    });
    expect(wire.isError).toBeFalsy();
    expect(fetchMock).toHaveBeenCalledTimes(11);

    const parsed = getCoverageSummaryTool.output.parse(wire.structuredContent);
    expect(parsed.vintageNotice).toContain('December 2020');
    expect(parsed.historyMissingDates).toBeUndefined();
    expect(parsed.historyUnavailableDates).toBeUndefined();
    expect(parsed.history?.map((r) => r.asOfDate)).toEqual(AREA_FILING_DATES_OLDEST_FIRST);
    expect(parsed.history?.map((r) => r.noCoverage)).toEqual([
      8552, 8517, 8418, 8418, 7237, 7041, 7443, 6298, 6028, 5161,
    ]);
    expect(parsed.history?.[0]).toMatchObject({
      asOfDate: '2016-12-31',
      total: 15671,
      unservedPct: 54.6,
      coveragePct: 45.4,
    });
    expect(parsed.history?.at(-1)).toMatchObject({
      asOfDate: '2021-06-30',
      total: 14904,
      unservedPct: 34.6,
      coveragePct: 65.4,
    });

    const rendered = JSON.stringify(wire.content);
    expect(rendered).toContain('### Filing History (Oldest First)');
    expect(rendered).toContain('Dec 2020 series discontinuity');
    expect(rendered).toContain('8,552');
    expect(rendered).toContain('5,161');
  });

  it('returns Valdez-Cordova (02261) at 2019-12-31 with 7 rows and 3 historyMissingDates', async () => {
    const fetchMock = vi.fn((url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/resource/v5vt-e7vw.json') {
        return Response.json([{ name: 'Valdez-Cordova Census Area, AK' }]);
      }
      const date = DATE_BY_AREA_PATH.get(parsed.pathname);
      if (!date) throw new Error(`Unexpected path: ${parsed.pathname}`);
      return Response.json(LIVE_VALDEZ_TEN_FILINGS[date]);
    });
    vi.stubGlobal('fetch', fetchMock);

    const wire = await runToolContract(getCoverageSummaryTool, {
      geography_type: 'county',
      geography_id: '02261',
      as_of_date: '2019-12-31',
      include_history: true,
    });
    expect(wire.isError).toBeFalsy();
    expect(fetchMock).toHaveBeenCalledTimes(11);

    const parsed = getCoverageSummaryTool.output.parse(wire.structuredContent);
    expect(parsed.history).toHaveLength(7);
    expect(parsed.history?.map((r) => r.asOfDate)).toEqual([
      '2016-12-31',
      '2017-06-30',
      '2017-12-31',
      '2018-06-30',
      '2018-12-31',
      '2019-06-30',
      '2019-12-31',
    ]);
    expect(parsed.historyMissingDates).toEqual(['2020-06-30', '2020-12-31', '2021-06-30']);
    expect(parsed.historyUnavailableDates).toBeUndefined();
    expect(JSON.stringify(wire.content)).toContain(
      '**Filings Without Area Rows:** 2020-06-30, 2020-12-31, 2021-06-30',
    );
  });

  it('omits unservedPct and coveragePct on empty demographic segments (54103 tribal, 11001 rural) and zero-pop areas (60030) with zero confirmation requests', async () => {
    const fetchMock = vi.fn((url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/resource/v5vt-e7vw.json') {
        return Response.json([{ name: 'Test Geography' }]);
      }
      const where = parsed.searchParams.get('$where') ?? '';
      expect(where).not.toContain('urban_rural');
      expect(where).not.toContain('tribal_non');
      const date = DATE_BY_AREA_PATH.get(parsed.pathname);
      if (!date) throw new Error(`Unexpected path: ${parsed.pathname}`);
      if (where.includes("id='54103'")) return Response.json(LIVE_WETZEL_TEN_FILINGS[date]);
      if (where.includes("id='11001'")) {
        return Response.json([
          {
            type: 'county',
            id: '11001',
            urban_rural: 'U',
            tribal_non: 'N',
            has_0: '9356',
            has_1: '17560',
            has_2: '28638',
            has_3more: '657233',
          },
        ]);
      }
      return Response.json([
        {
          type: 'county',
          id: '60030',
          urban_rural: 'R',
          tribal_non: 'N',
          has_0: '0',
          has_1: '0',
          has_2: '0',
          has_3more: '0',
        },
      ]);
    });
    vi.stubGlobal('fetch', fetchMock);

    // 54103 tribal_filter: 'T' -> 10 area + 1 name = 11 requests (0 confirmations!)
    const wetzelTribal = await runToolContract(getCoverageSummaryTool, {
      geography_type: 'county',
      geography_id: '54103',
      tribal_filter: 'T',
      include_history: true,
    });
    expect(wetzelTribal.isError).toBeFalsy();
    expect(fetchMock).toHaveBeenCalledTimes(11);
    expect(wetzelTribal.structuredContent).toMatchObject({
      population: { total: 0, noCoverage: 0 },
      coveragePct: 0,
      unservedPct: 0,
      competitivePct: 0,
      breakdown: [],
      notice: expect.stringContaining('No population rows'),
    });
    const wetzelParsed = getCoverageSummaryTool.output.parse(wetzelTribal.structuredContent);
    expect(wetzelParsed.history).toHaveLength(10);
    for (const row of wetzelParsed.history ?? []) {
      expect(row.total).toBe(0);
      expect('unservedPct' in row).toBe(false);
      expect('coveragePct' in row).toBe(false);
    }

    // 11001 urban_rural_filter: 'R'
    fetchMock.mockClear();
    const dcRural = await runToolContract(getCoverageSummaryTool, {
      geography_type: 'county',
      geography_id: '11001',
      urban_rural_filter: 'R',
      include_history: true,
    });
    expect(dcRural.isError).toBeFalsy();
    expect(fetchMock).toHaveBeenCalledTimes(11);
    for (const row of getCoverageSummaryTool.output.parse(dcRural.structuredContent).history ??
      []) {
      expect(row.total).toBe(0);
      expect('unservedPct' in row).toBe(false);
      expect('coveragePct' in row).toBe(false);
    }

    // 60030 Rose Island (zero-pop area)
    fetchMock.mockClear();
    const rose = await runToolContract(getCoverageSummaryTool, {
      geography_type: 'county',
      geography_id: '60030',
      include_history: true,
    });
    expect(rose.isError).toBeFalsy();
    expect(fetchMock).toHaveBeenCalledTimes(11);
    for (const row of getCoverageSummaryTool.output.parse(rose.structuredContent).history ?? []) {
      expect(row.total).toBe(0);
      expect('unservedPct' in row).toBe(false);
      expect('coveragePct' in row).toBe(false);
    }
    expect(JSON.stringify(rose.content)).toContain('| — | — |');
  });

  it('handles PA CD 4201 rural pre-2018 zero-pop transition and emits the boundary notice on both surfaces', async () => {
    vi.stubGlobal('fetch', (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/resource/v5vt-e7vw.json') {
        return Response.json([{ name: 'Congressional District 1, PA' }]);
      }
      const date = DATE_BY_AREA_PATH.get(parsed.pathname);
      if (!date) throw new Error(`Unexpected path: ${parsed.pathname}`);
      return Response.json(LIVE_CD4201_TEN_FILINGS[date]);
    });

    const wire = await runToolContract(getCoverageSummaryTool, {
      geography_type: 'cd',
      geography_id: '4201',
      urban_rural_filter: 'R',
      include_history: true,
    });
    expect(wire.isError).toBeFalsy();
    const parsed = getCoverageSummaryTool.output.parse(wire.structuredContent);
    expect(parsed.history).toHaveLength(10);
    // 2016-12-31, 2017-06-30, 2017-12-31 have total === 0 -> percentages omitted
    for (const row of (parsed.history ?? []).slice(0, 3)) {
      expect(row.total).toBe(0);
      expect('unservedPct' in row).toBe(false);
      expect('coveragePct' in row).toBe(false);
    }
    // 2018-06-30 onward have rural population after PA redistricting -> percentages present
    expect(parsed.history?.[3]).toMatchObject({
      asOfDate: '2018-06-30',
      total: 55944,
      noCoverage: 199,
      unservedPct: 0.4,
      coveragePct: 99.6,
    });
    expect(wire.structuredContent).toMatchObject({
      notice: expect.stringContaining('boundaries under the same ID can change'),
    });
    expect(JSON.stringify(wire.content)).toContain('boundaries under the same ID can change');
  });

  it('reuses the June 2021 local mirror for the 2021-06-30 history entry even when as_of_date is earlier', async () => {
    initOpenDataService({} as AppConfig, {} as StorageService, {
      mirrorEnabled: true,
      mirrorPath: 'unused',
    });
    const mirrorSpy = vi
      .spyOn(Form477Mirror.prototype, 'areaSegments')
      .mockResolvedValue(LIVE_WETZEL_TEN_FILINGS['2021-06-30']);

    const fetchMock = vi.fn((url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/resource/v5vt-e7vw.json') {
        return Response.json([{ name: 'Wetzel County, WV' }]);
      }
      if (parsed.pathname === '/resource/xvwq-qtaj.json') {
        throw new Error('June 2021 should have been served by the mirror, not HTTP');
      }
      const date = DATE_BY_AREA_PATH.get(parsed.pathname);
      if (!date) throw new Error(`Unexpected path: ${parsed.pathname}`);
      return Response.json(LIVE_WETZEL_TEN_FILINGS[date]);
    });
    vi.stubGlobal('fetch', fetchMock);

    const wire = await runToolContract(getCoverageSummaryTool, {
      geography_type: 'county',
      geography_id: '54103',
      as_of_date: '2019-12-31',
      include_history: true,
    });
    expect(wire.isError).toBeFalsy();
    expect(mirrorSpy).toHaveBeenCalledTimes(1);
    // 9 earlier live area reads + 1 live name read = 10 HTTP calls (June 2021 served from mirror)
    expect(fetchMock).toHaveBeenCalledTimes(10);
    const parsed = getCoverageSummaryTool.output.parse(wire.structuredContent);
    expect(parsed.history).toHaveLength(10);
    expect(parsed.history?.at(-1)).toMatchObject({
      asOfDate: '2021-06-30',
      noCoverage: 5161,
      total: 14904,
    });
  });
});
