/**
 * @fileoverview Geo API backend faults through the real service and tool envelope.
 * @module tests/tools/geocode-backend-contract.test
 */
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { validateDefinitions } from '@cyanheads/mcp-ts-core/linter';
import { createInMemoryStorage } from '@cyanheads/mcp-ts-core/testing';
import { sanitization } from '@cyanheads/mcp-ts-core/utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { geocodeBlockTool } from '@/mcp-server/tools/definitions/geocode-block.tool.js';
import { initGeoApiService } from '@/services/geo-api/geo-api-service.js';
import { runToolContract } from './run-tool-contract.js';

beforeEach(() => initGeoApiService({} as AppConfig, createInMemoryStorage()));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const address = '200 Main St, New Martinsville, WV 26155';
const point = { latitude: 39.64, longitude: -80.86 };
const match = { matchedAddress: '200 MAIN ST, WV', coordinates: { y: 39.64, x: -80.86 } };

it('rejects incomplete coordinates before I/O', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const result = await runToolContract(geocodeBlockTool, { latitude: 39.64 });
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  {},
  { address: '  ' },
  { longitude: 0 },
  { address, latitude: 0 },
  { address, ...point },
  { address: `${'😄'.repeat(50)}a` },
])('rejects invalid location %j before I/O', async (input) => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const result = await runToolContract(geocodeBlockTool, input);
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  expect(JSON.stringify(result.content)).toMatch(/address.*latitude.*longitude|100/);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('resolves a trimmed address to a point and preserves separate vintages on both surfaces', async () => {
  const fetchMock = vi.fn(async (url: string) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === 'geocoding.geo.census.gov') {
      expect(pathname).toBe('/geocoder/locations/onelineaddress');
      expect(Object.fromEntries(searchParams)).toEqual({
        address,
        benchmark: 'Public_AR_Current',
        format: 'json',
      });
      return Response.json({ result: { addressMatches: [match] } });
    }
    expect(Object.fromEntries(searchParams)).toMatchObject({
      latitude: '39.64',
      longitude: '-80.86',
      showall: 'true',
    });
    return Response.json({
      Block:
        searchParams.get('censusYear') === '2010'
          ? { FIPS: '541030307002015', intersection: [{ FIPF: '541030307002016' }] }
          : {
              FIPS: '541030307002017',
              intersection: [{ FIPF: '541030307002018' }, { FIPF: '541030307002017' }],
            },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  const result = await runToolContract(geocodeBlockTool, { address: ` ${address} ` });
  expect(result.structuredContent).toMatchObject({
    ...point,
    matchedAddress: match.matchedAddress,
    blockFips: '541030307002015',
    blockFips2020: '541030307002017',
    boundaryBlocks: ['541030307002015', '541030307002016'],
    boundaryBlocks2020: ['541030307002017', '541030307002018'],
    notice: expect.stringMatching(
      /estimate.*2010.*fcc_search_availability.*2020.*fcc_get_current_availability/s,
    ),
  });
  const text = JSON.stringify(result.content);
  for (const value of [
    '39.64',
    '-80.86',
    '200 MAIN ST, WV',
    '541030307002015',
    '541030307002016',
    '541030307002017',
    '541030307002018',
    'estimate',
    'fcc_get_current_availability',
  ])
    expect(text).toContain(value);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('keeps every ambiguous candidate on both surfaces and out of failure logs', async () => {
  const fetchMock = vi.fn(async () =>
    Response.json({
      result: {
        addressMatches: [match, { matchedAddress: 'OTHER MAIN ST', coordinates: { y: 1, x: 2 } }],
      },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
  const result = await runToolContract(geocodeBlockTool, { address });
  expect(result.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'ambiguous_address',
        candidates: [
          { matchedAddress: '200 MAIN ST, WV', ...point },
          { matchedAddress: 'OTHER MAIN ST', latitude: 1, longitude: 2 },
        ],
      },
    },
  });
  const text = JSON.stringify(result.content);
  for (const value of [
    '200 MAIN ST, WV',
    'OTHER MAIN ST',
    '39.64',
    '-80.86',
    'latitude',
    'longitude',
    'ambiguous_address',
  ])
    expect(text).toContain(value);
  const logged = sanitization.serializeForLogging({ address, result }, 16384).text;
  expect(logged).not.toMatch(/main st/i);
  expect(logged).toContain('ambiguous_address');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('accepts 100 UTF-16 units, reports no match with recovery, and skips the FCC', async () => {
  const fetchMock = vi.fn(async () => Response.json({ result: { addressMatches: [] } }));
  vi.stubGlobal('fetch', fetchMock);
  const result = await runToolContract(geocodeBlockTool, { address: '😄'.repeat(50) });
  expect(result.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'address_not_found',
        recovery: { hint: expect.stringMatching(/street.*city.*state.*ZIP.*PO box/i) },
      },
    },
  });
  expect(JSON.stringify(result.content)).toMatch(/street.*city.*state.*ZIP.*PO box/i);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each(['timeout', 'network', 'non-JSON', '5xx', 'bad coordinates', 'missing matches'])(
  'protects Census errors and preserves recovery on %s',
  async (mode) => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (mode === 'timeout')
        return new Promise<Response>((_, reject) =>
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
        );
      if (mode === 'network') throw new TypeError(url);
      if (mode === 'non-JSON') return new Response(address);
      if (mode === '5xx') return new Response(url, { status: 503 });
      if (mode === 'missing matches') return Response.json({ result: {} });
      return Response.json({
        result: { addressMatches: [match, { ...match, coordinates: { x: 181, y: 0 } }] },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const pending = runToolContract(geocodeBlockTool, { address });
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'census_geocoder_unavailable',
          retryable: true,
          recovery: { hint: expect.stringContaining('latitude') },
        },
      },
    });
    expect(JSON.stringify(result.content)).toContain(
      'reason census_geocoder_unavailable · retryable',
    );
    expect(JSON.stringify(result)).not.toMatch(/geocoding\.geo|Main St|New\+Martinsville/);
    expect(
      fetchMock.mock.calls.every(([url]) => new URL(url).hostname === 'geocoding.geo.census.gov'),
    ).toBe(true);
  },
);

it.each(['census', '2020'])('propagates cancellation during %s', async (mode) => {
  const caller = new AbortController();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (mode === 'census' || url.includes('2020')) {
        caller.abort(new DOMException('Caller cancelled', 'AbortError'));
        throw caller.signal.reason;
      }
      return Response.json({ Block: { FIPS: '530330081002024' } });
    }),
  );
  const result = await runToolContract(geocodeBlockTool, mode === 'census' ? { address } : point, {
    context: { signal: caller.signal },
  });
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
});

