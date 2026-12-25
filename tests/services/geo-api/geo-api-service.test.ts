/**
 * @fileoverview Tests for GeoApiService — the FCC Area API request shape and
 * block normalization. Pins the census vintage the request asks for (issue
 * #20): the Area API defaults to 2020 blocks, while the Form 477 deployment
 * dataset every availability query reads is keyed by 2010 blocks, so an
 * unpinned request returns a block ID that resolves to nothing downstream.
 * @module tests/services/geo-api/geo-api-service.test
 */

import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeoApiService } from '@/services/geo-api/geo-api-service.js';
import type { GeoApiBlockResponse } from '@/services/geo-api/types.js';

/** Live-captured FCC Area API fixtures (censusYear=2010&showall=true&format=json). */
const SEATTLE_2010: GeoApiBlockResponse = {
  Block: {
    FIPS: '530330081002024',
    bbox: [-122.332911, 47.605372, -122.331148, 47.606551],
  },
  County: { FIPS: '53033', name: 'King' },
  State: { FIPS: '53', code: 'WA', name: 'Washington' },
  status: 'OK',
  executionTime: '0',
};

const ORLANDO_BOUNDARY_2010: GeoApiBlockResponse = {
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
};

const NE_KS_STATE_LINE_2010: GeoApiBlockResponse = {
  messages: ['FCC0001: The coordinate lies on the boundary of mulitple blocks.'],
  Block: {
    FIPS: '311299600001379',
    bbox: [-98.010142, 40.002161, -97.991171, 40.016666],
    intersection: [{ FIPF: '311299600001379' }, { FIPF: '200895761002005' }],
  },
  County: { FIPS: '31129', name: 'Nuckolls' },
  State: { FIPS: '31', code: 'NE', name: 'Nebraska' },
  status: 'OK',
  executionTime: '0',
};

const FOUR_CORNERS_2010: GeoApiBlockResponse = {
  messages: ['FCC0001: The coordinate lies on the boundary of mulitple blocks.'],
  Block: {
    FIPS: '350459428013015',
    bbox: [-109.045223, 36.998746, -109.04491, 36.999084],
    intersection: [{ FIPF: '350459428013015' }, { FIPF: '040019427001000' }],
  },
  County: { FIPS: '35045', name: 'San Juan' },
  State: { FIPS: '35', code: 'NM', name: 'New Mexico' },
  status: 'OK',
  executionTime: '0',
};

const NYC_INTERIOR_2010: GeoApiBlockResponse = {
  Block: {
    FIPS: '360610076001001',
    bbox: [-73.988038, 40.747773, -73.98456, 40.749772],
  },
  County: { FIPS: '36061', name: 'New York' },
  State: { FIPS: '36', code: 'NY', name: 'New York' },
  status: 'OK',
  executionTime: '0',
};

const LAKE_MICHIGAN_WATER_2010: GeoApiBlockResponse = {
  Block: {
    FIPS: '261279900000003',
    bbox: [-87.140331, 43.471436, -86.480012, 43.647527],
  },
  County: { FIPS: '26127', name: 'Oceana' },
  State: { FIPS: '26', code: 'MI', name: 'Michigan' },
  status: 'OK',
  executionTime: '0',
};

const OCEAN_NULL_2010: GeoApiBlockResponse = {
  Block: { FIPS: null, bbox: null },
  County: { FIPS: null, name: null },
  State: { FIPS: null, code: null, name: null },
  status: 'OK',
  executionTime: '0',
};

function jsonResponse(body: GeoApiBlockResponse): Response {
  return Response.json(body);
}

/** Creates a Response whose body stalls until the request signal aborts. */
function stalledBodyResponse(status: number, signal?: AbortSignal | null): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const closeTimer = setTimeout(() => {
        if (!signal?.aborted) controller.close();
      }, 60_000);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(closeTimer);
          controller.error(signal.reason);
        },
        { once: true },
      );
    },
  });
  return new Response(body, { status });
}

