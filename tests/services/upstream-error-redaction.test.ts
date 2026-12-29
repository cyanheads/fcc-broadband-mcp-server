/**
 * @fileoverview Guards that a non-2xx upstream response never puts the request
 * URL on the error a caller receives.
 *
 * `error.data` is forwarded to the client as `structuredContent.error.data`,
 * and every request URL this server builds carries something that must not go
 * there: the Socrata app token rides in the Open Data query string, and the
 * Geo and BDC URLs carry the caller's own coordinates and filters. The
 * framework's `httpErrorFromResponse` omits the URL unless asked for it, so the
 * guard is that no call site here ever passes `includeUrl: true` — a one-word
 * change with no other visible effect, which is exactly the kind that survives
 * review.
 * @module tests/services/upstream-error-redaction.test
 */

import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerConfig } from '@/config/server-config.js';
import { BdcApiService } from '@/services/bdc-api/bdc-api-service.js';
import { GeoApiService } from '@/services/geo-api/geo-api-service.js';
import { OpenDataService } from '@/services/open-data/open-data-service.js';

const APP_TOKEN = 'socrata-app-token-value';
const BDC_HASH = 'bdc-hash-value';

const serverConfig: ServerConfig = {
  bdcUsername: 'ops@example.gov',
  bdcHashValue: BDC_HASH,
  opendataAppToken: APP_TOKEN,
  mirrorEnabled: false,
  mirrorPath: 'data/fcc-mirror',
};

const config = {} as AppConfig;
const storage = {} as StorageService;

/** Every URL the run requested, so the token's presence in one is provable. */
function captureFetch(status: number): { mock: ReturnType<typeof vi.fn>; urls: string[] } {
  const urls: string[] = [];
  const mock = vi.fn((url: string) => {
    urls.push(url);
    return Promise.resolve(new Response('upstream rejected the request', { status }));
  });
  return { mock, urls };
}

/** Run `call`, expect it to reject, and hand back the McpError it threw. */
async function rejection(call: () => Promise<unknown>): Promise<McpError> {
  try {
    await call();
  } catch (error) {
    return error as McpError;
  }
  throw new Error('expected the call to reject');
}

describe('upstream error redaction', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('omits the Open Data request URL, which carries the Socrata app token', async () => {
    const { mock, urls } = captureFetch(403);
    vi.stubGlobal('fetch', mock);

    const error = await rejection(() =>
      new OpenDataService(config, storage, serverConfig).getGeographyName(
        'state',
        '53',
        createMockContext(),
      ),
    );

    // The token really is in the URL — the omission is what keeps it off the wire.
    expect(urls[0]).toContain(APP_TOKEN);
    expect(error.data).not.toHaveProperty('url');
    expect(JSON.stringify(error.data ?? {})).not.toContain(APP_TOKEN);
  });

  it('omits the Geo API request URL', async () => {
    // A 4xx everywhere here: `withRetry` treats 5xx as transient, and the
    // backoff between attempts is real time, not the assertion under test.
    const { mock, urls } = captureFetch(404);
    vi.stubGlobal('fetch', mock);

    const error = await rejection(() =>
      new GeoApiService(config, storage).findBlock(47.6062, -122.3321, createMockContext()),
    );

    expect(urls[0]).toContain('latitude=47.6062');
    expect(error.data).not.toHaveProperty('url');
    expect(JSON.stringify(error.data ?? {})).not.toContain('47.6062');
  });

  it('omits the BDC request URL and never echoes the credential header', async () => {
    const { mock } = captureFetch(401);
    vi.stubGlobal('fetch', mock);

    const error = await rejection(() =>
      new BdcApiService(config, storage, serverConfig).listFilingPeriods(
        { includeBdc: true },
        createMockContext(),
      ),
    );

    expect(error.data).not.toHaveProperty('url');
    expect(JSON.stringify(error.data ?? {})).not.toContain(BDC_HASH);
  });

  it('still names the upstream service so the caller knows who failed', async () => {
    const { mock } = captureFetch(404);
    vi.stubGlobal('fetch', mock);

    const error = await rejection(() =>
      new GeoApiService(config, storage).findBlock(47.6062, -122.3321, createMockContext()),
    );

    expect(error.message).toContain('FCC Geo API');
  });
});

