/**
 * @fileoverview Deployment catalog tests without starting a transport.
 * @module tests/index.test
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allToolDefinitions } from '@/mcp-server/tools/definitions/index.js';

const { createApp } = vi.hoisted(() => ({
  createApp: vi.fn<typeof import('@cyanheads/mcp-ts-core').createApp>(),
}));
vi.mock('@cyanheads/mcp-ts-core', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createApp,
}));

async function deployment(username?: string, hash?: string) {
  vi.stubEnv('FCC_BDC_USERNAME', username);
  vi.stubEnv('FCC_BDC_HASH_VALUE', hash);
  vi.resetModules();
  await import('@/index.js');
  return createApp.mock.calls.at(-1)![0]!;
}

describe('deployment catalog', () => {
  beforeEach(() => {
    vi.spyOn(process, 'loadEnvFile').mockImplementation(() => {});
    vi.stubEnv('FCC_MIRROR_PATH', './tests/no-index');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('keeps the enabled downloads definition and its schema', async () => {
    const app = await deployment('ops@example.gov', 'hash');
    const downloads = app.tools!.find(
      (tool: { name: string }) => tool.name === 'fcc_list_downloads',
    );
    expect(downloads).toBeDefined();
    expect(downloads).not.toHaveProperty('__mcpDisabled');
    expect(downloads!.input.parse({ as_of_date: '2024-06-30' })).toMatchObject({
      as_of_date: '2024-06-30',
    });
    expect(app.landing).toEqual({ requireAuth: false });
    expect(app.tools!.map((t) => t.name)).toEqual(allToolDefinitions.map((t) => t.name));
    expect(app.tools!.find((t) => t.name === 'fcc_get_current_availability')).toHaveProperty(
      '__mcpDisabled',
    );
    expect(app.instructions).not.toContain('fcc_get_current_availability');
    expect(app.usageReporting).toEqual({
      endpoint: 'https://telemetry.cyanheads.com/v1/reports',
    });
    expect(app.instructions).toContain('December 2016');
    expect(app.instructions).toContain('as_of_date');
    expect(app.instructions).toContain('include_history=true');
    expect(app.instructions).toContain('boundaryBlocks');
    expect(app.instructions).toContain('fcc_get_provider');
    expect(app.instructions).toContain('fcc_search_geographies');
  });

  it.each(['corrupt', 'incomplete'])('disables only BDC availability for %s data', async (mode) => {
    const dir = await mkdtemp(join(tmpdir(), 'fcc-startup-'));
    try {
      vi.stubEnv('FCC_MIRROR_PATH', dir);
      const path = join(dir, 'bdc-20260630_20261222.sqlite');
      if (mode === 'corrupt') {
        await writeFile(path, 'interrupted file transfer');
      } else {
        const db = await openSqliteHandle(path);
        db.exec(
          "CREATE TABLE release(filing TEXT,revision TEXT); INSERT INTO release VALUES('2026-06-30','2026-12-22'); CREATE TABLE locations(geoid TEXT); INSERT INTO locations VALUES ('01'); CREATE TABLE providers(geoid TEXT); INSERT INTO providers VALUES ('01');",
        );
        db.close();
      }
      const app = await deployment('ops@example.gov', 'hash');
      const disabled = app.tools!.filter((t) => '__mcpDisabled' in t).map((t) => t.name);
      expect(disabled).toEqual(['fcc_get_current_availability']);
      expect(app.instructions).not.toContain('fcc_get_current_availability');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('offers the complete BDC index without enabling authenticated bulk downloads', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fcc-startup-'));
    try {
      vi.stubEnv('FCC_MIRROR_PATH', dir);
      const db = await openSqliteHandle(join(dir, 'bdc-20260630_20261222.sqlite'));
      db.exec(`
        CREATE TABLE release(filing TEXT,revision TEXT);
        INSERT INTO release VALUES('2026-06-30','2026-12-22');
        CREATE TABLE locations(geoid TEXT,total INTEGER,served INTEGER,underserved INTEGER,unserved INTEGER);
        INSERT INTO locations VALUES ('01',1,1,0,0);
        CREATE TABLE providers(geoid TEXT,hoconum TEXT,brand TEXT,technology TEXT,locations INTEGER,down INTEGER,up INTEGER,low_latency INTEGER,residential INTEGER,business INTEGER);
        INSERT INTO providers VALUES ('01','130317','Comcast','40',1,100,20,1,1,0);
      `);
      db.close();
      const app = await deployment();
      const enabled = app.tools!.filter((t) => !('__mcpDisabled' in t)).map((t) => t.name);
      expect(enabled).toContain('fcc_get_current_availability');
      expect(enabled).not.toContain('fcc_list_downloads');
      expect(app.instructions).toContain('fcc_get_current_availability');
      const { closeAvailabilityIndex } = await import('@/services/current-availability.js');
      closeAvailabilityIndex();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('initializes all service accessors and closes them through the captured lifecycle callbacks', async () => {
    vi.stubEnv('FCC_MIRROR_ENABLED', 'false');
    const app = await deployment('ops@example.gov', 'hash');
    const { parseConfig } = await import('@cyanheads/mcp-ts-core/config');
    const { createInMemoryStorage } = await import('@cyanheads/mcp-ts-core/testing');
    const geo = await import('@/services/geo-api/geo-api-service.js');
    const openData = await import('@/services/open-data/open-data-service.js');
    const bdc = await import('@/services/bdc-api/bdc-api-service.js');
    expect(() => geo.getGeoApiService()).toThrow('not initialized');
    expect(() => openData.getOpenDataService()).toThrow('not initialized');
    expect(() => bdc.getBdcApiService()).toThrow('not initialized');
    const core = {
      config: parseConfig(),
      storage: createInMemoryStorage(),
    } as Parameters<NonNullable<typeof app.setup>>[0];
    await app.setup!(core);
    expect(geo.getGeoApiService().storage).toBe(core.storage);
    expect(openData.getOpenDataService().storage).toBe(core.storage);
    expect(bdc.getBdcApiService().storage).toBe(core.storage);
    await app.teardown!(core);
    expect(app.sessionMode).toBe('stateless');
  });

  it.each([
    [undefined, undefined],
    ['ops@example.gov', undefined],
    [undefined, 'hash'],
    ['', 'hash'],
    ['ops@example.gov', '   '],
    [`${'$'}{user_config.username}`, 'hash'],
    ['ops@example.gov', `${'$'}{user_config.hash}`],
  ])(
    'disables downloads with incomplete credentials %j / %j independently of the index',
    async (username, hash) => {
      const app = await deployment(username, hash);
      const disabled = app.tools!.filter((tool) => '__mcpDisabled' in tool);
      expect(disabled.map((tool: { name: string }) => tool.name)).toEqual([
        'fcc_list_downloads',
        'fcc_get_current_availability',
      ]);
      expect(disabled[0]).toHaveProperty(
        '__mcpDisabled.hint',
        expect.stringContaining('FCC_BDC_USERNAME'),
      );
      expect(app.instructions).not.toContain('fcc_list_downloads');
      expect(
        app.tools!.some((tool: { name: string }) => tool.name === 'fcc_list_filing_periods'),
      ).toBe(true);
    },
  );
});