it.each(['network', 'timeout', 'empty'])(
  'keeps the 2010 block and reports an unavailable 2020 block on %s',
  async (mode) => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes('censusYear=2010'))
        return Response.json({ Block: { FIPS: '530330081002024' } });
      if (mode === 'network') throw new TypeError('Connection refused');
      if (mode === 'timeout')
        return new Promise<Response>((_, reject) =>
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
        );
      return Response.json({ Block: {} });
    });
    vi.stubGlobal('fetch', fetchMock);
    const pending = runToolContract(geocodeBlockTool, { address: '   ', ...point });
    await vi.advanceTimersByTimeAsync(35_001);
    const result = await pending;
    expect(result.structuredContent).toMatchObject({
      blockFips: '530330081002024',
      notice: expect.stringContaining('no usable 2020 block'),
    });
    expect(result.structuredContent).not.toHaveProperty('blockFips2020');
    expect(JSON.stringify(result.content)).toContain('no usable 2020 block');
    expect(fetchMock.mock.calls.every(([url]) => new URL(url).hostname === 'geo.fcc.gov')).toBe(
      true,
    );
  },
);

it('renders the backend failure reason and retry-later recovery on both surfaces', async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn().mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          status: 'error',
          statusCode: '400',
          statusMessage: { severity: 'FATAL', code: '28000', routine: 'ClientAuthentication' },
        }),
        { status: 400 },
      ),
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  const pending = runToolContract(geocodeBlockTool, { latitude: 47.6062, longitude: -122.3321 });
  await vi.runAllTimersAsync();
  const result = await pending;
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: {
        reason: 'geo_backend_unavailable',
        retryable: true,
        recovery: { hint: expect.stringContaining('Retry these coordinates later') },
      },
    },
  });
  const text = result.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
  expect(text).toContain('reason geo_backend_unavailable · retryable');
  expect(text).toContain('Retry these coordinates later');
  expect(text).not.toContain('ClientAuthentication');
  expect(fetchMock.mock.calls.filter(([url]) => url.includes('censusYear=2010'))).toHaveLength(4);
});

it('preserves successful 2010 geocodes on both surfaces', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(() =>
      Response.json({
        Block: { FIPS: '530330081002024' },
        County: { FIPS: '53033', name: 'King' },
        State: { FIPS: '53', code: 'WA', name: 'Washington' },
      }),
    ),
  );
  const result = await runToolContract(geocodeBlockTool, {
    latitude: 47.6062,
    longitude: -122.3321,
  });
  expect(result.isError).toBeFalsy();
  expect(result.structuredContent).toMatchObject({
    blockFips: '530330081002024',
    censusVintage: '2010',
  });
  expect(result.content).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining('2010 census boundaries') }),
    ]),
  );
});

