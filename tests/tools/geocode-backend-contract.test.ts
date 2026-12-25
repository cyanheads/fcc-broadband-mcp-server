/**
 * @fileoverview Geo API backend faults through the real service and tool envelope.
 * @module tests/tools/geocode-backend-contract.test
 */
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { validateDefinitions } from '@cyanheads/mcp-ts-core/linter';
import { createInMemoryStorage, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { geocodeBlockTool } from '@/mcp-server/tools/definitions/geocode-block.tool.js';
import { initGeoApiService } from '@/services/geo-api/geo-api-service.js';

beforeEach(() => initGeoApiService({} as AppConfig, createInMemoryStorage()));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

it('preserves successful 2010 geocodes on both surfaces', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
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
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ Block: {} }));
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
  expect(fetchMock).toHaveBeenCalledTimes(1);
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
  expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(3);
});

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
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('discloses boundaryBlocks and enrichment.notice on both surfaces for multi-block boundaries', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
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
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('omits boundaryBlocks and notice on both surfaces for interior and water points', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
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
