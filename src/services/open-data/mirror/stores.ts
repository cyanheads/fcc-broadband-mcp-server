/**
 * @fileoverview SQLite store declarations for the Form 477 mirror — one
 * `sqliteMirrorStore` per corpus table plus a derived provider-dimension store,
 * each in its own database file under the mirror directory (the framework's
 * `mirror_sync_state` is a single-row table per file, so stores cannot share
 * one). Also owns the row ceilings the specs declare and the read facade
 * imports, and the `mirror_coverage` bookkeeping table (which state-scoped
 * ingest units have fully drained, plus the full-corpus marker), which lives in
 * the deployment database and is upgraded alongside its schema.
 * @module services/open-data/mirror/stores
 */

import { join } from 'node:path';
import {
  type MirrorStore,
  type SqliteHandle,
  sqliteMirrorStore,
} from '@cyanheads/mcp-ts-core/mirror';
import { UPLOAD_SPEED_TIER_COLUMNS } from '../types.js';
import { prefixUpperBound } from './state-fips.js';

/*
 * Per-store row ceilings, declared on the specs below and imported by the read
 * facade's call sites so the bound the framework enforces and the limit a
 * caller asks for stay the same number. Only `limit` is bounded: filter counts
 * are fixed by the call sites, the `in` lists carry batched id sets the tool
 * schemas already cap, and `getByIds` has no caller here.
 */

/** Scoped bulk scans — deployment by block, area by geography, geography names by id batch. */
export const MAX_SCAN_ROWS = 50_000;

/**
 * Provider-dimension page ceiling. Search drains matching pages before company
 * pagination; returned companies each receive one national footprint lookup.
 */
export const MAX_PROVIDER_SEARCH_ROWS = 2_000;

/** The two single-provider lookups behind a provider summary. */
export const MAX_PROVIDER_SUMMARY_ROWS = 1_000;

/** Nullable columns let upgrades add metadata without rewriting deployment rows. */
const DEPLOYMENT_IDENTITY_COLUMNS = {
  frn: 'TEXT',
  dbaname: 'TEXT',
  identity_resolved: 'INTEGER',
} as const;

/** The five stores backing the Form 477 mirror. */
export interface Form477Stores {
  /** Area summary rows (xvwq-qtaj). */
  area: MirrorStore;
  /** Block-level deployment rows (jdr4-3q4p) — also hosts `mirror_coverage`. */
  deployment: MirrorStore;
  /** Geography lookup rows (v5vt-e7vw). */
  geography: MirrorStore;
  /**
   * Derived provider dimension: distinct hoconum × holdingcompanyname ×
   * stateabbr × techcode combos from the deployment table, populated during
   * deployment ingest. FTS5 over the holding-company name serves
   * `searchProviders`; only valid under the full-corpus marker.
   */
  providerDim: MirrorStore;
  /** Provider summary rows (yd9y-6jqe). */
  providerSummary: MirrorStore;
}

