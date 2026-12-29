/**
 * @fileoverview Tests for the Form 477 mirror routing and coverage gates:
 * mirror hits for covered states, silent live fallback for uncovered states,
 * full-corpus gating for cross-key aggregations, the state-prefix LIKE → range
 * rewrite, the provider-dimension query path, the per-store query ceilings, and
 * byte-identical passthrough when the mirror is absent. Stores are seeded in a
 * temp directory through the real store API with fixtures mirroring the live
 * Socrata column names.
 * @module tests/services/open-data/form477-mirror.test
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Context } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { sqliteMirrorStore } from '@cyanheads/mcp-ts-core/mirror';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { createMockContext, getEnrichment } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerConfig } from '@/config/server-config.js';
import { Form477Mirror } from '@/services/open-data/mirror/form477-mirror.js';
import { repairProviderAliases } from '@/services/open-data/mirror/provider-alias-repair.js';
import {
  type Form477Stores,
  FULL_SCOPE,
  MAX_PROVIDER_SEARCH_ROWS,
  MAX_PROVIDER_SUMMARY_ROWS,
  MAX_SCAN_ROWS,
  markCovered,
  stateScope,
} from '@/services/open-data/mirror/stores.js';
import { OpenDataService } from '@/services/open-data/open-data-service.js';

const ctx: Context = createMockContext();

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

function liveJson(rows: unknown[]): Response {
  return new Response(JSON.stringify(rows), { status: 200 });
}

function makeService(mirror?: Form477Mirror): OpenDataService {
  const serverConfig = { mirrorEnabled: Boolean(mirror), mirrorPath: 'unused' } as ServerConfig;
  return new OpenDataService(
    {} as unknown as AppConfig,
    {} as unknown as StorageService,
    serverConfig,
    mirror,
  );
}

/** Seed a mirror in a temp dir with DC (11) covered and WY (56) present but uncovered. */
async function seedMirror(dir: string): Promise<Form477Mirror> {
  const mirror = new Form477Mirror(dir);
  const { deployment, area, providerSummary, geography, providerDim } = mirror.stores;

  await deployment.applyBatch(
    [
      {
        sid: 'row-dc-1',
        blockcode: '110010001011000',
        provider_id: '80000',
        providername: 'Comcast of DC',
        holdingcompanyname: 'Comcast Corporation',
        hoconum: '130235',
        stateabbr: 'DC',
        techcode: '43',
        maxaddown: 987,
        maxadup: 35,
        consumer: '1',
        business: '0',
        identity_resolved: 1,
        frn: '0001857952',
        dbaname: 'Comcast DC',
      },
      {
        sid: 'row-dc-2',
        blockcode: '110010001011000',
        provider_id: '80001',
        providername: 'Verizon DC',
        holdingcompanyname: 'Verizon Communications Inc.',
        hoconum: '131425',
        stateabbr: 'DC',
        techcode: '50',
        maxaddown: 1000,
        maxadup: 1000,
        consumer: '1',
        business: '1',
        identity_resolved: 1,
      },
      {
        sid: 'row-wy-1',
        blockcode: '560010001011000',
        provider_id: '80002',
        providername: 'Wyoming ISP',
        holdingcompanyname: 'Wyoming Holdings',
        hoconum: '999999',
        stateabbr: 'WY',
        techcode: '70',
        maxaddown: 25,
        maxadup: 3,
        consumer: '1',
        business: '0',
        identity_resolved: 1,
      },
    ],
    [],
  );

  await area.applyBatch(
    [
      {
        sid: 'area-1',
        type: 'county',
        id: '11001',
        tech: 'acfosw',
        speed: '25',
        urban_rural: 'U',
        tribal_non: 'N',
        has_0: '10',
        has_1: '20',
        has_2: '30',
        has_3more: '40',
      },
      {
        sid: 'area-2',
        type: 'county',
        id: '12001',
        tech: 'acfosw',
        speed: '25',
        urban_rural: 'U',
        tribal_non: 'N',
        has_0: '5',
        has_1: '5',
        has_2: '5',
        has_3more: '5',
      },
      {
        sid: 'area-3',
        type: 'nation',
        id: '0',
        tech: 'acfosw',
        speed: '25',
        urban_rural: 'U',
        tribal_non: 'N',
        has_0: '100',
        has_1: '200',
        has_2: '300',
        has_3more: '400',
      },
    ],
    [],
  );

  await providerDim.applyBatch(
    [
      {
        combo: '130235|DC|43',
        hoconum: '130235',
        holdingcompanyname: 'Comcast Corporation',
        stateabbr: 'DC',
        techcode: '43',
      },
      {
        combo: '130235|MD|43',
        hoconum: '130235',
        holdingcompanyname: 'Comcast Corporation',
        stateabbr: 'MD',
        techcode: '43',
      },
      {
        combo: '130235|DC|50',
        hoconum: '130235',
        holdingcompanyname: 'Comcast Corporation',
        stateabbr: 'DC',
        techcode: '50',
      },
      {
        combo: '131425|DC|50',
        hoconum: '131425',
        holdingcompanyname: 'Verizon Communications Inc.',
        stateabbr: 'DC',
        techcode: '50',
      },
    ],
    [],
  );

  /*
   * The live table's shape: the all-technology roll-up, an overlapping
   * technology-family roll-up, and the individual technology rows both cover.
   * Summing them would report 280 at d_1 against a real national total of 100.
   */
  await providerSummary.applyBatch(
    [
      {
        sid: 'ps-1',
        hoconum: '130235',
        tech: 'all',
        d_1: '100',
        d_2: '100',
        d_3: '90',
        d_4: '80',
        d_5: '70',
        d_6: '60',
        d_7: '50',
        d_8: '40',
        u_4: '100',
        u_5: '10',
      },
      {
        sid: 'ps-2',
        hoconum: '130235',
        tech: 'cable',
        d_1: '80',
        d_2: '80',
        d_3: '70',
        d_4: '60',
        d_5: '50',
        d_6: '40',
        d_7: '30',
        d_8: '20',
      },
      {
        sid: 'ps-3',
        hoconum: '130235',
        tech: '43',
        d_1: '80',
        d_2: '80',
        d_3: '70',
        d_4: '60',
        d_5: '50',
        d_6: '40',
        d_7: '30',
        d_8: '20',
      },
      {
        sid: 'ps-4',
        hoconum: '130235',
        tech: '50',
        d_1: '20',
        d_2: '20',
        d_3: '20',
        d_4: '20',
        d_5: '20',
        d_6: '20',
        d_7: '20',
        d_8: '20',
      },
    ],
    [],
  );

  await providerSummary.writeState({ status: 'complete', completedAt: '2026-01-01T00:00:00Z' });
  await geography.applyBatch(
    [
      { sid: 'geo-1', geoid: '11001', type: 'county', name: 'District of Columbia, DC' },
      { sid: 'geo-2', geoid: '56001', type: 'county', name: 'Albany County, WY' },
      { sid: 'geo-3', geoid: '31000', type: 'cbsa', name: 'Some Metro Area' },
    ],
    [],
  );
  await geography.writeState({
    status: 'complete',
    completedAt: new Date().toISOString(),
    total: 3,
  });

  await markCovered(deployment, stateScope('11'));
  (await providerDim.raw()).exec('UPDATE provider_alias_repair SET complete = 1');
  return mirror;
}

let dir: string;
let mirror: Form477Mirror;

beforeEach(async () => {
  fetchMock.mockReset();
  dir = mkdtempSync(join(tmpdir(), 'fcc-mirror-test-'));
  mirror = await seedMirror(dir);
});

