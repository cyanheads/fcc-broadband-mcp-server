/**
 * @fileoverview Resumable provider dimension backfill from local deployments.
 * @module services/open-data/mirror/provider-alias-repair
 */

import { setImmediate } from 'node:timers/promises';
import type { MirrorLogger } from '@cyanheads/mcp-ts-core/mirror';
import type { Form477Stores } from './stores.js';

const BATCH_SIZE = 50_000;

/** Collision-free identity for one filed provider name, state, technology and market. */
export function providerAliasKey(
  hoconum: string,
  stateabbr: string,
  techcode: string,
  holdingcompanyname: string,
  consumer: string,
  business: string,
): string {
  return JSON.stringify([hoconum, stateabbr, techcode, holdingcompanyname, consumer, business]);
}

interface AliasBatchRow {
  business: string;
  consumer: string;
  cursor: number;
  hoconum: string;
  holdingcompanyname: string;
  stateabbr: string;
  techcode: string;
}

/**
 * Backfill aliases from deployment rows already persisted, before new ingest.
 * Each bounded rowid range and its checkpoint commit together in the provider
 * DB. Keep old rows available for unfiltered reads until the final commit.
 */
export async function repairProviderAliases(
  stores: Form477Stores,
  log?: MirrorLogger,
  signal?: AbortSignal,
): Promise<void> {
  const [deployment, providers] = await Promise.all([
    stores.deployment.raw(),
    stores.providerDim.raw(),
  ]);
  const status = providers.prepare<{ cursor: number; complete: number }>(
    'SELECT cursor, complete FROM provider_alias_repair',
  );
  const read = deployment.prepare<AliasBatchRow>(`
    WITH batch AS MATERIALIZED (
      SELECT rowid, COALESCE(hoconum, '') AS hoconum, COALESCE(stateabbr, '') AS stateabbr,
        COALESCE(techcode, '') AS techcode, COALESCE(holdingcompanyname, '') AS holdingcompanyname,
        CASE WHEN consumer = '1' THEN '1' ELSE '' END AS consumer,
        CASE WHEN business = '1' THEN '1' ELSE '' END AS business
      FROM deployment WHERE rowid > ? ORDER BY rowid LIMIT ?
    )
    SELECT MAX(rowid) AS cursor, hoconum, stateabbr, techcode, holdingcompanyname, consumer, business
    FROM batch GROUP BY hoconum, stateabbr, techcode, holdingcompanyname, consumer, business
  `);
  const insert = providers.prepare(`
    INSERT INTO provider_dim(combo, hoconum, stateabbr, techcode, holdingcompanyname, consumer, business)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(combo) DO NOTHING
  `);
  const advance = providers.prepare('UPDATE provider_alias_repair SET cursor = ?');

  for (;;) {
    signal?.throwIfAborted();
    const cursor = providers.transaction(() => {
      const checkpoint = status.get();
      if (!checkpoint) throw new Error('Missing provider alias repair checkpoint.');
      if (checkpoint.complete) return;

      const aliases = read.all(checkpoint.cursor, BATCH_SIZE);
      if (aliases.length === 0) {
        providers.exec(`DELETE FROM provider_dim WHERE NOT json_valid(combo);
          UPDATE provider_alias_repair SET complete = 1;`);
        return;
      }
      let cursor = checkpoint.cursor;
      for (const alias of aliases) {
        const { hoconum, stateabbr, techcode, holdingcompanyname, consumer, business } = alias;
        if (hoconum) {
          insert.run(
            providerAliasKey(hoconum, stateabbr, techcode, holdingcompanyname, consumer, business),
            hoconum,
            stateabbr,
            techcode,
            holdingcompanyname,
            consumer,
            business,
          );
        }
        cursor = Math.max(cursor, alias.cursor);
      }
      advance.run(cursor);
      return cursor;
    }, 'immediate');
    if (cursor === undefined) return;
    log?.info?.('Backfilled provider aliases from local deployment rows', { rowId: cursor });
    // Give the CLI signal handler a chance to run between synchronous batches.
    await setImmediate();
  }
}