/** Create the five mirror stores rooted at `dir`. Nothing opens until first use. */
export function createForm477Stores(dir: string): Form477Stores {
  return {
    deployment: sqliteMirrorStore({
      path: join(dir, 'deployment.sqlite'),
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
        // REAL so `maxaddown >= minSpeedDown` compares numerically.
        maxaddown: 'REAL',
        maxadup: 'REAL',
        consumer: 'TEXT',
        business: 'TEXT',
        ...DEPLOYMENT_IDENTITY_COLUMNS,
      },
      version: 3,
      migrations: [
        {
          version: 2,
          up(handle) {
            // The framework creates the current schema before running migrations.
            const columns = handle.prepare<{ name: string }>('PRAGMA table_info(deployment)').all();
            for (const [name, type] of Object.entries(DEPLOYMENT_IDENTITY_COLUMNS)) {
              if (!columns.some((column) => column.name === name)) {
                handle.exec(`ALTER TABLE deployment ADD COLUMN ${name} ${type}`);
              }
            }
          },
        },
        {
          version: 3,
          up(handle) {
            ensureCoverageTable(handle);
            handle.exec(
              'ALTER TABLE mirror_coverage ADD COLUMN verified INTEGER NOT NULL DEFAULT 0',
            );
            verifyLegacyCoverage(handle);
          },
        },
      ],
      indexes: [{ columns: ['blockcode'] }],
      limits: { limit: MAX_SCAN_ROWS },
    }),
    area: sqliteMirrorStore({
      path: join(dir, 'area.sqlite'),
      table: 'area',
      primaryKey: 'sid',
      columns: {
        sid: 'TEXT',
        type: 'TEXT',
        id: 'TEXT',
        tech: 'TEXT',
        speed: 'TEXT',
        urban_rural: 'TEXT',
        tribal_non: 'TEXT',
        has_0: 'TEXT',
        has_1: 'TEXT',
        has_2: 'TEXT',
        has_3more: 'TEXT',
      },
      indexes: [{ columns: ['type', 'tech', 'speed', 'id'] }],
      limits: { limit: MAX_SCAN_ROWS },
    }),
    providerSummary: sqliteMirrorStore({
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
        ...Object.fromEntries(UPLOAD_SPEED_TIER_COLUMNS.map((column) => [column, 'TEXT'])),
      },
      version: 2,
      migrations: [
        {
          version: 2,
          up(handle) {
            const columns = handle
              .prepare<{ name: string }>('PRAGMA table_info(provider_summary)')
              .all();
            for (const name of UPLOAD_SPEED_TIER_COLUMNS) {
              if (!columns.some((column) => column.name === name)) {
                handle.exec(`ALTER TABLE provider_summary ADD COLUMN ${name} TEXT`);
              }
            }
            // A v1 cursor or completed marker did not include upload columns.
            handle.exec(`UPDATE mirror_sync_state
              SET status = 'pending', cursor = NULL, checkpoint = NULL, started_at = NULL,
                  completed_at = NULL, total = NULL, error = NULL, mode = NULL
              WHERE id = 1`);
          },
        },
      ],
      indexes: [{ columns: ['hoconum'] }],
      limits: { limit: MAX_PROVIDER_SUMMARY_ROWS },
    }),
    geography: sqliteMirrorStore({
      path: join(dir, 'geography.sqlite'),
      table: 'geography',
      primaryKey: 'sid',
      columns: {
        sid: 'TEXT',
        geoid: 'TEXT',
        type: 'TEXT',
        name: 'TEXT',
      },
      indexes: [{ columns: ['type', 'geoid'] }],
      limits: { limit: MAX_SCAN_ROWS },
    }),
    providerDim: sqliteMirrorStore({
      path: join(dir, 'providers.sqlite'),
      table: 'provider_dim',
      primaryKey: 'combo',
      columns: {
        combo: 'TEXT',
        hoconum: 'TEXT',
        holdingcompanyname: 'TEXT',
        stateabbr: 'TEXT',
        techcode: 'TEXT',
        consumer: 'TEXT',
        business: 'TEXT',
      },
      fts: ['holdingcompanyname'],
      indexes: [{ columns: ['hoconum'] }],
      limits: { limit: MAX_PROVIDER_SEARCH_ROWS },
      version: 2,
      migrations: [
        {
          version: 2,
          up(handle) {
            const columns = handle
              .prepare<{ name: string }>('PRAGMA table_info(provider_dim)')
              .all();
            if (!columns.some(({ name }) => name === 'consumer')) {
              handle.exec('ALTER TABLE provider_dim ADD COLUMN consumer TEXT');
            }
            if (!columns.some(({ name }) => name === 'business')) {
              handle.exec('ALTER TABLE provider_dim ADD COLUMN business TEXT');
            }
            handle.exec(`CREATE TABLE provider_alias_repair (
              id INTEGER PRIMARY KEY CHECK (id = 1),
              cursor INTEGER NOT NULL,
              complete INTEGER NOT NULL
            );
            INSERT INTO provider_alias_repair VALUES (1, 0, 0);`);
          },
        },
      ],
    }),
  };
}

/** Close every store in the set. */
export async function closeForm477Stores(stores: Form477Stores): Promise<void> {
  await Promise.all([
    stores.deployment.close(),
    stores.area.close(),
    stores.providerSummary.close(),
    stores.geography.close(),
    stores.providerDim.close(),
  ]);
}

