/**
 * @fileoverview Call deadlines through the FCC clients, including retry waits and response bodies.
 * @module tests/tools/fcc-deadline.test
 */
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createInMemoryStorage, createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { geographySummaryResource } from '@/mcp-server/resources/definitions/geography-summary.resource.js';
import { providersListResource } from '@/mcp-server/resources/definitions/providers-list.resource.js';
import { compareAreasTool } from '@/mcp-server/tools/definitions/compare-areas.tool.js';
import { findUnderservedTool } from '@/mcp-server/tools/definitions/find-underserved.tool.js';
import { listDownloadsTool } from '@/mcp-server/tools/definitions/list-downloads.tool.js';
import { listFilingPeriodsTool } from '@/mcp-server/tools/definitions/list-filing-periods.tool.js';
import { searchAvailabilityTool } from '@/mcp-server/tools/definitions/search-availability.tool.js';
import { searchGeographiesTool } from '@/mcp-server/tools/definitions/search-geographies.tool.js';
import { initBdcApiService } from '@/services/bdc-api/bdc-api-service.js';
import { initOpenDataService } from '@/services/open-data/open-data-service.js';
import { runToolContract } from './run-tool-contract.js';

const downloads = { as_of_date: '2024-06-30', data_type: 'availability' };
const signals: AbortSignal[] = [];
const queries: URL[] = [];

function stall(status?: number) {
  return async (url: string, { signal }: { signal: AbortSignal }) => {
    signals.push(signal);
    queries.push(new URL(url));
    if (status === undefined) {
      return new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        },
      }),
      { status },
    );
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  signals.length = 0;
  queries.length = 0;
  const config = {
    bdcUsername: 'test',
    bdcHashValue: 'test',
    mirrorEnabled: false,
    mirrorPath: 'unused',
  };
  initOpenDataService({} as AppConfig, createInMemoryStorage(), config);
  initBdcApiService({} as AppConfig, createInMemoryStorage(), config);
  vi.stubGlobal('fetch', stall());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const openData = 'fcc_open_data_timeout';
const bdc = 'fcc_bdc_timeout';

it.each([
  { tool: searchGeographiesTool, input: { name: 'Casper' }, reason: openData },
  { tool: searchAvailabilityTool, input: { block_fips: '530330081021016' }, reason: openData },
  {
    tool: compareAreasTool,
    input: { geography_type: 'state', geography_ids: ['28', '01'] },
    reason: openData,
  },
  { tool: findUnderservedTool, input: { geography_type: 'county' }, reason: openData },
  { tool: listDownloadsTool, input: downloads, reason: bdc },
  { tool: listFilingPeriodsTool, input: { include_bdc: true }, reason: bdc },
])(
  'bounds $tool.name across attempts and reports recovery on both surfaces',
  async ({ tool, input, reason }) => {
    const pending = runToolContract(tool, input);
    await vi.advanceTimersByTimeAsync(47_999);
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signals[1]?.aborted).toBe(true);
    const result = await pending;
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.Timeout,
        data: { reason, retryable: true, recovery: { hint: expect.stringMatching(/retry/i) } },
      },
    });
    expect(JSON.stringify(result.content)).toContain(reason);
    expect(JSON.stringify(result.content)).toMatch(/retry/i);
    expect(tool.errors).toContainEqual(expect.objectContaining({ reason, retryable: true }));
  },
);

const directory = (signal = new AbortController().signal) =>
  providersListResource.handler(
    { offset: '0' },
    createMockContext({ errors: providersListResource.errors, signal }),
  );
const summary = () =>
  geographySummaryResource.handler(
    { type: 'county', id: '28115' },
    createMockContext({ errors: geographySummaryResource.errors }),
  );

it.each([
  { resource: geographySummaryResource, read: summary },
  { resource: providersListResource, read: directory },
])('aborts both reads for $resource.name', async ({ resource, read }) => {
  const pending = Promise.resolve(read()).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(48_000);
  expect(signals.length).toBeGreaterThanOrEqual(3);
  expect(signals.every((s) => s.aborted)).toBe(true);
  expect(await pending).toMatchObject({
    code: JsonRpcErrorCode.Timeout,
    data: { reason: openData },
  });
  expect(resource.errors).toContainEqual(
    expect.objectContaining({
      reason: openData,
      retryable: true,
      recovery: expect.stringMatching(/retry/i),
    }),
  );
});

function afterDelay(data: unknown, ms: number) {
  return () =>
    new Promise<Response>((resolve) => setTimeout(() => resolve(Response.json(data)), ms));
}

const dates = { status: 'successful', status_code: 200, data: ['2024-06-30'] };
const county = { id: '28115', type: 'county', urban_rural: 'R', tribal_non: 'N', has_0: '100' };

it.each([200, 503])(
  'shares the deadline across BDC date validation and a stalled HTTP %i manifest body',
  async (status) => {
    const fetch = vi.fn(stall(status)).mockImplementationOnce(afterDelay(dates, 25_000));
    vi.stubGlobal('fetch', fetch);
    const pending = runToolContract(listDownloadsTool, downloads);
    await vi.advanceTimersByTimeAsync(48_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]?.[0]).toContain('listAsOfDates');
    expect(queries[0]?.pathname).toContain('listAvailabilityData/2024-06-30');
    expect(signals[0]?.aborted).toBe(true);
    expect((await pending).structuredContent).toMatchObject({ error: { data: { reason: bdc } } });
  },
);

