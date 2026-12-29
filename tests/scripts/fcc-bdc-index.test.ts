/**
 * @fileoverview Exercise the BDC importer against a tiny Parquet release with overlapping offers.
 * @module tests/scripts/fcc-bdc-index.test
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { expect, it } from 'vitest';
import { buildIndex, latestRelease } from '../../scripts/fcc-bdc-index.js';

const entry = (release: string) => ({
  map_release: release,
  filename: `nbm_${release}_zstd.parquet`,
  url: `https://broadband.cs.vt.edu/data/nbm_${release}_zstd.parquet`,
  sha256: 'a'.repeat(64),
  size_bytes: 1,
});

it('selects by filing and then revision and refuses untrusted filenames or URLs', () => {
  const newest = entry('20260630_20261222');
  expect(
    latestRelease({ entries: [entry('20260630_20261208'), newest, entry('20251231_20261223')] }),
  ).toEqual(newest);
  for (const change of [
    { url: 'https://example.org/bad' },
    { filename: '../bad' },
    { sha256: 'a' },
    { map_release: '20261332_20261222' },
  ]) {
    expect(() => latestRelease({ entries: [{ ...newest, ...change }] })).toThrow();
  }
});

it('counts each location once and requires both speeds on a single qualifying offer', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bdc-import-'));
  try {
    execFileSync(
      'duckdb',
      [
        '-bail',
        '-c',
        `COPY (SELECT '01' AS state_fips, '01001000100100' || b AS block_geoid, location_id, 130258 AS provider_id, 'A|B' AS brand_name, technology, down AS max_advertised_download_speed, up AS max_advertised_upload_speed, low_latency, market AS business_residential_code FROM (VALUES
      ('1',1,50,100,20,1,'B'), ('1',1,50,25,10,0,'R'), ('1',1,10,25,3,1,'X'),
      ('1',2,50,100,2,1,'X'), ('1',2,50,20,30,1,'X'),
      ('2',3,72,25,3,1,'X'), ('2',4,71,1000,1000,0,'R'), ('2',4,61,100,20,1,'R'),
      ('2',4,70,100,20,1,'R'), ('2',4,0,100,20,1,'R')
    ) AS t(b,location_id,technology,down,up,low_latency,market)) TO 'test.parquet' (FORMAT PARQUET)`,
      ],
      { cwd: dir, timeout: 10000 },
    );
    await buildIndex(dir, 'test.parquet', '20260630_20261222');
    const db = await openSqliteHandle(join(dir, 'bdc-20260630_20261222.sqlite'));
    try {
      for (const id of ['01', '01001', '01001000100']) {
        expect(
          db
            .prepare('SELECT total, served, underserved, unserved FROM locations WHERE geoid=?')
            .get(id),
        ).toEqual({ total: 4, served: 1, underserved: 1, unserved: 2 });
      }
      expect(
        db
          .prepare("SELECT * FROM providers WHERE geoid='010010001001001' AND technology='50'")
          .get(),
      ).toMatchObject({
        locations: 2,
        down: 100,
        up: 30,
        low_latency: 1,
        residential: 1,
        business: 1,
      });
    } finally {
      db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
