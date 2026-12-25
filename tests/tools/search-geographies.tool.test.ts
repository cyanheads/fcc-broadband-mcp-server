/**
 * @fileoverview Geography discovery contracts through real service and production output parsing.
 * @module tests/tools/search-geographies.tool.test
 */
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCoverageSummaryTool } from '@/mcp-server/tools/definitions/get-coverage-summary.tool.js';
import { searchGeographiesTool } from '@/mcp-server/tools/definitions/search-geographies.tool.js';
import { initOpenDataService } from '@/services/open-data/open-data-service.js';

const rows = [
  { type: 'place', geoid: '5613222', name: 'Casper Mountain, WY' },
  { type: 'cbsa', geoid: '16220', name: 'Casper, WY' },
  { type: 'place', geoid: '5613150', name: 'Casper, WY' },
];

describe('fcc_search_geographies', () => {
  beforeEach(() => {
    initOpenDataService({} as AppConfig, {} as StorageService, {
      mirrorEnabled: false,
      mirrorPath: 'unused',
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('returns named matches and continuation on both surfaces, with no BDC credentials', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(rows)));
    const result = await runToolContract(searchGeographiesTool, { name: 'Casper', limit: 2 });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      geographies: [
        { geography_type: 'place', geography_id: '5613222', name: 'Casper Mountain, WY' },
        { geography_type: 'cbsa', geography_id: '16220', name: 'Casper, WY' },
      ],
      count: 2,
      offset: 0,
      nextOffset: 2,
      dataVintage: '2021',
      notice: expect.stringContaining('more matches remain'),
    });
    const rendered = JSON.stringify(result.content);
    for (const term of [
      '5613222',
      '16220',
      'Casper, WY',
      'place',
      'cbsa',
      '2021',
      'Next Offset',
      'more matches remain',
    ])
      expect(rendered).toContain(term);
  });

  it.each([0, 100])(
    'discloses empty offset %s on both surfaces without claiming a total',
    async (offset) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([])));
      const result = await runToolContract(searchGeographiesTool, { name: 'No match', offset });
      expect(result.structuredContent).toMatchObject({
        geographies: [],
        count: 0,
        offset,
        notice: expect.stringContaining(offset ? 'past the end' : 'No geographies matched'),
      });
      expect(result.structuredContent).not.toHaveProperty('nextOffset');
      expect(result.structuredContent).not.toHaveProperty('totalCount');
      expect(JSON.stringify(result.content)).toContain(
        offset ? 'past the end' : 'No geographies matched',
      );
    },
  );

  it('does not announce truncation when exactly limit matches are the final page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(rows.slice(0, 2))));
    const result = await runToolContract(searchGeographiesTool, { name: 'Casper', limit: 2 });
    expect(result.structuredContent).not.toHaveProperty('nextOffset');
    expect(result.structuredContent).not.toHaveProperty('notice');
  });

  it('applies the cap upstream and reports a fully returned small result without continuation', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(rows));
    vi.stubGlobal('fetch', fetchMock);
    const result = await runToolContract(searchGeographiesTool, { name: 'Casper', limit: 13_000 });
    expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get('$limit')).toBe('12501');
    const notice = 'Requested limit 13000 exceeds the page cap of 12500; applied limit 12500.';
    expect(result.structuredContent).toMatchObject({ count: 3, notice });
    expect(result.structuredContent).not.toHaveProperty('nextOffset');
    expect(JSON.stringify(result.content)).toContain(notice);
  });

  it('uses defaults and treats a blank optional type as omitted', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json([]));
    vi.stubGlobal('fetch', fetchMock);
    await runToolContract(searchGeographiesTool, { name: ' Casper ', geography_type: '' });
    const params = new URL(fetchMock.mock.calls[0]![0]).searchParams;
    expect(params.get('$limit')).toBe('21');
    expect(params.get('$offset')).toBe('0');
    expect(params.get('$where')).toContain("contains(unaccent(upper(name)),'CASPER')");
    expect(params.get('$where')).toContain(
      "type in ('state','county','cd','place','cbsa','tribal')",
    );
  });

  it('folds accented, curly-quote, dash, and multi-space queries while returning filed spellings on both surfaces', async () => {
    const liveFixture = [
      { type: 'county', geoid: '35013', name: 'Doña Ana County, NM' },
      { type: 'place', geoid: '3521110', name: 'Doña Ana, NM' },
    ];
    const fetchMock = vi.fn().mockResolvedValue(Response.json(liveFixture));
    vi.stubGlobal('fetch', fetchMock);
    const result = await runToolContract(searchGeographiesTool, { name: 'Dona   Ana' });
    expect(result.isError).toBeFalsy();
    expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get('$where')).toContain(
      "contains(unaccent(upper(name)),'DONA ANA')",
    );
    expect(result.structuredContent).toMatchObject({
      geographies: [
        { geography_type: 'county', geography_id: '35013', name: 'Doña Ana County, NM' },
        { geography_type: 'place', geography_id: '3521110', name: 'Doña Ana, NM' },
      ],
    });
    expect(JSON.stringify(result.content)).toContain('Doña Ana County, NM');
  });

  it.each([
    {},
    { name: '' },
    { name: '  ' },
    { name: true },
    { name: 'a', limit: 0 },
    { name: 'a', offset: -1 },
    { name: 'a', offset: 0.5 },
    { name: 'a', geography_type: 'nation' },
    { name: 'a', as_of_date: '2015-12-31' },
    { name: 'a', as_of_date: '2022-06-30' },
    { name: 'a', as_of_date: '2021-6-30' },
  ])('rejects invalid input %j before network access', async (input) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runToolContract(searchGeographiesTool, input as never);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.InvalidParams,
        data: { reason: 'invalid_arguments', recovery: { hint: expect.any(String) } },
      },
    });
    expect(JSON.stringify(result.content)).toContain('invalid_arguments');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exposes upstream rejection without the token-bearing request URL', async () => {
    initOpenDataService({} as AppConfig, {} as StorageService, {
      mirrorEnabled: false,
      mirrorPath: 'unused',
      opendataAppToken: 'private-test-token',
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not allowed', { status: 403 })));
    const result = await runToolContract(searchGeographiesTool, { name: 'Casper' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { code: JsonRpcErrorCode.Forbidden } });
    expect(JSON.stringify(result.content)).toContain('FCC Open Data');
    expect(JSON.stringify(result)).not.toContain('private-test-token');
  });

  it.each([
    ['state', '11', 'District of Columbia'],
    ['county', '11001', 'District of Columbia, DC'],
    ['cd', '1100', 'Congressional District (at Large), DC'],
    ['place', '5613150', 'Casper, WY'],
    ['cbsa', '16220', 'Casper, WY'],
    ['tribal', '2430R', 'Navajo Nation Reservation'],
  ] as const)('discovers %s names on both surfaces', async (type, id, name) => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json([{ type, geoid: id, name }]));
    vi.stubGlobal('fetch', fetchMock);
    const result = await runToolContract(searchGeographiesTool, {
      name,
      geography_type: type,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      geographies: [{ geography_type: type, geography_id: id, name }],
      count: 1,
    });
    for (const value of [type, id, name]) expect(JSON.stringify(result.content)).toContain(value);
    expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get('$where')).toContain(
      `type='${type}'`,
    );
  });

  it('walks mixed-type pages through final and past-end results on both surfaces', async () => {
    const matches = [
      { type: 'cbsa', geoid: '11111', name: 'Shared' },
      { type: 'cd', geoid: '1100', name: 'Shared' },
      { type: 'county', geoid: '11001', name: 'Shared' },
      { type: 'place', geoid: '5613150', name: 'Shared' },
      { type: 'state', geoid: '11', name: 'Shared' },
      { type: 'tribal', geoid: '2430T', name: 'Shared' },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const params = new URL(url).searchParams;
        const offset = Number(params.get('$offset'));
        return Promise.resolve(
          Response.json(matches.slice(offset, offset + Number(params.get('$limit')))),
        );
      }),
    );
    for (const offset of [0, 2, 4, 6]) {
      const result = await runToolContract(searchGeographiesTool, {
        name: 'Shared',
        limit: 2,
        offset,
      });
      expect(result.isError).toBeFalsy();
      const expected = matches.slice(offset, offset + 2).map(({ type, geoid, name }) => ({
        geography_type: type,
        geography_id: geoid,
        name,
      }));
      expect(result.structuredContent).toMatchObject({
        geographies: expected,
        count: expected.length,
        offset,
      });
      if (offset < 4) expect(result.structuredContent).toHaveProperty('nextOffset', offset + 2);
      else expect(result.structuredContent).not.toHaveProperty('nextOffset');
      for (const match of expected) {
        expect(JSON.stringify(result.content)).toContain(match.geography_id);
        expect(JSON.stringify(result.content)).toContain(`geography_type=${match.geography_type}`);
      }
    }
  });

  it('chains both opaque Navajo IDs into coverage unchanged', async () => {
    const tribal = [
      { type: 'tribal', geoid: '2430T', name: 'Navajo Nation Off-Reservation Trust Land' },
      { type: 'tribal', geoid: '2430R', name: 'Navajo Nation Reservation' },
    ];
    const fetchMock = vi.fn((url: string) => {
      if (new URL(url).pathname.includes('v5vt-e7vw'))
        return Promise.resolve(Response.json(tribal));
      return Promise.resolve(
        Response.json([{ has_0: '1', has_1: '2', has_2: '3', has_3more: '4' }]),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await runToolContract(searchGeographiesTool, {
      name: 'Navajo',
      geography_type: 'tribal',
    });
    expect(result.isError).toBeFalsy();
    const matches = searchGeographiesTool.output.parse(result.structuredContent).geographies;
    expect(matches.map((match) => match.geography_id)).toEqual(['2430T', '2430R']);
    for (const match of matches) {
      expect(JSON.stringify(result.content)).toContain(match.geography_id);
      const coverage = await runToolContract(getCoverageSummaryTool, {
        geography_type: match.geography_type,
        geography_id: match.geography_id,
      });
      expect(coverage.isError).toBeFalsy();
      expect(coverage.structuredContent).toMatchObject({
        geography: { type: 'tribal', id: match.geography_id },
      });
      expect(JSON.stringify(coverage.content)).toContain(match.geography_id);
    }
    const areaWheres = fetchMock.mock.calls
      .map(([url]) => new URL(url))
      .filter((url) => url.pathname.includes('xvwq-qtaj'))
      .map((url) => url.searchParams.get('$where'));
    expect(areaWheres).toEqual(
      expect.arrayContaining([
        expect.stringContaining("id='2430T'"),
        expect.stringContaining("id='2430R'"),
      ]),
    );
  });

  it('chains the distinct Casper place and CBSA to coverage without changing GEOIDs', async () => {
    const fetchMock = vi.fn((url: string) => {
      if (new URL(url).pathname.includes('v5vt-e7vw'))
        return Promise.resolve(Response.json(rows.slice(1)));
      return Promise.resolve(
        Response.json([
          {
            has_0: '0',
            has_1: '1',
            has_2: '4223',
            has_3more: '14635',
            urban_rural: 'R',
            tribal_non: 'N',
          },
          {
            has_0: '0',
            has_1: '0',
            has_2: '0',
            has_3more: '61956',
            urban_rural: 'U',
            tribal_non: 'N',
          },
        ]),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const search = await runToolContract(searchGeographiesTool, { name: 'Casper, WY' });
    const matches = searchGeographiesTool.output.parse(search.structuredContent).geographies;
    expect(matches).toEqual([
      { geography_type: 'cbsa', geography_id: '16220', name: 'Casper, WY' },
      { geography_type: 'place', geography_id: '5613150', name: 'Casper, WY' },
    ]);
    for (const geo of matches) {
      const result = await runToolContract(getCoverageSummaryTool, {
        geography_type: geo.geography_type,
        geography_id: geo.geography_id,
      });
      expect(result.structuredContent).toMatchObject({
        geography: { type: geo.geography_type, id: geo.geography_id },
        population: { total: 80815 },
      });
      expect(JSON.stringify(result.content)).toContain(geo.geography_id);
    }
    const areaWheres = fetchMock.mock.calls
      .map(([url]) => new URL(url))
      .filter((url) => url.pathname.includes('xvwq-qtaj'))
      .map((url) => url.searchParams.get('$where'));
    expect(areaWheres).toEqual(
      expect.arrayContaining([
        expect.stringContaining("id='16220'"),
        expect.stringContaining("id='5613150'"),
      ]),
    );
  });

  describe('as_of_date filing-year vintage (#78)', () => {
    it('resolves Valdez-Cordova in 2016-12-31, returns empty for Chugach in 2016-12-31, and resolves Chugach in default/blank/2020', async () => {
      const fetchMock = vi.fn((url: string) => {
        const params = new URL(url).searchParams;
        const where = params.get('$where') ?? '';
        if (where.includes("year='2016'") && where.includes("'VALDEZ-CORDOVA'")) {
          return Promise.resolve(
            Response.json([
              { type: 'county', geoid: '02261', name: 'Valdez-Cordova Census Area, AK' },
            ]),
          );
        }
        if (
          (where.includes("year='2021'") || where.includes("year='2020'")) &&
          where.includes("'CHUGACH'")
        ) {
          // Existing $group: 'type,geoid,name' collapses doubled 2020 rows upstream.
          expect(params.get('$group')).toBe('type,geoid,name');
          return Promise.resolve(
            Response.json([{ type: 'county', geoid: '02063', name: 'Chugach Census Area, AK' }]),
          );
        }
        return Promise.resolve(Response.json([]));
      });
      vi.stubGlobal('fetch', fetchMock);

      const valdez2016 = await runToolContract(searchGeographiesTool, {
        name: 'Valdez-Cordova',
        as_of_date: '2016-12-31',
      });
      expect(valdez2016.isError).toBeFalsy();
      expect(valdez2016.structuredContent).toMatchObject({
        geographies: [
          {
            geography_type: 'county',
            geography_id: '02261',
            name: 'Valdez-Cordova Census Area, AK',
          },
        ],
        count: 1,
        dataVintage: '2016',
      });
      expect(JSON.stringify(valdez2016.content)).toContain('02261');
      expect(JSON.stringify(valdez2016.content)).toContain('**Data Vintage:** 2016');

      const chugach2016 = await runToolContract(searchGeographiesTool, {
        name: 'Chugach',
        as_of_date: '2016-12-31',
      });
      expect(chugach2016.isError).toBeFalsy();
      expect(chugach2016.structuredContent).toMatchObject({
        geographies: [],
        count: 0,
        dataVintage: '2016',
        notice: expect.stringContaining('as_of_date'),
      });

      const chugachDefault = await runToolContract(searchGeographiesTool, { name: 'Chugach' });
      const chugachBlank = await runToolContract(searchGeographiesTool, {
        name: 'Chugach',
        as_of_date: '' as never,
      });
      expect(chugachDefault.structuredContent).toMatchObject({
        geographies: [{ geography_type: 'county', geography_id: '02063' }],
        dataVintage: '2021',
      });
      expect(chugachBlank.structuredContent).toEqual(chugachDefault.structuredContent);

      const chugach2020 = await runToolContract(searchGeographiesTool, {
        name: 'Chugach',
        as_of_date: '2020-06-30',
      });
      expect(chugach2020.isError).toBeFalsy();
      expect(chugach2020.structuredContent).toMatchObject({
        geographies: [{ geography_type: 'county', geography_id: '02063' }],
        count: 1,
        dataVintage: '2020',
      });
      expect(JSON.stringify(chugach2020.content)).toContain('**Data Vintage:** 2020');
      expect(fetchMock).toHaveBeenCalledTimes(5);
    });
  });
});
