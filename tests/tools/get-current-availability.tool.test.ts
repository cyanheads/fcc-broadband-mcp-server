/**
 * @fileoverview BDC availability through a real SQLite snapshot and the MCP result formatter.
 * @module tests/tools/get-current-availability.tool.test
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { z } from '@cyanheads/mcp-ts-core';
import { openSqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getCurrentAvailabilityTool as tool } from '@/mcp-server/tools/definitions/get-current-availability.tool.js';
import { closeAvailabilityIndex, openAvailabilityIndex } from '@/services/current-availability.js';
import { runToolContract } from './run-tool-contract.js';

const area = { geography_type: 'county', geography_id: '01001' } as const;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fcc-bdc-'));
  const db = await openSqliteHandle(join(dir, 'bdc-20260630_20261222.sqlite'));
  db.exec(`
    CREATE TABLE release(filing TEXT,revision TEXT);
    CREATE TABLE locations(geoid TEXT, total INTEGER,served INTEGER,underserved INTEGER,unserved INTEGER);
    INSERT INTO locations VALUES ('01001',10,6,3,1);
    CREATE TABLE providers(geoid TEXT,hoconum TEXT,brand TEXT,technology TEXT,locations INTEGER,down INTEGER,up INTEGER,low_latency INTEGER,residential INTEGER,business INTEGER);
    INSERT INTO providers VALUES ('01001','130258','B','50',5,100,25,1,1,0),('01001','130258','A','50',3,1000,500,1,0,1),('01001','430076','Starlink','61',10,280,30,1,1,1),('01001','130258','A','0',2,50,10,0,0,1);
  `);
  db.close();
  expect(await openAvailabilityIndex(dir)).toBe(false);
  const ready = await openSqliteHandle(join(dir, 'bdc-20260630_20261222.sqlite'));
  ready.exec("INSERT INTO release VALUES ('2026-06-30','2026-12-22')");
  ready.close();
  const pending = await openSqliteHandle(join(dir, 'bdc-20260630_20261229.sqlite'));
  pending.exec('CREATE TABLE providers(geoid TEXT)');
  pending.close();
  await writeFile(join(dir, 'bdc-20260630_20261230.sqlite'), 'incomplete download');
  expect(await openAvailabilityIndex(dir)).toBe(true);
});
afterAll(async () => {
  closeAvailabilityIndex();
  await rm(dir, { recursive: true, force: true });
});
it('keeps the location denominator, identities, flags and independent maxima across filtered pages', async () => {
  const filters = { ...area, technology: ['50', '50', '0'], limit: 2 } satisfies z.input<
    typeof tool.input
  >;
  const first = await runToolContract(tool, filters);
  expect(first.structuredContent).toMatchObject({
    geographyId: '01001',
    geographyType: 'county',
    filingDate: '2026-06-30',
    releaseDate: '2026-12-22',
    locations: { total: 10, served: 6, underserved: 3, unserved: 1 },
    offset: 0,
    nextOffset: 2,
    providers: [
      { brandName: 'A', technology: '0', lowLatency: false },
      {
        brandName: 'A',
        technology: '50',
        locations: 3,
        maxDownloadMbps: 1000,
        maxUploadMbps: 500,
        residential: false,
        business: true,
        hoconum: '130258',
      },
    ],
  });
  const text = JSON.stringify(first.content);
  for (const part of [
    '01001',
    '2026-06-30',
    '2026-12-22',
    'Virginia Tech',
    '10 total',
    '6 served',
    '3 underserved',
    '1 unserved',
    '130258',
    'Low latency false',
    '1000 Mbps',
    '500 Mbps',
    'Residential false',
    'Business true',
    'Next offset: 2',
  ])
    expect(text).toContain(part);
  const end = await runToolContract(tool, { ...filters, offset: 2 });
  expect(end.structuredContent).toMatchObject({ offset: 2, providers: [{ brandName: 'B' }] });
  expect(end.structuredContent).not.toHaveProperty('nextOffset');
  const past = await runToolContract(tool, { ...filters, offset: 4 });
  expect(past.structuredContent).toMatchObject({
    providers: [],
    notice: expect.stringContaining('offset 0'),
  });
});
it('keeps all locations when only excluded technologies match or the filter misses', async () => {
  const sat = await runToolContract(tool, { ...area, technology: ['61'] });
  expect(sat.structuredContent).toMatchObject({
    locations: { total: 10, served: 6 },
    providers: [{ locations: 10, brandName: 'Starlink' }],
  });
  const miss = await runToolContract(tool, { ...area, technology: ['40'] });
  expect(miss.structuredContent).toMatchObject({
    locations: { total: 10 },
    providers: [],
    notice: expect.stringContaining('Omit technology'),
  });
  expect(JSON.stringify(miss.content)).toContain('Omit technology');
  const all = await runToolContract(tool, { ...area, limit: 201 });
  expect(all.structuredContent).toMatchObject({
    notice: expect.stringContaining('applied limit 200'),
  });
  expect(tool.output.parse(all.structuredContent).providers).toHaveLength(4);
});
it.each([
  ['01002', 'geography_not_found'],
  ['010', 'invalid_geography_id'],
])('distinguishes missing and malformed geography %s', async (geography_id, reason) => {
  const error = await runToolContract(tool, { ...area, geography_id });
  expect(error.isError).toBe(true);
  expect(error.structuredContent).toMatchObject({
    error: { data: { reason, recovery: { hint: expect.stringContaining('2020') } } },
  });
  expect(JSON.stringify(error.content)).toContain(reason);
});
it.each([
  { technology: [] },
  { technology: ['11'] },
  { geography_id: '0100X' },
  { limit: 0 },
  { offset: -1 },
])('rejects invalid inputs %j', async (options) => {
  expect(tool.input.safeParse({ ...area, ...options }).success).toBe(false);
  // Deliberately pass a malformed payload through the caller boundary as well.
  expect((await runToolContract(tool, { ...area, ...options } as never)).isError).toBe(true);
});
