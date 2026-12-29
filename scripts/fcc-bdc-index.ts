/**
 * @fileoverview Build a nationwide BDC snapshot off the request path. Requires the DuckDB CLI and its sqlite extension.
 * @module scripts/fcc-bdc-index
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { z } from '@cyanheads/mcp-ts-core';
import { openSqliteHandle } from '@cyanheads/mcp-ts-core/mirror';

const archive = 'https://broadband.cs.vt.edu';
const run = promisify(execFile);
const iso = (date: string) => `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
const release = z
  .string()
  .regex(/^\d{8}_\d{8}$/)
  .refine((s) => s.split('_').every((d) => z.iso.date().safeParse(iso(d)).success));
const entry = z.object({
  map_release: release,
  filename: z.string(),
  size_bytes: z.int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  url: z.string(),
});

/** The first date identifies the filing, the second its revision. Never follow a manifest to another host. */
export function latestRelease(manifest: unknown) {
  const { entries } = z.object({ entries: z.array(entry).min(1) }).parse(manifest);
  const file = entries.reduce((a, b) => (a.map_release > b.map_release ? a : b));
  if (
    file.filename !== `nbm_${file.map_release}_zstd.parquet` ||
    file.url !== `${archive}/data/${file.filename}`
  )
    throw new Error('Unexpected National Broadband Map archive URL or filename.');
  return file;
}

async function download(dir: string, file: z.infer<typeof entry>) {
  const source = join(dir, file.filename);
  const cached = existsSync(source);
  const path = cached ? source : `${source}.${process.pid}.part`;
  try {
    if (!cached) {
      const response = await fetch(file.url, {
        redirect: 'error',
        signal: AbortSignal.timeout(2 * 60 * 60 * 1000),
      });
      if (!response.ok || !response.body)
        throw new Error(
          `BDC archive download failed (HTTP ${response.status}). Retry the build later.`,
        );
      await pipeline(response.body, createWriteStream(path, { flags: 'wx' }));
    }
    const hash = createHash('sha256');
    await pipeline(createReadStream(path, { highWaterMark: 4 * 1024 * 1024 }), hash);
    if ((await stat(path)).size !== file.size_bytes || hash.digest('hex') !== file.sha256) {
      throw new Error(`Archive integrity check failed. Remove ${file.filename} before retrying.`);
    }
    if (!cached) await rename(path, source);
  } finally {
    if (!cached) await rm(path, { force: true });
  }
}

/**
 * Each location belongs to one block. Reduce offers to distinct locations before
 * summing up the geography hierarchy. A provider's two maxima may come from
 * different offers, so only an individual offer can establish a service tier.
 */
const aggregate = `
CREATE OR REPLACE TEMP TABLE counts AS
WITH points AS (
  SELECT block_geoid, location_id, max(CASE
    WHEN low_latency = 1 AND technology IN (10,40,50,71,72)
      AND max_advertised_download_speed >= 100 AND max_advertised_upload_speed >= 20 THEN 2
    WHEN low_latency = 1 AND technology IN (10,40,50,71,72)
      AND max_advertised_download_speed >= 25 AND max_advertised_upload_speed >= 3 THEN 1
    ELSE 0 END) AS tier
  FROM offers GROUP BY block_geoid, location_id
)
SELECT block_geoid, count(*) AS total, countif(tier=2) AS served,
       countif(tier=1) AS underserved, countif(tier=0) AS unserved
FROM points GROUP BY block_geoid;

INSERT INTO snapshot.locations
SELECT left(block_geoid, width), sum(total), sum(served), sum(underserved), sum(unserved)
FROM counts CROSS JOIN (VALUES (2),(5),(11),(15)) AS levels(width)
GROUP BY 1 ORDER BY 1;
DROP TABLE counts;

CREATE OR REPLACE TEMP TABLE carriers AS
SELECT block_geoid, provider_id, brand_name, technology,
       count(DISTINCT location_id) AS locations,
       max(max_advertised_download_speed) AS down, max(max_advertised_upload_speed) AS up,
       max(low_latency) AS low_latency,
       max((business_residential_code IN ('R','X'))::INTEGER) AS residential,
       max((business_residential_code IN ('B','X'))::INTEGER) AS business
FROM offers GROUP BY block_geoid, provider_id, brand_name, technology;

INSERT INTO snapshot.providers
SELECT block_geoid, provider_id, brand_name, technology, locations, down, up, low_latency, residential, business
FROM carriers ORDER BY 1,2,3,4;
INSERT INTO snapshot.providers
SELECT left(block_geoid, width), provider_id, brand_name, technology, sum(locations),
       max(down), max(up), max(low_latency), max(residential), max(business)
FROM carriers CROSS JOIN (VALUES (2),(5),(11)) AS levels(width)
GROUP BY 1,2,3,4 ORDER BY 1,2,3,4;
DROP TABLE carriers;
`;