afterEach(async () => {
  await mirror.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('disabled passthrough', () => {
  it('serves live and never touches the mirror when no mirror is configured', async () => {
    const service = makeService(undefined);
    fetchMock.mockResolvedValueOnce(
      liveJson([{ blockcode: '110010001011000', hoconum: '130235', maxaddown: '987' }]),
    );
    const records = await service.getDeploymentByBlock('110010001011000', {}, ctx);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('opendata.fcc.gov');
    expect(records).toHaveLength(1);
    expect(records[0]?.maxDownloadMbps).toBe(987);
  });
});

describe('mirror-failure fallback', () => {
  it('does not fall back to live after cancellation between provider dimension pages', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    await mirror.stores.providerDim.applyBatch(
      Array.from({ length: 2001 }, (_, i) => ({
        combo: `cancel-${i}`,
        hoconum: String(900000 + i),
        holdingcompanyname: 'Cancellation Fixture',
        stateabbr: 'WA',
        techcode: '50',
      })),
      [],
    );
    const caller = new AbortController();
    const original = mirror.stores.providerDim.query.bind(mirror.stores.providerDim);
    const query = vi
      .spyOn(mirror.stores.providerDim, 'query')
      .mockImplementation(async (options) => {
        const result = await original(options);
        caller.abort(new DOMException('Cancelled', 'AbortError'));
        return result;
      });
    try {
      await expect(
        makeService(mirror).searchProviders(
          { nameSearch: 'Cancellation' },
          createMockContext({ signal: caller.signal }),
        ),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(query).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      query.mockRestore();
    }
  });
  it('drains more than 2000 provider combinations before stable company paging', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    await mirror.stores.providerDim.applyBatch(
      Array.from({ length: 2401 }, (_, i) => ({
        combo: `paging-${String(i).padStart(5, '0')}`,
        hoconum: String(900000 + Math.floor(i / 3)),
        holdingcompanyname: 'Paging Fixture',
        stateabbr: ['WA', 'OR', 'PR'][i % 3]!,
        techcode: '50',
      })),
      [],
    );
    const service = makeService(mirror);
    const first = await service.searchProviders({ nameSearch: 'Paging', limit: 200 }, ctx);
    expect(first.matched).toBe(801);
    expect(first).not.toHaveProperty('scanTruncated');
    const second = await service.searchProviders(
      { nameSearch: 'Paging', limit: 200, offset: 200 },
      ctx,
    );
    expect(second.providers[0]?.hoconum).toBe('900200');
    expect(second.providers[0]?.statesServed).toEqual(['OR', 'PR', 'WA']);
    const last = await service.searchProviders(
      { nameSearch: 'Paging', limit: 200, offset: 800 },
      ctx,
    );
    expect(last.providers.map((p) => p.hoconum)).toEqual(['900800']);
    const past = await service.searchProviders(
      { nameSearch: 'Paging', limit: 200, offset: 801 },
      ctx,
    );
    expect(past.providers).toEqual([]);
    expect(past.matched).toBe(801);
    const narrow = await service.searchProviders(
      { nameSearch: 'Paging', limit: 1, offset: 200 },
      ctx,
    );
    expect(narrow.providers).toEqual(second.providers.slice(0, 1));
  });
  it('degrades to the live API when the mirror layer throws', async () => {
    const throwing = {
      deploymentByBlock: () => Promise.reject(new Error('SQLITE_CORRUPT')),
    } as unknown as Form477Mirror;
    const service = makeService(throwing);
    fetchMock.mockResolvedValueOnce(
      liveJson([{ blockcode: '110010001011000', hoconum: '130235', maxaddown: '987' }]),
    );
    const records = await service.getDeploymentByBlock('110010001011000', {}, ctx);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(records).toHaveLength(1);
    expect(records[0]?.maxDownloadMbps).toBe(987);
  });
});

describe('deployment routing', () => {
  it('upgrades a populated prior layout and caches exact legacy rows, including blanks', async () => {
    const legacyDir = mkdtempSync(join(tmpdir(), 'fcc-legacy-'));
    const deployment = sqliteMirrorStore({
      path: join(legacyDir, 'deployment.sqlite'),
      table: 'deployment',
      primaryKey: 'sid',
      columns: {
        sid: 'TEXT',
        blockcode: 'TEXT',
        provider_id: 'TEXT',
        providername: 'TEXT',
        holdingcompanyname: 'TEXT',
        hoconum: 'TEXT',
        stateabbr: 'TEXT',
        techcode: 'TEXT',
        maxaddown: 'REAL',
        maxadup: 'REAL',
        consumer: 'TEXT',
        business: 'TEXT',
      },
      indexes: [{ columns: ['blockcode'] }],
    });
    const blockcode = '110010001011000';
    const first = { sid: 'row-1', provider_id: '76499', blockcode, techcode: '11' };
    const blank = { sid: 'row-2', provider_id: '76499', blockcode, techcode: '50' };
    await deployment.applyBatch([first, blank], []);
    const legacy = await deployment.raw();
    legacy.exec(`CREATE TABLE mirror_coverage (
      scope TEXT PRIMARY KEY NOT NULL,
      completed_at TEXT NOT NULL
    ); INSERT INTO mirror_coverage VALUES ('state:11', '2026-01-01T00:00:00Z');`);
    await deployment.close();
    const migrated = new Form477Mirror(legacyDir);
    try {
      const service = makeService(migrated);
      const ctx = createMockContext();
      fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
        expect(init.signal).toBeDefined();
        return liveJson([{ sid: 'row-2' }, { sid: 'row-1', frn: '0001857952', dbaname: 'AT&T' }]);
      });
      const rows = await service.getDeploymentByBlock(blockcode, {}, ctx);
      expect(rows).toMatchObject([
        { techCode: '11', frn: '0001857952', dbaName: 'AT&T' },
        { techCode: '50' },
      ]);
      expect(rows[1]).not.toHaveProperty('frn');
      expect(rows[1]).not.toHaveProperty('dbaName');
      const url = new URL(fetchMock.mock.calls[0]?.[0]);
      expect(url.searchParams.get('$select')).toBe(':id as sid,frn,dbaname');
      expect(url.searchParams.get('$where')).toBe(":id in ('row-1','row-2')");
      expect(getEnrichment(ctx).notice).toBeUndefined();
      await migrated.close();
      expect(await service.getDeploymentByBlock(blockcode, {}, ctx)).toEqual(rows);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      await migrated.close();
      rmSync(legacyDir, { recursive: true, force: true });
    }
  });

  it('retains local rows and retries only unresolved IDs after a later batch fails', async () => {
    const blockcode = '110010001011001';
    const rows = Array.from({ length: 101 }, (_, index) => ({
      sid: `row-${String(index).padStart(3, '0')}`,
      blockcode,
      provider_id: '76499',
    }));
    await mirror.stores.deployment.applyBatch(rows, []);
    fetchMock
      .mockResolvedValueOnce(liveJson(rows.slice(0, 100).map(({ sid }) => ({ sid }))))
      .mockResolvedValueOnce(new Response('{}', { status: 503 }));
    const ctx = createMockContext();
    const service = makeService(mirror);
    expect(await service.getDeploymentByBlock(blockcode, {}, ctx)).toHaveLength(101);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getEnrichment(ctx).notice).toContain('temporarily unavailable');
    expect(await mirror.stores.deployment.getByIds(['row-099', 'row-100'])).toMatchObject([
      { sid: 'row-099', identity_resolved: 1 },
      { sid: 'row-100', identity_resolved: null },
    ]);
    fetchMock.mockResolvedValueOnce(liveJson([{ sid: 'row-100', frn: '0012345678' }]));
    const retried = await service.getDeploymentByBlock(blockcode, {}, createMockContext());
    expect(retried).toHaveLength(101);
    expect(retried.at(-1)).toMatchObject({ frn: '0012345678' });
    const url = new URL(fetchMock.mock.calls[2]?.[0]);
    expect(url.searchParams.get('$where')).toBe(":id in ('row-100')");
  });

  it('returns confirmed identity if the local cache is read-only', async () => {
    const blockcode = '110010001011001';
    await mirror.stores.deployment.applyBatch([{ sid: 'row-old', blockcode }], []);
    const handle = await mirror.stores.deployment.raw();
    handle.exec('PRAGMA query_only = ON');
    const ctx = createMockContext();
    const warning = vi.spyOn(ctx.log, 'warning');
    fetchMock.mockResolvedValueOnce(
      liveJson([{ sid: 'row-old', frn: '0012345678', dbaname: 'Local ISP' }]),
    );
    try {
      const rows = await makeService(mirror).getDeploymentByBlock(blockcode, {}, ctx);
      expect(rows).toMatchObject([{ frn: '0012345678', dbaName: 'Local ISP' }]);
      expect(getEnrichment(ctx).notice).toBeUndefined();
      expect(warning).toHaveBeenCalledWith(
        'Could not cache FCC provider identity in the local mirror',
        expect.objectContaining({ code: 'SQLITE_READONLY' }),
      );
      expect(await mirror.stores.deployment.getByIds(['row-old'])).toMatchObject([
        { identity_resolved: null },
      ]);
    } finally {
      handle.exec('PRAGMA query_only = OFF');
    }
  });

  it('lets an unexpected cache write exception propagate', async () => {
    const blockcode = '110010001011001';
    await mirror.stores.deployment.applyBatch([{ sid: 'row-old', blockcode }], []);
    fetchMock.mockResolvedValueOnce(liveJson([{ sid: 'row-old', frn: '0012345678' }]));
    const failure = new TypeError('Broken cache write');
    const save = vi.spyOn(mirror, 'saveDeploymentIdentity').mockRejectedValueOnce(failure);
    const ctx = createMockContext();
    try {
      await expect(makeService(mirror).getDeploymentByBlock(blockcode, {}, ctx)).rejects.toBe(
        failure,
      );
      expect(getEnrichment(ctx).notice).toBeUndefined();
    } finally {
      save.mockRestore();
    }
  });

  it('returns local results when the shared identity deadline expires', async () => {
    const blockcode = '110010001011001';
    await mirror.stores.deployment.applyBatch([{ sid: 'row-old', blockcode }], []);
    const budget = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(budget.signal);
    try {
      fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
        budget.abort(new DOMException('Identity deadline', 'TimeoutError'));
        init.signal?.throwIfAborted();
      });
      const ctx = createMockContext();
      expect(await makeService(mirror).getDeploymentByBlock(blockcode, {}, ctx)).toHaveLength(1);
      expect(timeout).toHaveBeenCalledWith(10_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getEnrichment(ctx).notice).toContain('temporarily unavailable');
      expect(await mirror.stores.deployment.getByIds(['row-old'])).toMatchObject([
        { identity_resolved: null },
      ]);
    } finally {
      timeout.mockRestore();
    }
  });

  it('propagates cancellation during a legacy lookup without persisting a result', async () => {
    const blockcode = '110010001011001';
    await mirror.stores.deployment.applyBatch([{ sid: 'row-old', blockcode }], []);
    const caller = new AbortController();
    const reason = new DOMException('Cancelled by caller', 'AbortError');
    fetchMock.mockImplementationOnce(async () => {
      caller.abort(reason);
      return liveJson([{ sid: 'row-old', frn: '0012345678' }]);
    });
    const ctx = createMockContext({ signal: caller.signal });
    await expect(makeService(mirror).getDeploymentByBlock(blockcode, {}, ctx)).rejects.toBe(reason);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getEnrichment(ctx).notice).toBeUndefined();
    expect(await mirror.stores.deployment.getByIds(['row-old'])).toMatchObject([
      { identity_resolved: null },
    ]);
  });

  it('serves a covered state from the mirror without a live call', async () => {
    const service = makeService(mirror);
    const records = await service.getDeploymentByBlock('110010001011000', {}, ctx);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(records).toHaveLength(2);
    const comcast = records.find((r) => r.hoconum === '130235');
    expect(comcast).toMatchObject({ frn: '0001857952', dbaName: 'Comcast DC' });
    const verizon = records.find((r) => r.hoconum === '131425');
    expect(verizon).not.toHaveProperty('frn');
    expect(verizon).not.toHaveProperty('dbaName');
    expect(comcast).toMatchObject({
      blockFips: '110010001011000',
      providerName: 'Comcast of DC',
      holdingCompanyName: 'Comcast Corporation',
      stateAbbr: 'DC',
      techCode: '43',
      maxDownloadMbps: 987,
      maxUploadMbps: 35,
      consumer: true,
      business: false,
    });
  });

  it('applies tech, numeric speed, and consumer filters on the mirror path', async () => {
    const service = makeService(mirror);
    const fast = await service.getDeploymentByBlock('110010001011000', { minSpeedDown: 990 }, ctx);
    expect(fast).toHaveLength(1);
    expect(fast[0]?.techCode).toBe('50');

    const cable = await service.getDeploymentByBlock('110010001011000', { techCodes: ['43'] }, ctx);
    expect(cable).toHaveLength(1);
    expect(cable[0]?.hoconum).toBe('130235');

    const business = await service.getDeploymentByBlock(
      '110010001011000',
      { consumer: false },
      ctx,
    );
    expect(business).toHaveLength(1);
    expect(business[0]?.techCode).toBe('50');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to the live API for an uncovered state even when rows exist locally', async () => {
    const service = makeService(mirror);
    fetchMock.mockResolvedValueOnce(liveJson([]));
    const records = await service.getDeploymentByBlock('560010001011000', {}, ctx);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(records).toHaveLength(0);
  });

  it('falls back to live for a partially covered multi-state batch and serves locally once all states are covered', async () => {
    const service = makeService(mirror);
    const blocks = ['110010001011000', '560010001011000'];
    fetchMock.mockResolvedValueOnce(
      liveJson([
        {
          blockcode: '560010001011000',
          provider_id: '80002',
          providername: 'Wyoming ISP',
          holdingcompanyname: 'Wyoming Holdings',
          hoconum: '999999',
          stateabbr: 'WY',
          techcode: '70',
          maxaddown: '25',
          maxadup: '3',
          consumer: '1',
          business: '0',
        },
      ]),
    );
    const liveRecords = await service.getDeploymentByBlock(blocks, {}, ctx);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get('$where')).toBe(
      "blockcode in ('110010001011000','560010001011000')",
    );
    expect(liveRecords).toHaveLength(1);

    await markCovered(mirror.stores.deployment, stateScope('56'));
    fetchMock.mockClear();
    const filedBlocks = new Set<string>();
    const mirrored = await service.getDeploymentByBlock(
      ['560010001011000', '110010001011000'],
      { filedBlocks },
      ctx,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect([...filedBlocks].sort()).toEqual(['110010001011000', '560010001011000']);
    // Respects requested block order (56 before 11), then hoconum ascending
    expect(mirrored.map((r) => [r.blockFips, r.hoconum])).toEqual([
      ['560010001011000', '999999'],
      ['110010001011000', '130235'],
      ['110010001011000', '131425'],
    ]);
  });

  it('runs fillLegacyDeploymentIdentity only on post-filter surviving mirrored rows', async () => {
    const blockcode = '110010001011009';
    await mirror.stores.deployment.applyBatch(
      [
        {
          sid: 'legacy-fiber',
          blockcode,
          provider_id: '76499',
          providername: 'Fiber Co',
          holdingcompanyname: 'Fiber Holdings',
          hoconum: '130100',
          stateabbr: 'DC',
          techcode: '50',
          maxaddown: 1000,
          maxadup: 1000,
          consumer: '1',
          business: '1',
        },
        {
          sid: 'legacy-sat',
          blockcode,
          provider_id: '76500',
          providername: 'Sat Co',
          holdingcompanyname: 'Sat Holdings',
          hoconum: '130200',
          stateabbr: 'DC',
          techcode: '60',
          maxaddown: 25,
          maxadup: 3,
          consumer: '1',
          business: '0',
        },
      ],
      [],
    );

    // Filter excludes every row: backfill must NOT run, filedBlocks still records the block
    const emptyFiled = new Set<string>();
    const emptyCtx = createMockContext();
    const none = await makeService(mirror).getDeploymentByBlock(
      blockcode,
      { techCodes: ['90'], filedBlocks: emptyFiled },
      emptyCtx,
    );
    expect(none).toEqual([]);
    expect(emptyFiled.has(blockcode)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getEnrichment(emptyCtx).notice).toBeUndefined();

    // Filter keeps only legacy-fiber: backfill must query ONLY legacy-fiber, never legacy-sat
    fetchMock.mockResolvedValueOnce(
      liveJson([{ sid: 'legacy-fiber', frn: '0009998887', dbaname: 'Fiber DBA' }]),
    );
    const partialFiled = new Set<string>();
    const fiber = await makeService(mirror).getDeploymentByBlock(
      blockcode,
      { techCodes: ['50'], filedBlocks: partialFiled },
      createMockContext(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get('$where')).toBe(
      ":id in ('legacy-fiber')",
    );
    expect(partialFiled.has(blockcode)).toBe(true);
    expect(fiber).toMatchObject([{ techCode: '50', frn: '0009998887', dbaName: 'Fiber DBA' }]);
    expect(await mirror.stores.deployment.getByIds(['legacy-fiber', 'legacy-sat'])).toMatchObject([
      { sid: 'legacy-fiber', identity_resolved: 1 },
      { sid: 'legacy-sat', identity_resolved: null },
    ]);
  });

  it('matches live and mirror outputs identically including duplicate-key dbaName sorting', async () => {
    const dcDupBlock = '110010010012023';
    const rawLiveFixture = [
      {
        blockcode: dcDupBlock,
        provider_id: '78364',
        frn: '0003721396',
        providername: 'US LEC LLC',
        dbaname: 'US LEC of Virginia, LLC',
        holdingcompanyname: 'Windstream Holdings, Inc.',
        hoconum: '131413',
        stateabbr: 'DC',
        techcode: '11',
        consumer: '0',
        maxaddown: '0',
        maxadup: '0',
        business: '1',
      },
      {
        blockcode: dcDupBlock,
        provider_id: '78364',
        frn: '0003721396',
        providername: 'US LEC LLC',
        dbaname: 'PAETEC Business Services',
        holdingcompanyname: 'Windstream Holdings, Inc.',
        hoconum: '131413',
        stateabbr: 'DC',
        techcode: '11',
        consumer: '0',
        maxaddown: '0',
        maxadup: '0',
        business: '1',
      },
      {
        blockcode: '110010001011000',
        provider_id: '80001',
        providername: 'Verizon DC',
        holdingcompanyname: 'Verizon Communications Inc.',
        hoconum: '131425',
        stateabbr: 'DC',
        techcode: '50',
        maxaddown: '1000',
        maxadup: '1000',
        consumer: '1',
        business: '1',
      },
      {
        blockcode: '110010001011000',
        provider_id: '80000',
        frn: '0001857952',
        dbaname: 'Comcast DC',
        providername: 'Comcast of DC',
        holdingcompanyname: 'Comcast Corporation',
        hoconum: '130235',
        stateabbr: 'DC',
        techcode: '43',
        maxaddown: '987',
        maxadup: '35',
        consumer: '1',
        business: '0',
      },
    ];

    // Insert the DC duplicate-key rows into the mirror in opposite order
    await mirror.stores.deployment.applyBatch(
      [
        {
          sid: 'dc-dup-1',
          blockcode: dcDupBlock,
          provider_id: '78364',
          frn: '0003721396',
          providername: 'US LEC LLC',
          dbaname: 'US LEC of Virginia, LLC',
          holdingcompanyname: 'Windstream Holdings, Inc.',
          hoconum: '131413',
          stateabbr: 'DC',
          techcode: '11',
          consumer: '0',
          maxaddown: 0,
          maxadup: 0,
          business: '1',
          identity_resolved: 1,
        },
        {
          sid: 'dc-dup-2',
          blockcode: dcDupBlock,
          provider_id: '78364',
          frn: '0003721396',
          providername: 'US LEC LLC',
          dbaname: 'PAETEC Business Services',
          holdingcompanyname: 'Windstream Holdings, Inc.',
          hoconum: '131413',
          stateabbr: 'DC',
          techcode: '11',
          consumer: '0',
          maxaddown: 0,
          maxadup: 0,
          business: '1',
          identity_resolved: 1,
        },
      ],
      [],
    );

    const blocks = [dcDupBlock, '110010001011000', '110019999999999'];
    const mirrorService = makeService(mirror);
    const liveService = makeService(undefined);

    for (const filter of [
      {},
      { techCodes: ['11', '50'] },
      { minSpeedDown: 990 },
      { consumer: false },
      { consumer: true },
    ]) {
      fetchMock.mockResolvedValueOnce(liveJson(rawLiveFixture));
      const liveFiled = new Set<string>();
      const mirrorFiled = new Set<string>();
      const liveRes = await liveService.getDeploymentByBlock(
        blocks,
        { ...filter, filedBlocks: liveFiled },
        ctx,
      );
      const mirrorRes = await mirrorService.getDeploymentByBlock(
        blocks,
        { ...filter, filedBlocks: mirrorFiled },
        ctx,
      );
      expect(mirrorRes).toEqual(liveRes);
      expect([...mirrorFiled].sort()).toEqual([...liveFiled].sort());
    }
  });
});