// ---------------------------------------------------------------------------
// Coverage bookkeeping (in deployment.sqlite)
// ---------------------------------------------------------------------------

/** Coverage scope key for a fully-ingested state. */
export function stateScope(fips: string): string {
  return `state:${fips}`;
}

/** Coverage scope key for the full-corpus marker. */
export const FULL_SCOPE = 'full';

/** Create bookkeeping for a fresh deployment store or pre-coverage mirror. */
function ensureCoverageTable(handle: SqliteHandle): void {
  handle.exec(
    `CREATE TABLE IF NOT EXISTS mirror_coverage (
       scope TEXT PRIMARY KEY NOT NULL,
       completed_at TEXT NOT NULL
     )`,
  );
}

/**
 * Mark an ingest scope as fully drained. Written exactly once per scope, after
 * every table belonging to the scope has completed — never per-page — so an
 * interrupted ingest can never read as complete.
 */
export async function markCovered(deployment: MirrorStore, scope: string): Promise<void> {
  const handle = await deployment.raw();
  handle
    .prepare(
      `INSERT INTO mirror_coverage(scope, completed_at, verified) VALUES (?, ?, 1)
       ON CONFLICT(scope) DO UPDATE SET completed_at = excluded.completed_at, verified = 1`,
    )
    .run(scope, new Date().toISOString());
}

/** Whether an ingest scope has been marked fully drained. */
export async function isCovered(deployment: MirrorStore, scope: string): Promise<boolean> {
  const handle = await deployment.raw();
  // `!= null` — bun:sqlite returns null for no row where better-sqlite3
  // returns undefined; the shared handle type only guarantees "no row".
  const row = handle
    .prepare<{ scope: string }>(
      `SELECT scope FROM mirror_coverage WHERE scope = ? AND verified >= 0`,
    )
    .get(scope);
  return row != null;
}

/** All coverage scopes currently marked, ascending. */
export async function listCovered(deployment: MirrorStore): Promise<string[]> {
  const handle = await deployment.raw();
  return handle
    .prepare<{ scope: string }>(
      `SELECT scope FROM mirror_coverage WHERE verified >= 0 ORDER BY scope`,
    )
    .all()
    .map((r) => r.scope);
}

/** Check legacy state markers against the deployment blockcode index. */
function verifyLegacyCoverage(handle: SqliteHandle): void {
  const legacy = handle
    .prepare<{ scope: string }>(`SELECT scope FROM mirror_coverage WHERE scope LIKE 'state:%'`)
    .all();
  const hasBlock = handle.prepare(
    'SELECT 1 FROM deployment WHERE blockcode >= ? AND blockcode < ? LIMIT 1',
  );
  const verify = handle.prepare('UPDATE mirror_coverage SET verified = ? WHERE scope = ?');
  let invalidated = false;
  for (const { scope } of legacy) {
    const fips = scope.slice('state:'.length);
    const valid = hasBlock.get(fips, prefixUpperBound(fips)) != null;
    verify.run(valid ? 1 : -1, scope);
    invalidated ||= !valid;
  }
  if (invalidated) handle.prepare('DELETE FROM mirror_coverage WHERE scope = ?').run(FULL_SCOPE);
}

/** State scopes whose legacy completion and cursors require a fresh drain. */
export async function pendingCoverageRepairs(deployment: MirrorStore): Promise<Set<string>> {
  const handle = await deployment.raw();
  const pending = handle
    .prepare<{ scope: string }>('SELECT scope FROM mirror_coverage WHERE verified = -1')
    .all();
  return new Set(pending.map(({ scope }) => scope));
}

/** Whether the provider dimension includes aliases from all existing deployment rows. */
export async function providerAliasesReady(stores: Form477Stores): Promise<boolean> {
  const handle = await stores.providerDim.raw();
  return (
    handle
      .prepare<{ complete: number }>(
        'SELECT complete FROM provider_alias_repair WHERE EXISTS (SELECT 1 FROM provider_dim)',
      )
      .get()?.complete === 1
  );
}

/** A completed provider-summary drain under the schema that imports upload tiers. */
export async function providerSummaryUploadReady(store: MirrorStore): Promise<boolean> {
  return (await store.readState()).completedAt !== undefined;
}