/** Creates a fetch spy that hangs before headers until its signal aborts. */
function hangingFetch(): {
  fetchMock: ReturnType<typeof vi.fn>;
  abortReasons: unknown[];
} {
  const abortReasons: unknown[] = [];
  const fetchMock = vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          abortReasons.push(signal.reason);
          reject(signal.reason);
          return;
        }
        signal?.addEventListener(
          'abort',
          () => {
            abortReasons.push(signal.reason);
            reject(signal.reason);
          },
          { once: true },
        );
      }),
  );
  return { fetchMock, abortReasons };
}

function makeService(): GeoApiService {
  return new GeoApiService({} as AppConfig, {} as StorageService);
}

/** Stubs global fetch with a single canned response and returns the spy. */
function stubFetch(body: GeoApiBlockResponse): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockResolvedValue(jsonResponse(body));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('GeoApiService.findBlock', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('keeps a genuine parameter-error HTTP 400 as InvalidParams without retry', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ statusMessage: 'missing lat.' }), { status: 400 }),
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      makeService().findBlock(47.6062, -122.3321, createMockContext()),
    ).rejects.toMatchObject({
      code: JsonRpcErrorCode.InvalidParams,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries captured backend HTTP 400 faults and reports service recovery', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            status: 'error',
            statusCode: '400',
            statusMessage: {
              name: 'error',
              severity: 'FATAL',
              code: '28000',
              file: 'auth.c',
              routine: 'ClientAuthentication',
            },
          }),
          { status: 400 },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const rejection = expect(
      makeService().findBlock(47.6062, -122.3321, createMockContext()),
    ).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: {
        reason: 'geo_backend_unavailable',
        recovery: { hint: expect.stringContaining('later') },
      },
    });
    await Promise.all([vi.runAllTimersAsync(), rejection]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each([
    'not JSON',
    '{"statusMessage":',
    'null',
    JSON.stringify({
      statusMessage: { severity: 'FATAL', code: '', routine: 'ClientAuthentication' },
    }),
    JSON.stringify({ statusMessage: { severity: 'ERROR', code: '28000', routine: ' ' } }),
    JSON.stringify({
      statusMessage: { severity: 'WARNING', code: '28000', routine: 'ClientAuthentication' },
    }),
    JSON.stringify({
      statusMessage: { severity: 'FATAL', code: 28000, routine: 'ClientAuthentication' },
    }),
  ])('keeps ordinary HTTP classification for non-backend body %s', async (body) => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(new Response(body, { status: 400 })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      makeService().findBlock(47.6062, -122.3321, createMockContext()),
    ).rejects.toMatchObject({ code: JsonRpcErrorCode.InvalidParams });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('recovers from ERROR backend faults on a later attempt', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ statusMessage: { severity: 'ERROR', code: 'XX000', routine: 'query' } }),
          { status: 400 },
        ),
      )
      .mockResolvedValue(jsonResponse(SEATTLE_2010));
    vi.stubGlobal('fetch', fetchMock);
    const pending = makeService().findBlock(47.6062, -122.3321, createMockContext());
    await vi.runAllTimersAsync();
    expect(await pending).toMatchObject({
      blockFips: SEATTLE_2010.Block!.FIPS,
      censusVintage: '2010',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('honors cancellation during backend-fault backoff', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            statusMessage: { severity: 'ERROR', code: 'XX000', routine: 'query' },
          }),
          { status: 400 },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const rejection = expect(
      makeService().findBlock(47.6062, -122.3321, createMockContext({ signal: controller.signal })),
    ).rejects.toThrow('cancelled by caller');
    setTimeout(() => controller.abort(new Error('cancelled by caller')), 500);
    await Promise.all([vi.runAllTimersAsync(), rejection]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('pins censusYear=2010 and showall=true so boundaries and Form 477 vintage are returned', async () => {
    const fetchMock = stubFetch(SEATTLE_2010);
    const ctx = createMockContext();

    await makeService().findBlock(47.6062, -122.3321, ctx);

    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.searchParams.get('censusYear')).toBe('2010');
    expect(url.searchParams.get('showall')).toBe('true');
    expect(url.searchParams.get('latitude')).toBe('47.6062');
    expect(url.searchParams.get('longitude')).toBe('-122.3321');
    expect(url.searchParams.get('format')).toBe('json');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns the 2010 block alongside county and state identifiers', async () => {
    stubFetch(SEATTLE_2010);
    const ctx = createMockContext();

    const result = await makeService().findBlock(47.6062, -122.3321, ctx);

    expect(result).toEqual({
      blockFips: '530330081002024',
      censusVintage: '2010',
      countyFips: '53033',
      countyName: 'King',
      stateFips: '53',
      stateCode: 'WA',
      stateName: 'Washington',
    });
  });

  it('returns null when the API reports an error', async () => {
    stubFetch({ isError: true, messages: ['no block'], status: 'ERROR' });
    const ctx = createMockContext();

    await expect(makeService().findBlock(0, 0, ctx)).resolves.toBeNull();
  });

  it('returns null when no block covers the coordinates', async () => {
    stubFetch({ Block: {}, status: 'OK' });
    const ctx = createMockContext();

    await expect(makeService().findBlock(0, 0, ctx)).resolves.toBeNull();
  });

  it('normalizes a sparse upstream payload without inventing county or state facts', async () => {
    stubFetch({ Block: { FIPS: '530330081002024' }, status: 'OK' });
    const ctx = createMockContext();

    const result = await makeService().findBlock(47.6062, -122.3321, ctx);

    expect(result).toEqual({
      blockFips: '530330081002024',
      censusVintage: '2010',
      countyFips: '',
      countyName: '',
      stateFips: '',
      stateCode: '',
      stateName: '',
    });
  });

  it('throws when the API returns a block FIPS that is not 15 digits', async () => {
    const fetchMock = stubFetch({ Block: { FIPS: '5303300810' }, status: 'OK' });
    const ctx = createMockContext();

    const error = await makeService()
      .findBlock(47.6062, -122.3321, ctx)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(McpError);
    expect((error as McpError).code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect((error as McpError).message).toContain('15 digits');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // --- Characterization tests: interior, water, and open-ocean live fixtures ---

  it('handles captured interior, water, and open-ocean responses without boundaryBlocks', async () => {
    const nycMock = stubFetch(NYC_INTERIOR_2010);
    const nyc = await makeService().findBlock(40.7484, -73.9857, createMockContext());
    expect(nyc).toEqual({
      blockFips: '360610076001001',
      censusVintage: '2010',
      countyFips: '36061',
      countyName: 'New York',
      stateFips: '36',
      stateCode: 'NY',
      stateName: 'New York',
    });
    expect(nycMock).toHaveBeenCalledTimes(1);

    const waterMock = stubFetch(LAKE_MICHIGAN_WATER_2010);
    const water = await makeService().findBlock(43.5, -87.0, createMockContext());
    expect(water).toEqual({
      blockFips: '261279900000003',
      censusVintage: '2010',
      countyFips: '26127',
      countyName: 'Oceana',
      stateFips: '26',
      stateCode: 'MI',
      stateName: 'Michigan',
    });
    expect(waterMock).toHaveBeenCalledTimes(1);

    const oceanMock = stubFetch(OCEAN_NULL_2010);
    await expect(makeService().findBlock(0, 0, createMockContext())).resolves.toBeNull();
    expect(oceanMock).toHaveBeenCalledTimes(1);
  });

  // --- Issue #72: timeout reason, body-read deadline, shared retry budget ---

  it('aborts pre-header stalls with TimeoutError within the 35s retry deadline and returns geo_timeout', async () => {
    vi.useFakeTimers();
    const { fetchMock, abortReasons } = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);

    const start = Date.now();
    const pending = makeService()
      .findBlock(47.6062, -122.3321, createMockContext())
      .catch((error: unknown) => error);

    await vi.runAllTimersAsync();
    const elapsed = Date.now() - start;
    const error = await pending;

    expect(error).toBeInstanceOf(McpError);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      message: expect.stringContaining('FCC Geo API'),
      data: {
        reason: 'geo_timeout',
        retryable: true,
        recovery: { hint: expect.stringContaining('Retry these coordinates later') },
      },
    });
    expect(elapsed).toBeLessThanOrEqual(35_000);
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(3);
    expect(abortReasons.length).toBe(fetchMock.mock.calls.length);
    for (const reason of abortReasons) {
      expect(reason).toBeInstanceOf(DOMException);
      expect((reason as DOMException).name).toBe('TimeoutError');
    }
  });

  it('recovers after a single pre-header timeout on the next retry attempt', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
              once: true,
            });
          }),
      )
      .mockResolvedValueOnce(jsonResponse(SEATTLE_2010));
    vi.stubGlobal('fetch', fetchMock);

    const pending = makeService().findBlock(47.6062, -122.3321, createMockContext());
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(result).toMatchObject({ blockFips: '530330081002024', censusVintage: '2010' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([200, 503])(
    'aborts post-header stalled HTTP %i bodies within the 35s deadline and returns geo_timeout',
    async (status) => {
      vi.useFakeTimers();
      const fetchMock = vi.fn<typeof fetch>(async (_url, init) =>
        stalledBodyResponse(status, init?.signal),
      );
      vi.stubGlobal('fetch', fetchMock);

      const start = Date.now();
      const pending = makeService()
        .findBlock(47.6062, -122.3321, createMockContext())
        .catch((error: unknown) => error);

      await vi.runAllTimersAsync();
      const elapsed = Date.now() - start;
      const error = await pending;

      expect(error).toBeInstanceOf(McpError);
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.Timeout,
        message: expect.stringContaining('FCC Geo API'),
        data: {
          reason: 'geo_timeout',
          retryable: true,
          recovery: { hint: expect.stringContaining('Retry these coordinates later') },
        },
      });
      expect(elapsed).toBeLessThanOrEqual(35_000);
      expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(3);
    },
  );

  it('returns InvalidParams without retrying when a terminal HTTP 400 body stalls', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) =>
      stalledBodyResponse(400, init?.signal),
    );
    vi.stubGlobal('fetch', fetchMock);

    const pending = makeService()
      .findBlock(47.6062, -122.3321, createMockContext())
      .catch((error: unknown) => error);

    await vi.runAllTimersAsync();
    const error = await pending;

    expect(error).toBeInstanceOf(McpError);
    expect((error as McpError).code).toBe(JsonRpcErrorCode.InvalidParams);
    expect((error as McpError).message).toContain('FCC Geo API');
    expect((error as McpError).data?.reason).not.toBe('geo_timeout');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('propagates caller cancellation during fetch without relabeling as geo_timeout', async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const cancellation = new DOMException('Caller cancelled fetch', 'AbortError');
    const { fetchMock } = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);

    const rejection = expect(
      makeService().findBlock(47.6062, -122.3321, createMockContext({ signal: caller.signal })),
    ).rejects.toBe(cancellation);

    setTimeout(() => caller.abort(cancellation), 500);
    await Promise.all([vi.runAllTimersAsync(), rejection]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('propagates caller cancellation during HTTP 200 body read without relabeling as geo_timeout', async () => {
    const caller = new AbortController();
    const cancellation = new DOMException('Caller cancelled body', 'AbortError');
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          caller.abort(cancellation);
          controller.error(init?.signal?.reason);
        },
      });
      return new Response(body, { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      makeService().findBlock(47.6062, -122.3321, createMockContext({ signal: caller.signal })),
    ).rejects.toBe(cancellation);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('propagates caller cancellation during timeout backoff without relabeling as geo_timeout', async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const cancellation = new Error('cancelled during timeout backoff');
    const { fetchMock } = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);

    const rejection = expect(
      makeService().findBlock(47.6062, -122.3321, createMockContext({ signal: caller.signal })),
    ).rejects.toBe(cancellation);

    // Attempt 1 times out at 15_000ms; cancel during its ~1000ms backoff window.
    setTimeout(() => caller.abort(cancellation), 15_200);
    await Promise.all([vi.runAllTimersAsync(), rejection]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails immediately without fetching when ctx.signal is already aborted', async () => {
    const caller = new AbortController();
    const cancellation = new DOMException('Already cancelled', 'AbortError');
    caller.abort(cancellation);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      makeService().findBlock(47.6062, -122.3321, createMockContext({ signal: caller.signal })),
    ).rejects.toBe(cancellation);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // --- Fold-in: HTTP 200 HTML and malformed JSON classification ---

  it.each([
    '<!DOCTYPE html><html><body>Service Unavailable</body></html>',
    '  <html lang="en"><body>Maintenance</body></html>',
  ])('classifies HTTP 200 HTML bodies as retryable ServiceUnavailable (%s)', async (html) => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response(html, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const pending = makeService()
      .findBlock(47.6062, -122.3321, createMockContext())
      .catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    const error = await pending;

    expect(error).toBeInstanceOf(McpError);
    expect((error as McpError).code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect((error as McpError).message).toContain('FCC Geo API');
    expect((error as McpError).message).toContain('HTML');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each(['{', 'not json', 'null', '[]', '"text"'])(
    'classifies HTTP 200 malformed JSON (%s) as non-retryable SerializationError after one read',
    async (body) => {
      const fetchMock = vi.fn(async () => new Response(body, { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);

      const error = await makeService()
        .findBlock(47.6062, -122.3321, createMockContext())
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(McpError);
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.SerializationError,
        message: 'The FCC Geo API returned invalid JSON.',
        data: { retryable: false },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  // --- Issue #75: block boundary intersection disclosure ---

  it('extracts boundaryBlocks from captured multi-block FIPF intersection in upstream order', async () => {
    const fetchMock = stubFetch(ORLANDO_BOUNDARY_2010);
    const result = await makeService().findBlock(28.35975, -81.421988, createMockContext());

    expect(result).toEqual({
      blockFips: '120950170151015',
      boundaryBlocks: ['120950170151015', '120950170151016', '120950170151019'],
      censusVintage: '2010',
      countyFips: '12095',
      countyName: 'Orange',
      stateFips: '12',
      stateCode: 'FL',
      stateName: 'Florida',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('preserves cross-state boundaryBlocks while county and state describe blockFips', async () => {
    stubFetch(NE_KS_STATE_LINE_2010);
    const neKs = await makeService().findBlock(40.002266, -98.0, createMockContext());
    expect(neKs).toEqual({
      blockFips: '311299600001379',
      boundaryBlocks: ['311299600001379', '200895761002005'],
      censusVintage: '2010',
      countyFips: '31129',
      countyName: 'Nuckolls',
      stateFips: '31',
      stateCode: 'NE',
      stateName: 'Nebraska',
    });

    stubFetch(FOUR_CORNERS_2010);
    const fourCorners = await makeService().findBlock(36.998979, -109.045183, createMockContext());
    expect(fourCorners).toEqual({
      blockFips: '350459428013015',
      boundaryBlocks: ['350459428013015', '040019427001000'],
      censusVintage: '2010',
      countyFips: '35045',
      countyName: 'San Juan',
      stateFips: '35',
      stateCode: 'NM',
      stateName: 'New Mexico',
    });
  });

  it('supports FIPS fallback, deduplicates, drops malformed entries, and places blockFips first', async () => {
    stubFetch({
      Block: {
        FIPS: '120950170151015',
        intersection: [
          { FIPS: '120950170151019' },
          { FIPF: '120950170151016', FIPS: '999999999999999' },
          { FIPF: null, FIPS: '120950170151020' },
          { FIPF: '120950170151015' },
          { FIPF: '120950170151016' },
          { FIPF: 'short' },
          { FIPF: '12095017015101x' },
          {},
        ],
      },
      County: { FIPS: '12095', name: 'Orange' },
      State: { FIPS: '12', code: 'FL', name: 'Florida' },
      status: 'OK',
    });

    const result = await makeService().findBlock(28.35975, -81.421988, createMockContext());
    expect(result?.boundaryBlocks).toEqual([
      '120950170151015',
      '120950170151019',
      '120950170151016',
      '120950170151020',
    ]);
  });

  it('omits boundaryBlocks when intersection yields fewer than two distinct valid blocks', async () => {
    stubFetch({
      Block: {
        FIPS: '530330081002024',
        intersection: [
          { FIPF: '530330081002024' },
          { FIPS: '530330081002024' },
          { FIPF: 'not-15-digits' },
          { FIPF: '53033008100202a' },
        ],
      },
      County: { FIPS: '53033', name: 'King' },
      State: { FIPS: '53', code: 'WA', name: 'Washington' },
      status: 'OK',
    });

    const result = await makeService().findBlock(47.6062, -122.3321, createMockContext());
    expect(result).toBeDefined();
    expect(result).not.toHaveProperty('boundaryBlocks');
  });
});