describe('FCC response boundaries', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const listBdc = (signal?: AbortSignal) =>
    new BdcApiService(config, storage, serverConfig).listFilingPeriods(
      { includeBdc: true },
      createMockContext(signal ? { signal } : undefined),
    );
  const getName = (signal?: AbortSignal) =>
    new OpenDataService(config, storage, serverConfig).getGeographyName(
      'state',
      '53',
      createMockContext(signal ? { signal } : undefined),
    );
  const findBlock = (signal?: AbortSignal) =>
    new GeoApiService(config, storage).findBlock(
      47.6062,
      -122.3321,
      createMockContext(signal ? { signal } : undefined),
    );

  it.each([
    `{${BDC_HASH}`,
    'null',
    '{}',
    JSON.stringify({ status: 'failed', status_code: 200, data: ['2024-06-30'] }),
    JSON.stringify({ status: 'successful', status_code: 503, data: ['2024-06-30'] }),
    JSON.stringify({ status: 'successful', status_code: 200, data: null }),
  ])('rejects malformed BDC responses after one read (%s)', async (body) => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response(body));
    vi.stubGlobal('fetch', fetchMock);

    const pending = listBdc().catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    const error = await pending;
    expect(error).toMatchObject({ code: JsonRpcErrorCode.SerializationError });
    expect(JSON.stringify(error)).not.toContain(BDC_HASH);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { status: 400, attempts: 1 },
    { status: 503, attempts: 4 },
  ])('uses the BDC failure status $status to decide retries', async ({ status, attempts }) => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () =>
      Response.json({ status: 'failed', status_code: status, message: BDC_HASH }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const pending = rejection(listBdc);
    await vi.runAllTimersAsync();
    const error = await pending;
    expect(error.data).toMatchObject({ statusCode: status });
    expect(error.message).not.toContain(BDC_HASH);
    expect(fetchMock).toHaveBeenCalledTimes(attempts);
  });

  it.each([
    { service: 'BDC', call: listBdc, status: 200 },
    { service: 'BDC', call: listBdc, status: 403 },
    { service: 'BDC', call: listBdc, status: 503 },
    { service: 'Open Data', call: getName, status: 200 },
    { service: 'Open Data', call: getName, status: 403 },
    { service: 'Open Data', call: getName, status: 503 },
  ])('enforces the deadline after $service HTTP $status headers', async ({ call, status }) => {
    vi.useFakeTimers();
    const abort = vi.fn();
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const signal = init?.signal;
          signal?.addEventListener(
            'abort',
            () => {
              abort();
              controller.error(signal.reason);
            },
            { once: true },
          );
          setTimeout(() => {
            if (!signal?.aborted) controller.close();
          }, 31_000);
        },
      });
      return new Response(body, { status });
    });
    vi.stubGlobal('fetch', fetchMock);

    const pending = call().catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    await expect(pending).resolves.toMatchObject({
      code: status === 403 ? JsonRpcErrorCode.Forbidden : JsonRpcErrorCode.Timeout,
    });
    expect(fetchMock).toHaveBeenCalledTimes(status === 403 ? 1 : 4);
    expect(abort).toHaveBeenCalledTimes(status === 403 ? 1 : 4);
  });

  it.each([
    { service: 'BDC', call: listBdc },
    { service: 'Open Data', call: getName },
    { service: 'Geo API', call: findBlock },
  ])('propagates caller cancellation during the $service error body read', async ({ call }) => {
    const caller = new AbortController();
    const cancellation = new DOMException('Caller cancelled', 'AbortError');
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          caller.abort(cancellation);
          controller.error(init?.signal?.reason);
        },
      });
      return new Response(body, { status: 503 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(call(caller.signal)).rejects.toBe(cancellation);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    { status: 200, expectedCode: JsonRpcErrorCode.Timeout },
    { status: 400, expectedCode: JsonRpcErrorCode.InvalidParams },
    { status: 503, expectedCode: JsonRpcErrorCode.Timeout },
  ])(
    'enforces the deadline after Geo API HTTP $status headers',
    async ({ status, expectedCode }) => {
      vi.useFakeTimers();
      const abort = vi.fn();
      const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            const signal = init?.signal;
            signal?.addEventListener(
              'abort',
              () => {
                abort();
                controller.error(signal.reason);
              },
              { once: true },
            );
            setTimeout(() => {
              if (!signal?.aborted) controller.close();
            }, 31_000);
          },
        });
        return new Response(body, { status });
      });
      vi.stubGlobal('fetch', fetchMock);

      const pending = findBlock().catch((error: unknown) => error);
      await vi.runAllTimersAsync();
      const error = await pending;
      expect(error).toMatchObject({ code: expectedCode });
      if (status === 400) {
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(abort).toHaveBeenCalledTimes(1);
      } else {
        expect(error).toMatchObject({ data: { reason: 'geo_timeout', retryable: true } });
        expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(3);
        expect(abort).toHaveBeenCalledTimes(fetchMock.mock.calls.length);
      }
    },
  );

  it('rejects malformed Geo API JSON after one read without leaking coordinates', async () => {
    const fetchMock = vi.fn(async () => new Response('{47.6062', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const error = await findBlock().catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.SerializationError,
      data: { retryable: false },
    });
    expect(JSON.stringify(error)).not.toContain('47.6062');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('marks invalid JSON in an optional Open Data lookup as unavailable after one read', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response('{'));
    vi.stubGlobal('fetch', fetchMock);
    const unavailable = new Set<string>();
    const ctx = createMockContext();
    const pending = new OpenDataService(config, storage, serverConfig).getGeographyNames(
      'county',
      ['53033'],
      ctx,
      undefined,
      { callerSignal: ctx.signal, unavailableIds: unavailable },
    );

    await vi.runAllTimersAsync();
    await expect(pending).resolves.toEqual(new Map());
    expect([...unavailable]).toEqual(['53033']);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
