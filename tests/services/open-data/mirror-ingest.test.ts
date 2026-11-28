/**
 * @fileoverview Form 477 ingest behavior at the HTTP and SQLite boundaries.
 * @module tests/services/open-data/mirror-ingest.test
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMirrorInit } from '@/services/open-data/mirror/ingest.js';
import { ALL_STATE_FIPS } from '@/services/open-data/mirror/state-fips.js';
import {
  closeForm477Stores,
  createForm477Stores,
  type Form477Stores,
  FULL_SCOPE,
  isCovered,
  listCovered,
  markCovered,
  providerAliasesReady,
  stateScope,
} from '@/services/open-data/mirror/stores.js';

let dir: string;
let stores: Form477Stores;
const fetchMock = vi.fn<typeof fetch>();

function csv(text: string): Response {
  return new Response(text, { headers: { 'Content-Type': 'text/csv' } });
}

const DEPLOYMENT_HEADER =
  'sid,blockcode,provider_id,providername,holdingcompanyname,hoconum,stateabbr,techcode,maxaddown,maxadup,consumer,business,frn,dbaname';
const AREA_HEADER = 'sid,type,id,tech,speed,urban_rural,tribal_non,has_0,has_1,has_2,has_3more';
const SUMMARY_HEADER =
  'sid,hoconum,tech,d_1,d_2,d_3,d_4,d_5,d_6,d_7,d_8,u_1,u_2,u_3,u_4,u_5,u_6,u_7,u_8,u_9';
const GEOGRAPHY_HEADER = 'sid,geoid,type,name';
const headersByPath = new Map([
  ['/resource/jdr4-3q4p.csv', DEPLOYMENT_HEADER],
  ['/resource/xvwq-qtaj.csv', AREA_HEADER],
  ['/resource/yd9y-6jqe.csv', SUMMARY_HEADER],
  ['/resource/v5vt-e7vw.csv', GEOGRAPHY_HEADER],
]);

function page(header: string, records: Record<string, string>[] = []): Response {
  const columns = header.split(',');
  const rows = records.map((row) =>
    columns.map((column) => `"${(row[column] ?? '').replaceAll('"', '""')}"`).join(','),
  );
  return csv(`${[header, ...rows].join('\n')}\n`);
}

function emptyPage(input: Parameters<typeof fetch>[0]): Response {
  const header = headersByPath.get(new URL(String(input)).pathname);
  if (!header) throw new Error('Unexpected FCC dataset in fixture');
  return csv(
    `${header
      .split(',')
      .map((column) => `"${column}"`)
      .join(',')}\n`,
  );
}

function fullDeploymentPage(): Response {
  return page(
    DEPLOYMENT_HEADER,
    Array.from({ length: 50_000 }, (_, i) => ({ sid: `d${i}` })),
  );
}

function requests(): URL[] {
  return fetchMock.mock.calls.map(([input]) => new URL(String(input)));
}

async function completeSmallTables(): Promise<void> {
  for (const store of [stores.geography, stores.providerSummary]) {
    await store.writeState({ status: 'complete', completedAt: '2026-01-01T00:00:00Z' });
  }
}

async function expectIngestFailure(
  options: Parameters<typeof runMirrorInit>[0],
  message: string,
): Promise<void> {
  // Open real SQLite handles before advancing only the retry backoff clock.
  await Promise.all(Object.values(stores).map((store) => store.raw()));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const rejection = expect(runMirrorInit(options)).rejects.toThrow(message);
  const checked = Promise.allSettled([rejection]);
  await vi.runAllTimersAsync();
  const [result] = await checked;
  if (result.status === 'rejected') throw result.reason;
  vi.useRealTimers();
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fcc-ingest-test-'));
  stores = createForm477Stores(dir);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input) => emptyPage(input));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await closeForm477Stores(stores);
  rmSync(dir, { recursive: true, force: true });
});

describe('runMirrorInit', () => {
  it('rejects an HTML 200 without marking a state or advancing its cursor', async () => {
    await completeSmallTables();
    fetchMock.mockImplementation(
      async () =>
        new Response('<html>Temporarily unavailable</html>', {
          headers: { 'Content-Type': 'text/html' },
        }),
    );
    await expectIngestFailure({ stores, states: ['11'], pageDelayMs: 0 }, 'Invalid FCC CSV header');
    expect(await isCovered(stores.deployment, stateScope('11'))).toBe(false);
    expect((await stores.deployment.readState()).cursor).toBeUndefined();
  });

  it('restarts a falsely covered legacy state at zero and preserves other state coverage', async () => {
    await completeSmallTables();
    await stores.deployment.applyBatch([{ sid: 'wa', blockcode: '530330001001001' }], []);
    const deployment = await stores.deployment.raw();
    const legacy = deployment.prepare(
      'INSERT INTO mirror_coverage (scope, completed_at) VALUES (?, ?)',
    );
    for (const scope of [stateScope('11'), stateScope('53'), FULL_SCOPE]) {
      legacy.run(scope, '2026-01-01T00:00:00Z');
    }
    await stores.deployment.writeState({
      status: 'error',
      mode: 'init',
      cursor: JSON.stringify({ scope: 'state:11', offset: 50000 }),
    });
    await stores.area.writeState({
      status: 'error',
      mode: 'init',
      cursor: JSON.stringify({ scope: 'state:11', offset: 50000 }),
    });
    deployment.exec(
      'ALTER TABLE mirror_coverage DROP COLUMN verified; DELETE FROM schema_version WHERE version = 3;',
    );
    await stores.deployment.close();
    expect(await isCovered(stores.deployment, stateScope('11'))).toBe(false);
    expect(await isCovered(stores.deployment, FULL_SCOPE)).toBe(false);
    fetchMock.mockResolvedValueOnce(
      page(DEPLOYMENT_HEADER, [{ sid: 'd1', blockcode: '110010001011000', stateabbr: 'DC' }]),
    );
    await expect(runMirrorInit({ stores, states: ['11', '53'], pageDelayMs: 0 })).resolves.toEqual({
      full: false,
      statesIngested: ['11'],
      statesSkipped: ['53'],
    });
    expect(requests().map((url) => url.searchParams.get('$offset'))).toEqual(['0', '0']);
    expect(await listCovered(stores.deployment)).toEqual(['state:11', 'state:53']);
  });

  it('recovers both same-state technology aliases from a populated mirror without HTTP', async () => {
    await completeSmallTables();
    await markCovered(stores.deployment, FULL_SCOPE);
    const deploymentRows = [
      {
        sid: 'radiate',
        blockcode: '060790123043003',
        hoconum: '130079',
        stateabbr: 'CA',
        techcode: '30',
        holdingcompanyname: 'Radiate Holdings, LP',
        consumer: '1',
      },
      {
        sid: 'wave',
        blockcode: '060750176013008',
        hoconum: '130079',
        stateabbr: 'CA',
        techcode: '30',
        holdingcompanyname: 'WaveDivision Holdings, LLC',
        business: '1',
      },
    ];
    await stores.deployment.applyBatch(deploymentRows, []);
    await stores.providerDim.applyBatch([{ ...deploymentRows[1], combo: '130079|CA|30' }], []);
    const providerDb = await stores.providerDim.raw();
    providerDb.exec(
      'DROP TABLE provider_alias_repair; DELETE FROM schema_version WHERE version = 2;',
    );
    await stores.providerDim.close();
    expect(await providerAliasesReady(stores)).toBe(false);
    await runMirrorInit({ stores, states: [], pageDelayMs: 0 });
    await runMirrorInit({ stores, states: [], pageDelayMs: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await providerAliasesReady(stores)).toBe(true);
    expect(await stores.providerDim.count()).toBe(2);
    for (const [market, expected] of [
      ['consumer', 'Radiate Holdings, LP'],
      ['business', 'WaveDivision Holdings, LLC'],
    ]) {
      const result = await stores.providerDim.query({
        filters: [{ column: market!, op: 'eq', value: '1' }],
        limit: 10,
        offset: 0,
      });
      expect(result.rows).toMatchObject([{ holdingcompanyname: expected }]);
    }
  });

  it('retains a committed alias checkpoint when backfill is interrupted', async () => {
    await completeSmallTables();
    const deploymentDb = await stores.deployment.raw();
    deploymentDb.exec(`
      WITH RECURSIVE ids(id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM ids WHERE id < 50001)
      INSERT INTO deployment(sid,hoconum,stateabbr,techcode,holdingcompanyname)
      SELECT CAST(id AS TEXT), '130079', 'CA', '30',
        CASE WHEN id = 50001 THEN 'Radiate Holdings, LP' ELSE 'WaveDivision Holdings, LLC' END
      FROM ids;
    `);
    const controller = new AbortController();
    const progress = vi.fn(() => controller.abort(new Error('backfill interrupted')));
    await expect(
      runMirrorInit({ stores, states: [], signal: controller.signal, log: { info: progress } }),
    ).rejects.toThrow('backfill interrupted');
    expect(await providerAliasesReady(stores)).toBe(false);
    expect(await stores.providerDim.count()).toBe(1);
    await closeForm477Stores(stores);
    stores = createForm477Stores(dir);
    const resumed = vi.fn();
    await runMirrorInit({ stores, states: [], log: { info: resumed } });
    expect(resumed).toHaveBeenCalledExactlyOnceWith(
      'Backfilled provider aliases from local deployment rows',
      { rowId: 50_001 },
    );
    expect(await providerAliasesReady(stores)).toBe(true);
    expect(await stores.providerDim.count()).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('drains small tables before a state and persists mapped rows and distinct providers', async () => {
    fetchMock
      .mockResolvedValueOnce(
        page(GEOGRAPHY_HEADER, [{ sid: 'g1', geoid: '11', type: 'state', name: 'Washington, DC' }]),
      )
      .mockResolvedValueOnce(
        page(SUMMARY_HEADER, [{ sid: 'p1', hoconum: '100', tech: 'all', d_1: '30' }]),
      )
      .mockResolvedValueOnce(
        page(DEPLOYMENT_HEADER, [
          {
            sid: 'd1',
            blockcode: '11001',
            hoconum: '100',
            stateabbr: 'DC',
            techcode: '50',
            maxaddown: '1000',
            maxadup: 'invalid',
            holdingcompanyname: 'Example',
          },
          {
            sid: 'd2',
            blockcode: '11002',
            hoconum: '100',
            stateabbr: 'DC',
            techcode: '50',
            maxadup: '10',
            holdingcompanyname: 'Example',
          },
          {
            sid: 'd3',
            blockcode: '11003',
            stateabbr: 'DC',
            techcode: '50',
            maxaddown: '25',
            maxadup: '3',
            holdingcompanyname: 'Unknown',
          },
        ]),
      )
      .mockResolvedValueOnce(
        page(AREA_HEADER, [{ sid: 'a1', type: 'county', id: '11001', has_0: '12' }]),
      );

    await expect(
      runMirrorInit({ stores, states: ['11'], appToken: 'test-token', pageDelayMs: 0 }),
    ).resolves.toEqual({ full: false, statesIngested: ['11'], statesSkipped: [] });
    expect(requests().map((url) => url.pathname)).toEqual([
      '/resource/v5vt-e7vw.csv',
      '/resource/yd9y-6jqe.csv',
      '/resource/jdr4-3q4p.csv',
      '/resource/xvwq-qtaj.csv',
    ]);
    for (const url of requests()) {
      expect(url.origin).toBe('https://opendata.fcc.gov');
      expect(url.searchParams.get('$select')).toContain(':id as sid');
      expect(url.searchParams.get('$order')).toBe(':id');
      expect(url.searchParams.get('$limit')).toBe('50000');
      expect(url.searchParams.get('$offset')).toBe('0');
      expect(url.searchParams.get('$$app_token')).toBe('test-token');
    }
    expect(requests()[2]?.searchParams.get('$where')).toBe("stateabbr='DC'");
    expect(requests()[3]?.searchParams.get('$where')).toBe(
      "type in ('state','county','cd','place') AND id >= '11' AND id < '12'",
    );
    expect(await stores.deployment.getByIds(['d1', 'd2'])).toMatchObject([
      { maxaddown: 1000, maxadup: null, providername: '', consumer: '' },
      { maxaddown: null, maxadup: 10 },
    ]);
    expect(await stores.providerDim.count()).toBe(1);
    expect(
      (
        await stores.providerDim.query({
          filters: [{ column: 'hoconum', op: 'eq', value: '100' }],
          limit: 10,
          offset: 0,
        })
      ).rows,
    ).toMatchObject([{ holdingcompanyname: 'Example' }]);
    expect(await stores.geography.getByIds(['g1'])).toMatchObject([{ name: 'Washington, DC' }]);
    expect(await stores.providerSummary.getByIds(['p1'])).toMatchObject([{ d_1: '30', d_8: '' }]);
    expect(await stores.area.getByIds(['a1'])).toMatchObject([
      { id: '11001', has_0: '12', has_1: '' },
    ]);
    expect(await listCovered(stores.deployment)).toEqual(['state:11']);
  });

  it('skips completed tables and covered states on subsequent runs', async () => {
    await runMirrorInit({ stores, states: ['11'], pageDelayMs: 0 });
    fetchMock.mockClear();
    await expect(runMirrorInit({ stores, states: ['11'], pageDelayMs: 0 })).resolves.toEqual({
      full: false,
      statesIngested: [],
      statesSkipped: ['11'],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('drains only small tables for an empty state list', async () => {
    await expect(runMirrorInit({ stores, states: [], pageDelayMs: 0 })).resolves.toEqual({
      full: false,
      statesIngested: [],
      statesSkipped: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await listCovered(stores.deployment)).toEqual([]);
    expect((await stores.geography.readState()).completedAt).toEqual(expect.any(String));
  });

  it('stores the text identity and records confirmed blanks for newly ingested rows', async () => {
    await completeSmallTables();
    fetchMock.mockResolvedValueOnce(
      page(DEPLOYMENT_HEADER, [
        { sid: 'd1', frn: '0001857952', dbaname: 'AT&T Mississippi' },
        { sid: 'd2' },
      ]),
    );
    await runMirrorInit({ stores, states: ['28'], pageDelayMs: 0 });
    expect(requests()[0]?.searchParams.get('$select')).toContain('frn,dbaname');
    expect(await stores.deployment.getByIds(['d1', 'd2'])).toMatchObject([
      { sid: 'd1', frn: '0001857952', dbaname: 'AT&T Mississippi', identity_resolved: 1 },
      { sid: 'd2', frn: null, dbaname: null, identity_resolved: 1 },
    ]);
  });

  it('rejects invalid state FIPS before HTTP or persistence', async () => {
    await expect(runMirrorInit({ stores, states: ['11', '99'] })).rejects.toThrow(
      'Unknown state FIPS "99"',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await listCovered(stores.deployment)).toEqual([]);
  });

  it('marks full coverage only after the national slice completes and skips it thereafter', async () => {
    await completeSmallTables();
    for (const fips of ALL_STATE_FIPS) await markCovered(stores.deployment, stateScope(fips));
    fetchMock.mockResolvedValueOnce(page(AREA_HEADER, [{ sid: 'n1', type: 'nation', id: '0' }]));
    await expect(runMirrorInit({ stores, states: 'full', pageDelayMs: 0 })).resolves.toEqual({
      full: true,
      statesIngested: [],
      statesSkipped: [...ALL_STATE_FIPS],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requests()[0]?.searchParams.get('$where')).toBe("type in ('cbsa','tribal','nation')");
    expect(await isCovered(stores.deployment, FULL_SCOPE)).toBe(true);
    expect(await stores.area.getByIds(['n1'])).toMatchObject([{ type: 'nation', id: '0' }]);
    fetchMock.mockClear();
    expect((await runMirrorInit({ stores, states: 'full' })).full).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['matching', JSON.stringify({ scope: 'state:11', offset: 42 }), '42'],
    ['other scope', JSON.stringify({ scope: 'state:53', offset: 42 }), '0'],
    ['invalid JSON', '{broken', '0'],
    ['wrong offset type', JSON.stringify({ scope: 'state:11', offset: '42' }), '0'],
  ])('resumes a %s deployment cursor at the appropriate offset', async (_name, cursor, offset) => {
    await completeSmallTables();
    await stores.deployment.writeState({ status: 'error', mode: 'init', cursor });
    await runMirrorInit({ stores, states: ['11'], pageDelayMs: 0 });
    expect(requests()[0]?.searchParams.get('$offset')).toBe(offset);
    expect((await stores.deployment.readState()).cursor).toBeUndefined();
    expect(await isCovered(stores.deployment, stateScope('11'))).toBe(true);
  });

  it('resumes a small table and the area store independently', async () => {
    await stores.geography.writeState({
      status: 'error',
      mode: 'init',
      cursor: JSON.stringify({ scope: 'fcc-477-geography', offset: 7 }),
    });
    await stores.area.writeState({
      status: 'error',
      mode: 'init',
      cursor: JSON.stringify({ scope: 'state:11', offset: 9 }),
    });
    await runMirrorInit({ stores, states: ['11'], pageDelayMs: 0 });
    expect(requests().map((url) => url.searchParams.get('$offset'))).toEqual(['7', '0', '0', '9']);
  });

  it.each([
    [400, 'unavailable', 'FCC Open Data returned 400'],
    [200, '<html>Temporarily unavailable</html>', 'Invalid FCC CSV header'],
  ])(
    'preserves its cursor and resumes after a second-page HTTP %s failure',
    async (status, payload, message) => {
      await completeSmallTables();
      fetchMock.mockImplementation(async () => new Response(payload, { status }));
      fetchMock.mockResolvedValueOnce(fullDeploymentPage());
      await expectIngestFailure({ stores, states: ['11'], pageDelayMs: 0 }, message);
      expect(requests()[0]?.searchParams.get('$offset')).toBe('0');
      expect(
        requests()
          .slice(1)
          .map((url) => url.searchParams.get('$offset')),
      ).toEqual(['50000', '50000', '50000', '50000']);
      expect(await stores.deployment.count()).toBe(50_000);
      expect(await stores.deployment.readState()).toMatchObject({
        status: 'error',
        cursor: JSON.stringify({ scope: 'state:11', offset: 50_000 }),
      });
      expect(await isCovered(stores.deployment, stateScope('11'))).toBe(false);
      fetchMock.mockReset();
      fetchMock.mockImplementation(async (input) => emptyPage(input));
      fetchMock.mockResolvedValueOnce(page(DEPLOYMENT_HEADER, [{ sid: 'last' }]));
      await runMirrorInit({ stores, states: ['11'], pageDelayMs: 0 });
      expect(requests()[0]?.searchParams.get('$offset')).toBe('50000');
      expect(await stores.deployment.count()).toBe(50_001);
      expect(await isCovered(stores.deployment, stateScope('11'))).toBe(true);
    },
    30_000,
  );

  it.each([
    [
      'missing row identity',
      `${DEPLOYMENT_HEADER}\n${','.repeat(13)}\n`,
      "without ':id as sid'",
      1,
    ],
    ['unexpected columns', 'blockcode\n11001\n', 'Invalid FCC CSV header', 4],
    ['malformed CSV', `${DEPLOYMENT_HEADER}\n"unterminated`, 'Malformed CSV', 4],
    ['short row', `${DEPLOYMENT_HEADER}\nd1,11001\n`, 'header width', 4],
  ])(
    'does not mark a state covered after %s',
    async (_name, text, message, attempts) => {
      await completeSmallTables();
      fetchMock.mockImplementation(async () => csv(text));
      await expectIngestFailure({ stores, states: ['11'], pageDelayMs: 0 }, message);
      expect(await stores.deployment.count()).toBe(0);
      expect(await isCovered(stores.deployment, stateScope('11'))).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(attempts);
    },
    30_000,
  );

  it('keeps deployment data but withholds coverage when the area page fails', async () => {
    await completeSmallTables();
    fetchMock.mockImplementation(async () => new Response('bad', { status: 400 }));
    fetchMock.mockResolvedValueOnce(page(DEPLOYMENT_HEADER, [{ sid: 'd1' }]));
    await expectIngestFailure({ stores, states: ['11'], pageDelayMs: 0 }, '400');
    expect(await stores.deployment.count()).toBe(1);
    expect(await isCovered(stores.deployment, stateScope('11'))).toBe(false);
    expect((await stores.area.readState()).status).toBe('error');
  }, 30_000);

  it('withholds the full marker when the national slice fails', async () => {
    await completeSmallTables();
    for (const fips of ALL_STATE_FIPS) await markCovered(stores.deployment, stateScope(fips));
    fetchMock.mockImplementation(async () => new Response('bad', { status: 400 }));
    await expectIngestFailure({ stores, states: 'full' }, '400');
    expect(await isCovered(stores.deployment, FULL_SCOPE)).toBe(false);
    expect(await listCovered(stores.deployment)).toHaveLength(ALL_STATE_FIPS.length);
  }, 30_000);

  it('stops before HTTP for an already cancelled run', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancel fixture'));
    await expect(
      runMirrorInit({ stores, states: ['11'], signal: controller.signal }),
    ).rejects.toThrow('cancel fixture');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await listCovered(stores.deployment)).toEqual([]);
  });

  it('aborts an in-flight HTTP page without advancing coverage or fetching another page', async () => {
    await completeSmallTables();
    const controller = new AbortController();
    let started!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    fetchMock.mockImplementationOnce(
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
          started();
        }),
    );
    const pending = runMirrorInit({ stores, states: ['11'], signal: controller.signal });
    const rejection = expect(pending).rejects.toThrow('cancel fixture');
    await requestStarted;
    controller.abort(new Error('cancel fixture'));
    await rejection;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await stores.deployment.count()).toBe(0);
    expect(await isCovered(stores.deployment, stateScope('11'))).toBe(false);
  });

  it('cancels during the inter-page delay while preserving the persisted resume cursor', async () => {
    await completeSmallTables();
    await Promise.all(Object.values(stores).map((store) => store.raw()));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const controller = new AbortController();
    fetchMock.mockResolvedValueOnce(fullDeploymentPage());
    const pending = runMirrorInit({ stores, states: ['11'], signal: controller.signal });
    const rejection = expect(pending).rejects.toThrow('cancel between pages');
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
    expect(await stores.deployment.count()).toBe(50_000);
    controller.abort(new Error('cancel between pages'));
    await rejection;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await stores.deployment.readState()).toMatchObject({
      status: 'error',
      cursor: JSON.stringify({ scope: 'state:11', offset: 50_000 }),
    });
    expect(await isCovered(stores.deployment, stateScope('11'))).toBe(false);
  });

  it('retries a failed page through the real retry and CSV paths before completing', async () => {
    await completeSmallTables();
    await Promise.all(Object.values(stores).map((store) => store.raw()));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fetchMock
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce(page(DEPLOYMENT_HEADER, [{ sid: 'd1' }]));
    const pending = runMirrorInit({ stores, states: ['11'], pageDelayMs: 0 });
    await vi.runAllTimersAsync();
    expect(await pending).toEqual({ full: false, statesIngested: ['11'], statesSkipped: [] });
    expect(requests().map((url) => url.pathname)).toEqual([
      '/resource/jdr4-3q4p.csv',
      '/resource/jdr4-3q4p.csv',
      '/resource/xvwq-qtaj.csv',
    ]);
    expect(await stores.deployment.count()).toBe(1);
    expect(await isCovered(stores.deployment, stateScope('11'))).toBe(true);
  });

  it('waits between full pages and drains later states with fresh offsets', async () => {
    await completeSmallTables();
    await Promise.all(Object.values(stores).map((store) => store.raw()));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fetchMock.mockResolvedValueOnce(fullDeploymentPage());
    const pending = runMirrorInit({ stores, states: ['11', '53'] });
    await vi.runAllTimersAsync();
    expect(await pending).toEqual({ full: false, statesIngested: ['11', '53'], statesSkipped: [] });
    expect(requests().map((url) => url.searchParams.get('$offset'))).toEqual([
      '0',
      '50000',
      '0',
      '0',
      '0',
    ]);
    expect(requests()[3]?.searchParams.get('$where')).toBe("stateabbr='WA'");
    expect(requests()[4]?.searchParams.get('$where')).toContain("id >= '53' AND id < '54'");
    expect(requests().every((url) => !url.searchParams.has('$$app_token'))).toBe(true);
    expect(await listCovered(stores.deployment)).toEqual(['state:11', 'state:53']);
  });
});