it.each([200, 503])(
  'shares the deadline through a second Open Data page with a stalled HTTP %i body',
  async (status) => {
    const fetch = vi
      .fn(stall(status))
      .mockImplementationOnce(afterDelay(Array(100).fill(county), 25_000));
    vi.stubGlobal('fetch', fetch);
    const pending = Promise.resolve(
      geographySummaryResource.handler(
        { type: 'nation', id: '0' },
        createMockContext({ errors: geographySummaryResource.errors }),
      ),
    ).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(48_000);
    expect(queries[0]?.searchParams.get('$offset')).toBe('100');
    expect(signals[0]?.aborted).toBe(true);
    expect(await pending).toMatchObject({ data: { reason: openData } });
  },
);

it('stops the remaining directory request immediately after a terminal failure', async () => {
  vi.stubGlobal('fetch', vi.fn(stall()).mockResolvedValueOnce(new Response(null, { status: 403 })));
  await expect(directory()).rejects.toMatchObject({ code: JsonRpcErrorCode.Forbidden });
  expect(queries[0]?.searchParams.get('$select')).toBe('count(1) AS total');
  expect(signals[0]?.aborted).toBe(true);
});

it('propagates the original caller reason through both directory requests', async () => {
  const caller = new AbortController();
  const pending = directory(caller.signal);
  await vi.advanceTimersByTimeAsync(1);
  caller.abort(new Error('cancelled directory'));
  await expect(pending).rejects.toBe(caller.signal.reason);
  expect(signals).toHaveLength(2);
  expect(signals.every((signal) => signal.aborted)).toBe(true);
});

it('keeps county data when only the optional name times out', async () => {
  vi.stubGlobal('fetch', (url: string, init: { signal: AbortSignal }) =>
    new URL(url).pathname.includes('v5vt-e7vw') ? stall()(url, init) : Response.json([county]),
  );
  const pending = summary();
  await vi.advanceTimersByTimeAsync(48_000);
  expect(signals.at(-1)?.aborted).toBe(true);
  expect(await pending).toMatchObject({
    population: { total: 100 },
    notice: expect.stringContaining('unavailable for GEOIDs 28115'),
  });
});

it('keeps earlier names and flags only expired batches on both surfaces', async () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({ ...county, id: String(10000 + i) }));
  const fetch = vi
    .fn(stall())
    .mockImplementationOnce(afterDelay(rows, 25_000))
    .mockResolvedValueOnce(
      Response.json(rows.slice(0, 50).map(({ id }) => ({ geoid: id, name: `County ${id}` }))),
    );
  vi.stubGlobal('fetch', fetch);
  const pending = runToolContract(findUnderservedTool, {
    geography_type: 'county',
    limit: 101,
    min_unserved_pop: 1,
  });
  await vi.advanceTimersByTimeAsync(48_000);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(signals[0]?.aborted).toBe(true);
  const result = await pending;
  expect(result.structuredContent).toMatchObject({
    areas: expect.arrayContaining([expect.objectContaining({ name: 'County 10049' })]),
    notice: expect.stringContaining('unavailable for GEOIDs 10050'),
  });
  expect(JSON.stringify(result.content)).toContain('County 10049');
  expect(JSON.stringify(result.content)).toContain('unavailable for GEOIDs 10050');
  expect(JSON.stringify(result.content)).toContain('10099, 10100');
});

it('bounds later comparison batches by time already spent reading earlier ones', async () => {
  const fetch = vi.fn(stall()).mockImplementationOnce(afterDelay([], 25_000));
  vi.stubGlobal('fetch', fetch);
  const pending = runToolContract(compareAreasTool, {
    geography_type: 'state',
    compare_all_states: true,
  });
  await vi.advanceTimersByTimeAsync(48_000);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(signals[0]?.aborted).toBe(true);
  expect((await pending).structuredContent).toMatchObject({
    error: { data: { reason: openData } },
  });
});

it('aborts a BDC retry wait at the shared deadline', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(afterDelay(dates, 24_000))
    .mockImplementation(
      () =>
        new Promise<Response>((resolve) =>
          setTimeout(
            () => resolve(new Response(null, { status: 503, headers: { 'Retry-After': '20' } })),
            20_000,
          ),
        ),
    );
  vi.stubGlobal('fetch', fetch);
  const pending = runToolContract(listDownloadsTool, downloads);
  await vi.advanceTimersByTimeAsync(70_000);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect((await pending).structuredContent).toMatchObject({ error: { data: { reason: bdc } } });
});

it('keeps caller cancellation distinct from a BDC timeout during a body read', async () => {
  vi.stubGlobal('fetch', stall(503));
  const caller = new AbortController();
  const pending = runToolContract(
    listFilingPeriodsTool,
    { include_bdc: true },
    { context: { signal: caller.signal } },
  );
  await vi.advanceTimersByTimeAsync(1);
  caller.abort(new DOMException('Caller cancelled', 'AbortError'));
  const result = await pending;
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(JSON.stringify(result.content)).toContain('Caller cancelled');
  expect(signals).toHaveLength(1);
});

it('retains a successful retry and credential-free Form 477 reads', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json(dates));
  vi.stubGlobal('fetch', fetch);
  const pending = runToolContract(listFilingPeriodsTool, { include_bdc: true });
  await vi.advanceTimersByTimeAsync(5_000);
  const result = await pending;
  expect(result.structuredContent).toMatchObject({ bdcCount: 1 });
  expect(JSON.stringify(result.content)).toContain('2024-06-30');
  initBdcApiService({} as AppConfig, createInMemoryStorage(), {
    mirrorEnabled: false,
    mirrorPath: 'unused',
  });
  const legacy = await runToolContract(listFilingPeriodsTool, { include_bdc: true });
  expect(legacy.structuredContent).toMatchObject({ bdcCount: 0 });
  expect(JSON.stringify(legacy.content)).toContain('2021-06-30');
  expect(fetch).toHaveBeenCalledTimes(2);
});