/** Only complete files reach the server. The previous snapshot can continue serving during an import. */
export async function buildIndex(dir: string, filename: string, mapRelease: string) {
  release.parse(mapRelease);
  const work = await mkdtemp(join(dir, '.bdc-'));
  const target = join(work, 'index.sqlite');
  const sqlString = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const source = sqlString(resolve(dir, filename));
  const query = async (sql: string) =>
    (
      await run(
        'duckdb',
        [
          '-batch',
          '-bail',
          '-json',
          '-c',
          `SET threads=2; SET memory_limit='6GB'; SET preserve_insertion_order=false; ${sql}`,
        ],
        { cwd: work, timeout: 1800000 },
      )
    ).stdout;
  try {
    const states = z
      .array(z.object({ state_fips: z.string().regex(/^\d{2}$/) }))
      .min(1)
      .parse(
        JSON.parse(
          await query(
            `SELECT state_fips FROM read_parquet(${source}) GROUP BY state_fips ORDER BY count(*) DESC, state_fips`,
          ),
        ),
      );
    const db = await openSqliteHandle(target);
    try {
      db.exec(`
        CREATE TABLE locations (geoid TEXT PRIMARY KEY, total INTEGER NOT NULL, served INTEGER NOT NULL, underserved INTEGER NOT NULL, unserved INTEGER NOT NULL) WITHOUT ROWID;
        CREATE TABLE providers (geoid TEXT, hoconum TEXT, brand TEXT, technology TEXT,
          locations INTEGER NOT NULL, down INTEGER NOT NULL, up INTEGER NOT NULL,
          low_latency INTEGER NOT NULL, residential INTEGER NOT NULL, business INTEGER NOT NULL,
          PRIMARY KEY (geoid,hoconum,brand,technology)) WITHOUT ROWID;
        CREATE TABLE release (filing TEXT NOT NULL, revision TEXT NOT NULL);
      `);
    } finally {
      db.close();
    }
    for (const { state_fips } of states) {
      console.log(`Indexing BDC state ${state_fips}`);
      await query(`LOAD sqlite; ATTACH 'index.sqlite' AS snapshot (TYPE SQLITE);
        CREATE VIEW offers AS SELECT * FROM read_parquet(${source}) WHERE state_fips='${state_fips}';
        SELECT CASE WHEN count(*) > 0 THEN error('Invalid BDC record') END FROM offers
        WHERE NOT regexp_full_match(block_geoid,'${state_fips}[0-9]{13}') OR block_geoid IS NULL
           OR location_id IS NULL OR provider_id IS NULL OR brand_name IS NULL OR trim(brand_name)=''
           OR technology IS NULL OR low_latency IS NULL OR low_latency NOT IN (0,1)
           OR business_residential_code IS NULL OR business_residential_code NOT IN ('B','R','X')
           OR max_advertised_download_speed IS NULL OR max_advertised_upload_speed IS NULL;
        ${aggregate}
        DETACH snapshot;`);
    }
    const complete = await openSqliteHandle(target);
    try {
      complete
        .prepare('INSERT INTO release VALUES (?,?)')
        .run(iso(mapRelease.slice(0, 8)), iso(mapRelease.slice(9)));
      complete.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;');
    } finally {
      complete.close();
    }
    await rename(target, join(dir, `bdc-${mapRelease}.sqlite`));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const dir = resolve(process.env.FCC_MIRROR_PATH || 'data/fcc-mirror');
  await mkdir(dir, { recursive: true });
  const response = await fetch(`${archive}/metadata/manifests/manifest.json`, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok)
    throw new Error(`BDC manifest unavailable (HTTP ${response.status}). Retry later.`);
  const file = latestRelease(await response.json());
  if (existsSync(join(dir, `bdc-${file.map_release}.sqlite`))) {
    console.log(`Already indexed ${file.map_release}.`);
  } else {
    console.log(`Checking ${file.filename} against the Virginia Tech manifest.`);
    await download(dir, file);
    await buildIndex(dir, file.filename, file.map_release);
    console.log(`Indexed ${file.map_release}. Restart the server to load it.`);
  }
}