it('retains no-block recovery and rejects invalid coordinates before fetch', async () => {
  const fetchMock = vi.fn(() => Response.json({ Block: {} }));
  vi.stubGlobal('fetch', fetchMock);
  const noBlock = await runToolContract(geocodeBlockTool, { latitude: 0, longitude: 0 });
  expect(noBlock.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.NotFound,
      data: {
        reason: 'block_not_found',
        recovery: { hint: expect.stringContaining('nearby coordinates') },
      },
    },
  });
  expect(noBlock.content).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining('nearby coordinates') }),
    ]),
  );
  const invalid = await runToolContract(geocodeBlockTool, { latitude: 91, longitude: -122 });
  expect(invalid.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('renders geo_timeout with retry-later recovery on both surfaces when the Geo API stalls', async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      }),
  );
  vi.stubGlobal('fetch', fetchMock);

  const pending = runToolContract(geocodeBlockTool, { latitude: 47.6062, longitude: -122.3321 });
  await vi.runAllTimersAsync();
  const result = await pending;

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.Timeout,
      message: expect.stringContaining('FCC Geo API'),
      data: {
        reason: 'geo_timeout',
        retryable: true,
        recovery: { hint: expect.stringContaining('Retry these coordinates later') },
      },
    },
  });
  const text = result.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
  expect(text).toContain('FCC Geo API');
  expect(text).toContain('Retry these coordinates later');
  expect(text).toContain('reason geo_timeout · retryable');
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).includes('censusYear=2010')).length,
  ).toBeLessThanOrEqual(3);
});

it.each(['stall', 'no-block'] as const)(
  'keeps FCC recovery actionable after an address match (%s)',
  async (mode) => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (url, init) => {
        if (new URL(String(url)).hostname === 'geocoding.geo.census.gov')
          return Response.json({ result: { addressMatches: [match] } });
        if (mode === 'no-block') return Response.json({ Block: {} });
        return await new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          }),
        );
      }),
    );
    const pending = runToolContract(geocodeBlockTool, { address });
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: mode === 'stall' ? 'geo_timeout' : 'block_not_found',
          recovery: { hint: expect.stringContaining('address') },
        },
      },
    });
    expect(JSON.stringify(result.content)).toContain('address');
  },
);

it('surfaces RequestCancelled instead of geo_timeout when the caller aborts', async () => {
  vi.useFakeTimers();
  const caller = new AbortController();
  const fetchMock = vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      }),
  );
  vi.stubGlobal('fetch', fetchMock);

  const pending = runToolContract(
    geocodeBlockTool,
    { latitude: 47.6062, longitude: -122.3321 },
    { context: { signal: caller.signal } },
  );
  setTimeout(() => caller.abort(new DOMException('Caller cancelled', 'AbortError')), 500);
  await vi.runAllTimersAsync();
  const result = await pending;

  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.RequestCancelled,
      message: expect.stringContaining('Caller cancelled'),
    },
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('discloses boundaryBlocks and enrichment.notice on both surfaces for multi-block boundaries', async () => {
  const fetchMock = vi.fn().mockImplementation(() =>
    Response.json({
      messages: ['FCC0001: The coordinate lies on the boundary of mulitple blocks.'],
      Block: {
        FIPS: '120950170151015',
        bbox: [-81.430944, 28.355031, -81.420656, 28.362086],
        intersection: [
          { FIPF: '120950170151015' },
          { FIPF: '120950170151016' },
          { FIPF: '120950170151019' },
        ],
      },
      County: { FIPS: '12095', name: 'Orange' },
      State: { FIPS: '12', code: 'FL', name: 'Florida' },
      status: 'OK',
      executionTime: '0',
    }),
  );
  vi.stubGlobal('fetch', fetchMock);

  const result = await runToolContract(geocodeBlockTool, {
    latitude: 28.35975,
    longitude: -81.421988,
  });

  expect(result.isError).toBeFalsy();
  expect(result.structuredContent).toMatchObject({
    blockFips: '120950170151015',
    boundaryBlocks: ['120950170151015', '120950170151016', '120950170151019'],
    censusVintage: '2010',
    countyFips: '12095',
    countyName: 'Orange',
    stateFips: '12',
    stateCode: 'FL',
    stateName: 'Florida',
    notice: expect.stringContaining('fcc_search_availability'),
  });
  const text = result.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
  expect(text).toContain('120950170151015');
  expect(text).toContain('120950170151016');
  expect(text).toContain('120950170151019');
  expect(text).toContain('Boundary Blocks');
  expect(text).toContain('block_fips');
  expect(text).toContain('fcc_search_availability');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('omits boundaryBlocks and notice on both surfaces for interior and water points', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(() =>
      Response.json({
        Block: { FIPS: '261279900000003', bbox: [-87.140331, 43.471436, -86.480012, 43.647527] },
        County: { FIPS: '26127', name: 'Oceana' },
        State: { FIPS: '26', code: 'MI', name: 'Michigan' },
        status: 'OK',
        executionTime: '0',
      }),
    ),
  );

  const result = await runToolContract(geocodeBlockTool, { latitude: 43.5, longitude: -87.0 });
  expect(result.isError).toBeFalsy();
  expect(result.structuredContent).not.toHaveProperty('boundaryBlocks');
  expect(result.structuredContent).not.toHaveProperty('notice');
  const text = result.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
  expect(text).toContain('block_fips: "261279900000003"');
  expect(text).not.toContain('Boundary Blocks');
});

it('passes MCP definition linter (format-parity, enrichment, error-contract) with zero warnings', () => {
  const report = validateDefinitions({ tools: [geocodeBlockTool] });
  expect(report.passed).toBe(true);
  expect(report.errors).toEqual([]);
  expect(report.warnings).toEqual([]);
});
