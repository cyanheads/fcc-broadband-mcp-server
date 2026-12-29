/**
 * @fileoverview Read a completed National Broadband Map snapshot. No network calls on the request path.
 * @module services/current-availability
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from '@cyanheads/mcp-ts-core';

const dates = z.object({ filing: z.iso.date(), revision: z.iso.date() });
const flag = z.union([z.literal(0), z.literal(1)]).transform((value) => value === 1);
const row = z.object({
  hoconum: z.string(),
  brandName: z.string(),
  technology: z.string(),
  locations: z.int().positive(),
  maxDownloadMbps: z.number(),
  maxUploadMbps: z.number(),
  lowLatency: flag,
  residential: flag,
  business: flag,
});
const totals = z.object({
  total: z.int().positive(),
  served: z.int().nonnegative(),
  underserved: z.int().nonnegative(),
  unserved: z.int().nonnegative(),
});

let snapshot: { db: DatabaseSync; filing: string; revision: string } | undefined;

const countsQuery = 'SELECT total, served, underserved, unserved FROM locations';
const providersQuery = `SELECT hoconum,brand AS brandName,technology,locations,down AS maxDownloadMbps,
  up AS maxUploadMbps,low_latency AS lowLatency,residential,business FROM providers`;

/** A build stays in a private staging directory until the release record is committed. */
export async function openAvailabilityIndex(dir: string): Promise<boolean> {
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'EACCES')
    )
      return false;
    throw error;
  }
  const releases = files
    .filter((file) => /^bdc-\d{8}_\d{8}\.sqlite$/.test(file))
    .sort()
    .reverse();
  if (!releases.length) return false;
  // Immutable BDC files need neither the writable Form 477 driver nor its native Node peer.
  const { DatabaseSync: Reader } = await import('node:sqlite');
  for (const name of releases) {
    let db: DatabaseSync | undefined;
    try {
      db = new Reader(join(dir, name), { readOnly: true });
      const record = dates.safeParse(
        db.prepare('SELECT filing, revision FROM release LIMIT 1').get(),
      );
      if (!record.success) continue;
      const { filing, revision } = record.data;
      const release = `${filing}_${revision}`.replaceAll('-', '');
      if (name !== `bdc-${release}.sqlite`) continue;
      // Compile both read paths and check one record each without scanning the snapshot.
      const first = db.prepare('SELECT geoid FROM locations LIMIT 1').get();
      if (typeof first?.geoid !== 'string') continue;
      const counts = db.prepare(`${countsQuery} WHERE geoid=?`).get(first.geoid);
      const provider = db.prepare(`${providersQuery} WHERE geoid=? LIMIT 1`).get(first.geoid);
      if (!totals.safeParse(counts).success || !row.safeParse(provider).success) continue;
      snapshot = { db, filing, revision };
      return true;
    } catch (error) {
      // A bad or partially copied optional file must not prevent other tools from starting.
      if (!(error instanceof Error && 'code' in error && error.code === 'ERR_SQLITE_ERROR'))
        throw error;
    } finally {
      if (db && snapshot?.db !== db) db.close();
    }
  }
  return false;
}

/** Release the optional snapshot at server shutdown. */
export function closeAvailabilityIndex() {
  snapshot?.db.close();
  snapshot = undefined;
}

/** Filter only the provider page. All eligible offers contribute to the independent location totals. */
export function readAvailability(
  geoid: string,
  technology: readonly string[] | undefined,
  limit: number,
  offset: number,
) {
  if (!snapshot) throw new Error('BDC index is not open.');
  const { db, filing, revision } = snapshot;
  const counts = db.prepare(`${countsQuery} WHERE geoid=?`).get(geoid);
  if (!counts) return;
  const codes = [...new Set(technology)];
  const where = codes.length ? `AND technology IN (${codes.map(() => '?').join(',')})` : '';
  const data = db
    .prepare(`
    ${providersQuery} WHERE geoid=? ${where}
    ORDER BY hoconum,brand,technology LIMIT ? OFFSET ?
  `)
    .all(geoid, ...codes, limit + 1, offset);
  return {
    filingDate: filing,
    releaseDate: revision,
    locations: totals.parse(counts),
    providers: data.slice(0, limit).map((r) => row.parse(r)),
    ...(data.length > limit && { nextOffset: offset + limit }),
  };
}