describe('area routing', () => {
  it('bypasses populated June 2021 area reads for an earlier filing', async () => {
    const service = makeService(mirror);
    const filters = { geographyType: 'county', techFilter: 'acfosw', speedDown: '25' };
    const query = { ...filters, geographyId: '11001' };
    await expect(service.getAreaSegments(query, ctx)).resolves.toMatchObject([
      { population: { total: 100 } },
    ]);
    await expect(
      service.getAreaSegments({ ...query, asOfDate: '2021-06-30' }, ctx),
    ).resolves.toMatchObject([{ population: { total: 100 } }]);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockImplementation((url: string) => {
      expect(new URL(url).pathname).toBe('/resource/xv2f-wqqz.json');
      return Promise.resolve(liveJson([{ id: '11001', has_0: '123', has_1: '456' }]));
    });
    const historical = { ...filters, asOfDate: '2016-12-31' as const };
    await expect(
      service.getAreaSegments({ ...historical, geographyId: '11001' }, ctx),
    ).resolves.toMatchObject([{ population: { total: 579 } }]);
    await expect(
      service.getAreaStatsBatch({ ...historical, geographyIds: ['11001'] }, ctx),
    ).resolves.toMatchObject([{ id: '11001', total: 579 }]);
    await expect(
      service.getAreaStatsByType({ ...historical, stateFipsPrefix: '11' }, ctx),
    ).resolves.toMatchObject({ stats: [{ id: '11001', total: 579 }], scanTruncated: false });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    fetchMock.mockResolvedValueOnce(new Response('Forbidden', { status: 403 }));
    await expect(
      service.getAreaSegments({ ...historical, geographyId: '11001' }, ctx),
    ).rejects.toBeInstanceOf(McpError);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('serves covered-state area segments from the mirror', async () => {
    const service = makeService(mirror);
    const segments = await service.getAreaSegments(
      { geographyType: 'county', geographyId: '11001', techFilter: 'acfosw', speedDown: '25' },
      ctx,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(segments).toHaveLength(1);
    expect(segments[0]?.population).toEqual({
      noCoverage: 10,
      oneProvider: 20,
      twoProviders: 30,
      threeOrMore: 40,
      total: 100,
    });
  });

  it('requires the full-corpus marker for geography types without an embedded state', async () => {
    const service = makeService(mirror);
    fetchMock.mockResolvedValueOnce(liveJson([]));
    await service.getAreaSegments(
      { geographyType: 'nation', techFilter: 'acfosw', speedDown: '25' },
      ctx,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    fetchMock.mockClear();
    const segments = await service.getAreaSegments(
      { geographyType: 'nation', techFilter: 'acfosw', speedDown: '25' },
      ctx,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(segments[0]?.population.total).toBe(1000);
  });

  it('falls back for a batch when any requested id is in an uncovered state', async () => {
    const service = makeService(mirror);
    fetchMock.mockResolvedValueOnce(liveJson([]));
    await service.getAreaStatsBatch(
      {
        geographyType: 'county',
        geographyIds: ['11001', '12001'],
        techFilter: 'acfosw',
        speedDown: '25',
      },
      ctx,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockClear();
    const stats = await service.getAreaStatsBatch(
      { geographyType: 'county', geographyIds: ['11001'], techFilter: 'acfosw', speedDown: '25' },
      ctx,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(stats).toHaveLength(1);
    expect(stats[0]?.total).toBe(100);
  });

  it('rewrites the state-prefix LIKE as a range and scopes results to the state', async () => {
    const service = makeService(mirror);
    const { stats, scanTruncated } = await service.getAreaStatsByType(
      { geographyType: 'county', techFilter: 'acfosw', speedDown: '25', stateFipsPrefix: '11' },
      ctx,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(stats.map((s) => s.id)).toEqual(['11001']); // 12001 excluded by the [gte, lt) range
    expect(scanTruncated).toBe(false);
  });

  it('uses the same filing-year CBSA membership filter for live and full mirror rows', async () => {
    const rows = [
      { id: '27140', title: 'Jackson, MS', noCoverage: '11' },
      { id: '32820', title: 'Memphis, TN-MS-AR', noCoverage: '12' },
      { id: '28940', title: 'Knoxville, TN', noCoverage: '100' },
      { id: '28140', title: 'Kansas City, MO-KS', noCoverage: '101' },
      { id: '38900', title: 'Portland-Vancouver-Hillsboro, OR-WA', noCoverage: '13' },
      { id: '42660', title: 'Seattle-Tacoma-Bellevue, WA', noCoverage: '14' },
      { id: '44060', title: 'Spokane-Spokane Valley, WA', noCoverage: '15' },
    ];
    const areaRows = rows.map(({ id, noCoverage }) => ({
      sid: `cbsa-${id}`,
      type: 'cbsa',
      id,
      tech: 'acfow',
      speed: '25',
      urban_rural: 'R',
      tribal_non: 'N',
      has_0: noCoverage,
      has_1: '200',
      has_2: '0',
      has_3more: '0',
    }));
    await mirror.stores.area.applyBatch(areaRows, []);

    const filingYear = vi.fn((url: URL) => {
      if (url.pathname.includes('v5vt-e7vw')) {
        return liveJson(rows.map(({ id, title }) => ({ geoid: id, name: title })));
      }
      return liveJson(areaRows);
    });
    fetchMock.mockImplementation(async (input: string) => filingYear(new URL(input)));
    const service = makeService(mirror);
    const options = { geographyType: 'cbsa', techFilter: 'acfow', speedDown: '25' };
    const live = await service.getAreaStatsByType({ ...options, cbsaState: 'MS' }, ctx);
    expect(live.stats.map(({ id }) => id)).toEqual(['27140', '32820']);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    fetchMock.mockClear();
    const full = await service.getAreaStatsByType({ ...options, cbsaState: 'WA' }, ctx);
    expect(full.stats.map(({ id }) => id)).toEqual(['38900', '42660', '44060']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const lookup = new URL(fetchMock.mock.calls[0]![0]);
    expect(lookup.pathname).toContain('v5vt-e7vw');
    expect(lookup.searchParams.get('$where')).toContain("year='2021'");
  });

  it('reports the full match count when a row budget truncates a type-wide scan', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    const scan = await mirror.areaStatsByType({
      geographyType: 'county',
      techFilter: 'acfosw',
      speedDown: '25',
      maxRows: 1,
    });
    // Two county rows match (11001, 12001); a one-row budget must still say so.
    expect(scan?.rows).toHaveLength(1);
    expect(scan?.total).toBe(2);
  });

  it('requires full coverage for a type-wide scan without a state prefix', async () => {
    const service = makeService(mirror);
    fetchMock.mockResolvedValueOnce(liveJson([]));
    await service.getAreaStatsByType(
      { geographyType: 'county', techFilter: 'acfosw', speedDown: '25' },
      ctx,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('serves tribal areaStatsByType under full coverage (characterization for #81)', async () => {
    await mirror.stores.area.applyBatch(
      [
        {
          sid: 'tribal-navajo-rn',
          type: 'tribal',
          id: '2430R',
          tech: 'acfow',
          speed: '25',
          urban_rural: 'R',
          tribal_non: 'N',
          has_0: '259',
          has_1: '67',
          has_2: '0',
          has_3more: '0',
        },
        {
          sid: 'tribal-navajo-rt',
          type: 'tribal',
          id: '2430R',
          tech: 'acfow',
          speed: '25',
          urban_rural: 'R',
          tribal_non: 'T',
          has_0: '94627',
          has_1: '38085',
          has_2: '0',
          has_3more: '0',
        },
      ],
      [],
    );
    await markCovered(mirror.stores.deployment, FULL_SCOPE);

    const service = makeService(mirror);
    const result = await service.getAreaStatsByType(
      { geographyType: 'tribal', techFilter: 'acfow', speedDown: '25', urbanRuralFilter: 'R' },
      ctx,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.stats).toEqual([
      {
        id: '2430R',
        noCoverage: 94886,
        oneProvider: 38152,
        twoProviders: 0,
        threeOrMore: 0,
        total: 133038,
      },
    ]);
  });

  it('pushes tribalFilter into mirror areaStatsByType (#80)', async () => {
    await mirror.stores.area.applyBatch(
      [
        {
          sid: 'apache-rt',
          type: 'county',
          id: '04001',
          tech: 'acfow',
          speed: '25',
          urban_rural: 'R',
          tribal_non: 'T',
          has_0: '29833',
          has_1: '15270',
          has_2: '0',
          has_3more: '0',
        },
        {
          sid: 'apache-rn',
          type: 'county',
          id: '04001',
          tech: 'acfow',
          speed: '25',
          urban_rural: 'R',
          tribal_non: 'N',
          has_0: '7385',
          has_1: '2091',
          has_2: '45',
          has_3more: '0',
        },
      ],
      [],
    );
    await markCovered(mirror.stores.deployment, stateScope('04'));

    const service = makeService(mirror);
    const result = await service.getAreaStatsByType(
      {
        geographyType: 'county',
        techFilter: 'acfow',
        speedDown: '25',
        urbanRuralFilter: 'all',
        tribalFilter: 'T',
        stateFipsPrefix: '04',
      },
      ctx,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.stats).toEqual([
      {
        id: '04001',
        noCoverage: 29833,
        oneProvider: 15270,
        twoProviders: 0,
        threeOrMore: 0,
        total: 45103,
      },
    ]);
  });

  it('matches live and mirror results for getAreaStatsBatch segment filtering and empty-segment IDs (#80)', async () => {
    const rows = [
      {
        sid: 'az-04001-rn',
        type: 'county',
        id: '04001',
        tech: 'acfow',
        speed: '25',
        urban_rural: 'R',
        tribal_non: 'N',
        has_0: '7385',
        has_1: '2091',
        has_2: '45',
        has_3more: '0',
      },
      {
        sid: 'az-04001-rt',
        type: 'county',
        id: '04001',
        tech: 'acfow',
        speed: '25',
        urban_rural: 'R',
        tribal_non: 'T',
        has_0: '29833',
        has_1: '15270',
        has_2: '0',
        has_3more: '0',
      },
      {
        sid: 'az-04001-un',
        type: 'county',
        id: '04001',
        tech: 'acfow',
        speed: '25',
        urban_rural: 'U',
        tribal_non: 'N',
        has_0: '7040',
        has_1: '1299',
        has_2: '9',
        has_3more: '0',
      },
      {
        sid: 'az-04001-ut',
        type: 'county',
        id: '04001',
        tech: 'acfow',
        speed: '25',
        urban_rural: 'U',
        tribal_non: 'T',
        has_0: '2264',
        has_1: '6639',
        has_2: '0',
        has_3more: '0',
      },
      {
        sid: 'az-04003-rn',
        type: 'county',
        id: '04003',
        tech: 'acfow',
        speed: '25',
        urban_rural: 'R',
        tribal_non: 'N',
        has_0: '1200',
        has_1: '3400',
        has_2: '500',
        has_3more: '100',
      },
    ];
    await mirror.stores.area.applyBatch(rows, []);
    await markCovered(mirror.stores.deployment, stateScope('04'));

    const query = {
      geographyType: 'county',
      geographyIds: ['04001', '04003', '04999'],
      techFilter: 'acfow',
      speedDown: '25',
      tribalFilter: 'T' as const,
    };

    const mirrorResult = await makeService(mirror).getAreaStatsBatch(query, ctx);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(liveJson(rows));
    const liveResult = await makeService(undefined).getAreaStatsBatch(query, ctx);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(mirrorResult).toEqual(liveResult);
    expect(mirrorResult).toEqual([
      {
        id: '04001',
        type: 'county',
        tech: 'acfow',
        speed: '25',
        noCoverage: 32097,
        oneProvider: 21909,
        twoProviders: 0,
        threeOrMore: 0,
        total: 54006,
      },
      {
        id: '04003',
        type: 'county',
        tech: 'acfow',
        speed: '25',
        noCoverage: 0,
        oneProvider: 0,
        twoProviders: 0,
        threeOrMore: 0,
        total: 0,
      },
    ]);
  });

  it('requires full coverage for tribal areaStatsByType and matches live results once full (#81)', async () => {
    const tribalRows = [
      {
        sid: 'tr-2430R-rt',
        type: 'tribal',
        id: '2430R',
        tech: 'acfow',
        speed: '25',
        urban_rural: 'R',
        tribal_non: 'T',
        has_0: '94627',
        has_1: '38085',
        has_2: '0',
        has_3more: '0',
      },
      {
        sid: 'tr-2430R-ut',
        type: 'tribal',
        id: '2430R',
        tech: 'acfow',
        speed: '25',
        urban_rural: 'U',
        tribal_non: 'T',
        has_0: '6356',
        has_1: '17754',
        has_2: '2494',
        has_3more: '0',
      },
    ];
    await mirror.stores.area.applyBatch(tribalRows, []);

    const query = {
      geographyType: 'tribal',
      techFilter: 'acfow',
      speedDown: '25',
      urbanRuralFilter: 'all' as const,
      tribalFilter: 'T' as const,
    };

    // Partial coverage declines and falls back to live
    fetchMock.mockResolvedValueOnce(liveJson(tribalRows));
    const liveResult = await makeService(mirror).getAreaStatsByType(query, ctx);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Full coverage serves from mirror with identical output
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    fetchMock.mockClear();
    const mirrorResult = await makeService(mirror).getAreaStatsByType(query, ctx);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mirrorResult).toEqual(liveResult);
  });
});

describe('provider aggregations (full-corpus gate)', () => {
  it('lists all five Pontotoc residential fiber companies and keeps their national footprints', async () => {
    const companies = [
      ['130077', 'AT&T Inc.'],
      ['130137', 'Block Communications, Inc.'],
      ['140030', 'Fail Telecommunication Corporation'],
      ['430063', 'North East Fiber LLC'],
      ['430086', 'Tombigbee Fiber, LLC'],
    ] as const;
    const rows = companies.map(([hoconum, holdingcompanyname], i) => ({
      sid: `county-${i}`,
      hoconum,
      holdingcompanyname,
      blockcode: '281159503002055',
      stateabbr: 'MS',
      techcode: '50',
      consumer: '1',
      business: '0',
    }));
    await mirror.stores.deployment.applyBatch(
      [
        ...rows,
        { ...rows[0]!, sid: 'duplicate' },
        {
          ...rows[0]!,
          sid: 'out-of-state',
          blockcode: '530330001001001',
          stateabbr: 'WA',
          techcode: '70',
        },
        { ...rows[0]!, sid: 'business-only', hoconum: '991111', consumer: '0', business: '1' },
        { ...rows[0]!, sid: 'consumer-cable', hoconum: '991111', techcode: '43' },
        { ...rows[0]!, sid: 'next-county', hoconum: '992222', blockcode: '281169503002055' },
      ],
      [],
    );
    (await mirror.stores.providerDim.raw()).exec('UPDATE provider_alias_repair SET complete = 0');
    await repairProviderAliases(mirror.stores);
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    const service = makeService(mirror);
    const options = { countyFips: '28115', market: 'consumer', techCodes: ['50'] } as const;
    const filters = { ...options, techCodes: [...options.techCodes] };
    const result = await service.searchProviders(filters, ctx);
    expect(result).not.toHaveProperty('scanTruncated');
    expect(result.providers.map((p) => [p.hoconum, p.holdingCompanyName])).toEqual(companies);
    expect(result.providers[0]).toMatchObject({
      statesServed: ['MS', 'WA'],
      techCodes: ['50', '70'],
    });
    const page = await service.searchProviders({ ...filters, offset: 4, limit: 2 }, ctx);
    expect(page.matched).toBe(5);
    expect(page.providers.map((p) => p.hoconum)).toEqual(['430086']);
    const exhausted = await service.searchProviders({ ...filters, offset: 5 }, ctx);
    expect(exhausted.providers).toEqual([]);
    const business = await service.searchProviders(
      { state: 'MS', market: 'business', techCodes: ['50'] },
      ctx,
    );
    expect(business.providers.map((p) => p.hoconum)).toEqual(['991111']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses case-insensitive literal name fragments including punctuation on a complete mirror', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    await mirror.stores.providerDim.applyBatch(
      [
        {
          combo: 'literal-1',
          hoconum: '900001',
          holdingcompanyname: 'AT&T',
          stateabbr: 'DC',
          techcode: '50',
        },
        {
          combo: 'literal-2',
          hoconum: '900002',
          holdingcompanyname: 'SBC_wireless 100%',
          stateabbr: 'DC',
          techcode: '50',
        },
      ],
      [],
    );
    const service = makeService(mirror);
    for (const [nameSearch, hoconum] of [
      ['mcast', '130235'],
      ['AT&t', '900001'],
      ['_', '900002'],
      ['%', '900002'],
    ] as const) {
      const result = await service.searchProviders({ nameSearch }, ctx);
      expect(result.providers.map((p) => p.hoconum)).toEqual([hoconum]);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('folds accents, curly quotes, dashes, and whitespace on both providerDim and county mirror searches', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    await mirror.stores.deployment.applyBatch(
      [
        {
          sid: 'fold-dep-1',
          blockcode: '110010001011000',
          provider_id: '91001',
          providername: 'América Móvil',
          holdingcompanyname: 'América Móvil',
          hoconum: '170001',
          stateabbr: 'DC',
          techcode: '50',
          maxaddown: 100,
          maxadup: 100,
          consumer: '1',
          business: '0',
          identity_resolved: 1,
        },
        {
          sid: 'fold-dep-2',
          blockcode: '110010001011000',
          provider_id: '91002',
          providername: "Burke's Garden Telephone Co., Inc.",
          holdingcompanyname: "Burke's Garden Telephone Co., Inc.",
          hoconum: '130178',
          stateabbr: 'DC',
          techcode: '50',
          maxaddown: 100,
          maxadup: 100,
          consumer: '1',
          business: '0',
          identity_resolved: 1,
        },
        {
          sid: 'fold-dep-3',
          blockcode: '110010001011000',
          provider_id: '91003',
          providername: 'Winston-Salem Fiber',
          holdingcompanyname: 'Winston-Salem Fiber',
          hoconum: '910003',
          stateabbr: 'DC',
          techcode: '50',
          maxaddown: 100,
          maxadup: 100,
          consumer: '1',
          business: '0',
          identity_resolved: 1,
        },
      ],
      [],
    );
    await mirror.stores.providerDim.applyBatch(
      [
        {
          combo: '170001|DC|50',
          hoconum: '170001',
          holdingcompanyname: 'América Móvil',
          stateabbr: 'DC',
          techcode: '50',
        },
        {
          combo: '130178|DC|50',
          hoconum: '130178',
          holdingcompanyname: "Burke's Garden Telephone Co., Inc.",
          stateabbr: 'DC',
          techcode: '50',
        },
        {
          combo: '910003|DC|50',
          hoconum: '910003',
          holdingcompanyname: 'Winston-Salem Fiber',
          stateabbr: 'DC',
          techcode: '50',
        },
      ],
      [],
    );
    const service = makeService(mirror);
    const cases = [
      ['America Movil', '170001', 'América Móvil'],
      ['América Móvil', '170001', 'América Móvil'],
      ['Burke\u2019s Garden', '130178', "Burke's Garden Telephone Co., Inc."],
      ["Burke's  Garden", '130178', "Burke's Garden Telephone Co., Inc."],
      ['Winston\u2013Salem', '910003', 'Winston-Salem Fiber'],
    ] as const;
    for (const [nameSearch, hoconum, filedName] of cases) {
      const dimResult = await service.searchProviders({ nameSearch }, ctx);
      expect(dimResult.providers.map((p) => [p.hoconum, p.holdingCompanyName])).toEqual([
        [hoconum, filedName],
      ]);
      const countyResult = await service.searchProviders({ nameSearch, countyFips: '11001' }, ctx);
      expect(countyResult.providers.map((p) => [p.hoconum, p.holdingCompanyName])).toEqual([
        [hoconum, filedName],
      ]);
    }
    // Preserves outer space around text (not trimmed): " Comcast" does not match "Comcast Corporation"
    const padded = await service.searchProviders({ nameSearch: ' Comcast' }, ctx);
    expect(padded.providers).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('uses the index under partial coverage and while alias repair is pending', async () => {
    const service = makeService(mirror);
    const result = await service.searchProviders({ nameSearch: 'Comcast' }, ctx);
    expect(result.providers.map((p) => p.hoconum)).toEqual(['130317']);
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    (await mirror.stores.providerDim.raw()).exec('UPDATE provider_alias_repair SET complete = 0');
    const legacy = await service.searchProviders({ nameSearch: 'WaveDivision' }, ctx);
    expect(legacy.providers).toMatchObject([
      { hoconum: '130079', holdingCompanyName: 'WaveDivision Holdings, LLC' },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([
    'UPDATE provider_alias_repair SET complete = 0',
    'DELETE FROM provider_alias_repair',
    'DELETE FROM provider_dim',
  ])('declines incomplete provider data under a full deployment marker (%s)', async (sql) => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    (await mirror.stores.providerDim.raw()).exec(sql);
    const service = makeService(mirror);
    expect((await service.searchProviders({ state: 'VA' }, ctx)).matched).toBe(120);
    const county = await service.searchProviders({ countyFips: '51041' }, ctx);
    expect(county.matched).toBe(20);
    expect(county.providers[0]?.statesServed).toContain('VA');
    expect(await mirror.providerFootprints(['130235'])).toBeUndefined();
    expect(await mirror.providerSummary('130235')).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('serves searchProviders from the provider dimension under the full marker', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    const service = makeService(mirror);
    const result = await service.searchProviders({ nameSearch: 'comcast' }, ctx);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.providers).toHaveLength(1);
    expect(result.providers[0]).toEqual({
      hoconum: '130235',
      holdingCompanyName: 'Comcast Corporation',
      statesServed: ['DC', 'MD'],
      techCodes: ['43', '50'],
    });
    expect(result.matched).toBe(1);
    expect(result).not.toHaveProperty('scanTruncated');
  });

  it('filters the dimension by state and tech', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    const service = makeService(mirror);
    const { providers } = await service.searchProviders({ state: 'DC', techCodes: ['50'] }, ctx);
    expect(providers.map((p) => p.hoconum).sort()).toEqual(['130235', '131425']);
  });

  it('reports each match’s whole footprint rather than the slice the filters selected', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    const service = makeService(mirror);
    const { providers } = await service.searchProviders({ state: 'DC', techCodes: ['50'] }, ctx);
    // Comcast is here for its DC fiber row, but it also files cable in MD — the
    // filters choose which companies come back, not what is true of them.
    const comcast = providers.find((p) => p.hoconum === '130235');
    expect(comcast?.statesServed).toEqual(['DC', 'MD']);
    expect(comcast?.techCodes).toEqual(['43', '50']);
  });

  it('serves provider footprints from the dimension under the full marker', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    // Every requested hoconum gets an entry — one absent from the corpus comes
    // back empty rather than missing, so no company is left unresolved.
    await expect(mirror.providerFootprints(['130235', '000000'])).resolves.toEqual(
      new Map([
        ['130235', { states: ['DC', 'MD'], techs: ['43', '50'] }],
        ['000000', { states: [], techs: [] }],
      ]),
    );
  });

  it('declines provider footprints under partial coverage', async () => {
    await expect(mirror.providerFootprints(['130235'])).resolves.toBeUndefined();
  });

  it('serves getProviderSummary from the mirror under the full marker', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    const service = makeService(mirror);
    const summary = await service.getProviderSummary('130235', ctx);
    expect(fetchMock).not.toHaveBeenCalled();
    // Roll-up rows excluded from the codes, and the population read off the
    // all-technology row rather than summed across the four seeded rows.
    expect(summary).toEqual({
      hoconum: '130235',
      holdingCompanyName: 'Comcast Corporation',
      techCodes: ['43', '50'],
      speedTierPopulation: {
        d_1: 100,
        d_2: 100,
        d_3: 90,
        d_4: 80,
        d_5: 70,
        d_6: 60,
        d_7: 50,
        d_8: 40,
      },
      uploadSpeedTierPopulation: { u_4: 100, u_5: 10 },
      technologyPopulation: [
        {
          techCode: '43',
          speedTierPopulation: {
            d_1: 80,
            d_2: 80,
            d_3: 70,
            d_4: 60,
            d_5: 50,
            d_6: 40,
            d_7: 30,
            d_8: 20,
          },
          uploadSpeedTierPopulation: {},
        },
        {
          techCode: '50',
          speedTierPopulation: {
            d_1: 20,
            d_2: 20,
            d_3: 20,
            d_4: 20,
            d_5: 20,
            d_6: 20,
            d_7: 20,
            d_8: 20,
          },
          uploadSpeedTierPopulation: {},
        },
      ],
    });
  });

  it('matches live and mirror getProviderSummary output for per-technology download and upload tiers (#79)', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    const frontierRows = [
      {
        sid: 'f-all',
        hoconum: '130258',
        tech: 'all',
        d_1: '35450706',
        d_4: '23703404',
        d_8: '11527428',
        u_1: '35037567',
        u_3: '19546013',
      },
      {
        sid: 'f-adsl',
        hoconum: '130258',
        tech: 'adsl',
        d_1: '34762891',
        d_4: '13234435',
        u_3: '8354340',
      },
      {
        sid: 'f-12',
        hoconum: '130258',
        tech: '12',
        d_1: '17164803',
        d_4: '13234435',
        d_8: '0',
        u_3: '8354340',
      },
      {
        sid: 'f-50',
        hoconum: '130258',
        tech: '50',
        d_1: '11610065',
        d_4: '11608923',
        d_8: '11527428',
        u_3: '11610065',
      },
      {
        sid: 'f-70',
        hoconum: '130258',
        tech: '70',
        d_1: '917047',
        d_4: '673978',
        d_8: '0',
        u_3: '673978',
      },
    ];
    await mirror.stores.providerDim.applyBatch(
      [
        {
          combo: '130258|CA|50',
          hoconum: '130258',
          holdingcompanyname: 'Frontier Communications Corporation',
          stateabbr: 'CA',
          techcode: '50',
        },
      ],
      [],
    );
    await mirror.stores.providerSummary.applyBatch(frontierRows, []);

    const mirrored = await makeService(mirror).getProviderSummary('130258', ctx);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockImplementation((url: string) => {
      if (new URL(url).pathname === '/resource/jdr4-3q4p.json') {
        return Promise.resolve(
          liveJson([
            { hoconum: '130258', holdingcompanyname: 'Frontier Communications Corporation' },
          ]),
        );
      }
      return Promise.resolve(liveJson(frontierRows));
    });
    const live = await makeService(undefined).getProviderSummary('130258', ctx);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mirrored).toEqual(live);
  });

  it('uses the mirror for 2021-06-30 and bypasses it for earlier getProviderSummary filings (#74)', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    const service = makeService(mirror);

    await expect(service.getProviderSummary('130235', ctx, '2021-06-30')).resolves.toMatchObject({
      holdingCompanyName: 'Comcast Corporation',
      techCodes: ['43', '50'],
    });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockImplementation((url: string) => {
      const path = new URL(url).pathname;
      if (path === '/resource/9r8r-g7ut.json') {
        return Promise.resolve(
          liveJson([{ hoconum: '250078', holdingcompanyname: 'Trinity Cable LLC' }]),
        );
      }
      if (path === '/resource/sh3h-3cea.json') {
        return Promise.resolve(
          liveJson([
            { hoconum: '250078', tech: 'all', d_1: '5000', u_1: '5000' },
            { hoconum: '250078', tech: '42', d_1: '5000', u_1: '5000' },
          ]),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const historical = await service.getProviderSummary('250078', ctx, '2017-06-30');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(historical).toEqual({
      hoconum: '250078',
      holdingCompanyName: 'Trinity Cable LLC',
      techCodes: ['42'],
      speedTierPopulation: { d_1: 5000 },
      uploadSpeedTierPopulation: { u_1: 5000 },
      technologyPopulation: [
        {
          techCode: '42',
          speedTierPopulation: { d_1: 5000 },
          uploadSpeedTierPopulation: { u_1: 5000 },
        },
      ],
    });
  });

  it('returns null from the mirror for a provider absent from the corpus', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    const service = makeService(mirror);
    const summary = await service.getProviderSummary('000000', ctx);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(summary).toBeNull();
  });

  it('serves getProviderSummary live under partial coverage', async () => {
    const service = makeService(mirror);
    fetchMock.mockImplementation(() => Promise.resolve(liveJson([])));
    await service.getProviderSummary('130235', ctx);
    expect(fetchMock).toHaveBeenCalled();
  });
});

describe('geography lookups', () => {
  it('bypasses populated yearless names while retaining mirrored coverage and stored geography data', async () => {
    const service = makeService(mirror);
    fetchMock.mockResolvedValueOnce(
      liveJson([{ geoid: '11001', type: 'county', name: 'Current DC' }]),
    );
    const name = await service.getGeographyName('county', '11001', ctx);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(name).toBe('Current DC');
    expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get('$where')).toContain(
      "year='2021'",
    );
    expect(
      await service.getAreaSegments(
        {
          geographyType: 'county',
          geographyId: '11001',
          techFilter: 'acfosw',
          speedDown: '25',
        },
        ctx,
      ),
    ).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const stored = await mirror.stores.geography.query({ limit: 10, offset: 0 });
    expect(stored.rows).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'District of Columbia, DC' })]),
    );
  });

  it('reads names live for uncovered states and non-embedded types', async () => {
    const service = makeService(mirror);
    fetchMock.mockImplementation(() => Promise.resolve(liveJson([])));
    await service.getGeographyName('county', '56001', ctx);
    await service.getGeographyName('cbsa', '31000', ctx);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps batches live regardless of mirror coverage', async () => {
    const service = makeService(mirror);
    fetchMock.mockResolvedValueOnce(liveJson([{ geoid: '11001', name: 'Current DC' }]));
    const names = await service.getGeographyNames('county', ['11001'], ctx);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(names.get('11001')).toBe('Current DC');

    fetchMock.mockResolvedValueOnce(liveJson([]));
    await service.getGeographyNames('county', ['11001', '56001'], ctx);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('discovers tribal names live with an existing geography store', async () => {
    fetchMock.mockResolvedValueOnce(
      liveJson([{ type: 'tribal', geoid: '2430R', name: 'Navajo Nation Reservation' }]),
    );
    const result = await makeService(mirror).searchGeographies(
      { name: 'Navajo', geographyType: 'tribal', limit: 20, offset: 0 },
      ctx,
    );
    expect(result).toEqual({
      geographies: [
        { geography_type: 'tribal', geography_id: '2430R', name: 'Navajo Nation Reservation' },
      ],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get('$where')).toContain(
      "year='2021'",
    );
  });
});

describe('store query ceilings', () => {
  /** Each store paired with the ceiling its spec declares. */
  const STORE_CEILINGS: ReadonlyArray<[keyof Form477Stores, number]> = [
    ['deployment', MAX_SCAN_ROWS],
    ['area', MAX_SCAN_ROWS],
    ['geography', MAX_SCAN_ROWS],
    ['providerDim', MAX_PROVIDER_SEARCH_ROWS],
    ['providerSummary', MAX_PROVIDER_SUMMARY_ROWS],
  ];

  for (const [name, ceiling] of STORE_CEILINGS) {
    it(`serves a ${name} read at the declared ceiling of ${ceiling}`, async () => {
      const { rows, total } = await mirror.stores[name].query({ limit: ceiling, offset: 0 });
      expect(rows.length).toBeGreaterThan(0);
      expect(total).toBe(rows.length);
    });

    it(`rejects a ${name} read one row above the ceiling`, async () => {
      const outcome = await mirror.stores[name]
        .query({ limit: ceiling + 1, offset: 0 })
        .catch((error: unknown) => error);
      expect(outcome).toBeInstanceOf(McpError);
      expect(outcome).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { limit: ceiling + 1, max: ceiling },
      });
      expect((outcome as McpError).message).toBe(
        `Mirror query limit must be an integer from 1 to ${ceiling}.`,
      );
    });
  }

  it('keeps every read path on the facade inside its store ceiling', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    await expect(mirror.deploymentByBlock('110010001011000')).resolves.toHaveLength(2);
    await expect(
      mirror.areaSegments({
        geographyType: 'county',
        geographyId: '11001',
        techFilter: 'acfosw',
        speedDown: '25',
      }),
    ).resolves.toHaveLength(1);
    await expect(
      mirror.areaStatsBatch({
        geographyType: 'county',
        geographyIds: ['11001'],
        techFilter: 'acfosw',
        speedDown: '25',
      }),
    ).resolves.toHaveLength(1);
    // MAX_SCAN_ROWS is what getAreaStatsByType drives through here — the two
    // serving paths share one ceiling, so this is the widest read it can ask for.
    await expect(
      mirror.areaStatsByType({
        geographyType: 'county',
        techFilter: 'acfosw',
        speedDown: '25',
        stateFipsPrefix: '11',
        maxRows: MAX_SCAN_ROWS,
      }),
    ).resolves.toEqual({ rows: [expect.objectContaining({ id: '11001' })], total: 1 });
    await expect(mirror.providerSummary('130235')).resolves.toMatchObject({
      holdingCompanyName: 'Comcast Corporation',
    });
    await expect(mirror.providerFootprints(['130235'])).resolves.toEqual(
      new Map([['130235', { states: ['DC', 'MD'], techs: ['43', '50'] }]]),
    );
  });

  it('rejects a type-wide scan above the store ceiling instead of clamping it', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    await expect(
      mirror.areaStatsByType({
        geographyType: 'county',
        techFilter: 'acfosw',
        speedDown: '25',
        maxRows: MAX_SCAN_ROWS + 1,
      }),
    ).rejects.toThrow(`Mirror query limit must be an integer from 1 to ${MAX_SCAN_ROWS}.`);
  });

  it('accepts the widest provider search the service can ask for and rejects one row more', async () => {
    await markCovered(mirror.stores.deployment, FULL_SCOPE);
    const widest = MAX_PROVIDER_SEARCH_ROWS;
    await expect(
      mirror.searchProviders({ nameSearch: 'comcast', rowLimit: widest }),
    ).resolves.toHaveLength(3);
    await expect(
      mirror.searchProviders({ nameSearch: 'comcast', rowLimit: widest + 1 }),
    ).rejects.toThrow(`Mirror query limit must be an integer from 1 to ${widest}.`);
  });

  it('enforces the provider-dimension ceiling on the relevance-sorted FTS path', async () => {
    const relevance = { match: '"comcast"*', sort: 'relevance' } as const;
    const { rows } = await mirror.stores.providerDim.query({
      ...relevance,
      limit: MAX_PROVIDER_SEARCH_ROWS,
      offset: 0,
    });
    expect(rows).toHaveLength(3);
    await expect(
      mirror.stores.providerDim.query({
        ...relevance,
        limit: MAX_PROVIDER_SEARCH_ROWS + 1,
        offset: 0,
      }),
    ).rejects.toThrow(
      `Mirror query limit must be an integer from 1 to ${MAX_PROVIDER_SEARCH_ROWS}.`,
    );
  });

  it('reports the full match count when the requested limit truncates the page', async () => {
    const { rows, total } = await mirror.stores.area.query({ limit: 1, offset: 0 });
    expect(rows).toHaveLength(1);
    expect(total).toBe(3);
  });

  it('returns an empty page past the end of the match', async () => {
    const { rows, total } = await mirror.stores.area.query({ limit: 1, offset: 10 });
    expect(rows).toEqual([]);
    expect(total).toBe(3);
  });

  it('returns an empty result at the ceiling for a filter that matches nothing', async () => {
    const { rows, total } = await mirror.stores.deployment.query({
      filters: [{ column: 'blockcode', op: 'eq', value: 'no-such-block' }],
      limit: MAX_SCAN_ROWS,
      offset: 0,
    });
    expect(rows).toEqual([]);
    expect(total).toBe(0);
  });

  it('still rejects a malformed limit, and leaves offset unbounded', async () => {
    const ranged = `Mirror query limit must be an integer from 1 to ${MAX_SCAN_ROWS}.`;
    await expect(mirror.stores.area.query({ limit: 0, offset: 0 })).rejects.toThrow(ranged);
    await expect(mirror.stores.area.query({ limit: 1.5, offset: 0 })).rejects.toThrow(ranged);
    await expect(mirror.stores.area.query({ limit: 1, offset: -1 })).rejects.toThrow(
      'Mirror query offset must be an integer of at least 0.',
    );
  });

  it('leaves filter cardinality unbounded for the batched geography id lookup', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `1100${String(i).padStart(2, '0')}`);
    const { rows } = await mirror.stores.geography.query({
      filters: [
        { column: 'type', op: 'eq', value: 'county' },
        { column: 'geoid', op: 'in', value: [...ids, '11001'] },
      ],
      limit: MAX_SCAN_ROWS,
      offset: 0,
    });
    expect(rows).toHaveLength(1);
  });
});
