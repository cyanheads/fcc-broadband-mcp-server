/**
 * @fileoverview Exercises a populated legacy provider-summary store through refresh and serving.
 * @module tests/services/open-data/provider-summary-upgrade.test
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { sqliteMirrorStore } from '@cyanheads/mcp-ts-core/mirror';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import type { ServerConfig } from '@/config/server-config.js';
import { Form477Mirror } from '@/services/open-data/mirror/form477-mirror.js';
import { runMirrorInit } from '@/services/open-data/mirror/ingest.js';
import { FULL_SCOPE, markCovered } from '@/services/open-data/mirror/stores.js';
import { OpenDataService } from '@/services/open-data/open-data-service.js';
import { verifyMirror } from '../../../scripts/fcc-mirror-verify.js';

const TIER_ROW = {
  d_1: '8957060',
  d_2: '8957060',
  d_3: '8952853',
  d_4: '8952853',
  d_5: '8952853',
  d_6: '8897704',
  d_7: '7869124',
  d_8: '6918972',
  u_1: '8957060',
  u_2: '8952853',
  u_3: '8952853',
  u_4: '8952835',
  u_5: '3056565',
  u_6: '1717767',
  u_7: '1717767',
  u_8: '1717767',
  u_9: '1717767',
};

it('refreshes a completed v1 summary without deployment downloads and resumes after interruption', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fcc-summary-upgrade-'));
  const legacyStore = sqliteMirrorStore({
    path: join(dir, 'provider-summary.sqlite'),
    table: 'provider_summary',
    primaryKey: 'sid',
    columns: {
      sid: 'TEXT',
      hoconum: 'TEXT',
      tech: 'TEXT',
      d_1: 'TEXT',
      d_2: 'TEXT',
      d_3: 'TEXT',
      d_4: 'TEXT',
      d_5: 'TEXT',
      d_6: 'TEXT',
      d_7: 'TEXT',
      d_8: 'TEXT',
    },
  });
  const mirror = new Form477Mirror(dir);
  const { stores } = mirror;
  try {
    await legacyStore.applyBatch(
      [{ sid: 'row-rpiq-kmz8.46nu', hoconum: '130079', tech: 'all', d_5: '8952853' }],
      [],
    );
    await legacyStore.writeState({
      status: 'complete',
      completedAt: '2026-01-01T00:00:00Z',
      total: 1,
    });
    await legacyStore.close();
    await stores.geography.writeState({ status: 'complete', completedAt: '2026-01-01T00:00:00Z' });
    await stores.deployment.applyBatch(
      [
        {
          sid: 'deploy-1',
          hoconum: '130079',
          stateabbr: 'CA',
          techcode: '30',
          holdingcompanyname: 'Radiate Holdings, LP',
          blockcode: '060790123043003',
        },
      ],
      [],
    );
    await markCovered(stores.deployment, FULL_SCOPE);
    await stores.providerDim.applyBatch(
      [
        {
          combo: '130079|CA|30',
          hoconum: '130079',
          stateabbr: 'CA',
          techcode: '30',
          holdingcompanyname: 'Radiate Holdings, LP',
        },
      ],
      [],
    );

    const service = new OpenDataService(
      {} as AppConfig,
      {} as StorageService,
      { mirrorEnabled: true, mirrorPath: dir } as ServerConfig,
      mirror,
    );
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const rows = url.pathname.endsWith('jdr4-3q4p.json')
        ? [{ hoconum: '130079', holdingcompanyname: 'Radiate Holdings, LP' }]
        : [{ hoconum: '130079', tech: 'all', ...TIER_ROW }];
      return Response.json(rows);
    });
    vi.stubGlobal('fetch', fetchMock);
    const verifying: string[] = [];
    await expect(verifyMirror(stores, (line) => verifying.push(line))).resolves.toBe(false);
    expect(verifying.join('\n')).toContain('Upload tiers: pending');
    const live = await service.getProviderSummary('130079', createMockContext());
    expect(live?.speedTierPopulation.d_5).toBe(8952853);
    expect(live).toMatchObject({
      uploadSpeedTierPopulation: { u_4: 8952835, u_5: 3056565 },
      technologyPopulation: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockClear();
    const controller = new AbortController();
    fetchMock.mockImplementationOnce(async (_input, init) => {
      controller.abort(new Error('interrupted upload refresh'));
      init?.signal?.throwIfAborted();
      throw new Error('expected signal to be aborted');
    });
    await expect(runMirrorInit({ stores, states: [], signal: controller.signal })).rejects.toThrow(
      'interrupted upload refresh',
    );
    expect((await stores.providerSummary.readState()).completedAt).toBeUndefined();

    const header = `sid,hoconum,tech,${Object.keys(TIER_ROW).join(',')}`;
    const row = `row-rpiq-kmz8.46nu,130079,all,${Object.values(TIER_ROW).join(',')}`;
    fetchMock.mockResolvedValueOnce(new Response(`${header}\n${row}\n`));
    await runMirrorInit({ stores, states: [], pageDelayMs: 0 });
    await runMirrorInit({ stores, states: [], pageDelayMs: 0 });
    const requests = fetchMock.mock.calls.map(([input]) => new URL(String(input)));
    expect(requests.map((request) => request.pathname)).toEqual([
      '/resource/yd9y-6jqe.csv',
      '/resource/yd9y-6jqe.csv',
    ]);
    expect(requests.map((request) => request.searchParams.get('$offset'))).toEqual(['0', '0']);
    fetchMock.mockClear();
    expect(await service.getProviderSummary('130079', createMockContext())).toEqual(live);
    expect(fetchMock).not.toHaveBeenCalled();
    const verified: string[] = [];
    await expect(verifyMirror(stores, (line) => verified.push(line))).resolves.toBe(true);
    expect(verified.join('\n')).toContain('Upload tiers: ready');
    expect(await stores.providerSummary.count()).toBe(1);
  } finally {
    await legacyStore.close();
    await mirror.close();
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  }
});
