/**
 * @fileoverview Generate the June 2021 provider index from a verified full Form 477 mirror.
 * @module scripts/generate-provider-index
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import type { z } from '@cyanheads/mcp-ts-core';
import { getServerConfig } from '@/config/server-config.js';
import { providerAliasKey } from '@/services/open-data/mirror/provider-alias-repair.js';
import { ALL_STATE_FIPS } from '@/services/open-data/mirror/state-fips.js';
import { FULL_SCOPE, stateScope } from '@/services/open-data/mirror/stores.js';
import { providerGroup, providerIndexUrl } from '@/services/open-data/provider-index.js';

const projection = providerGroup.omit({ counties: true }).extend({
  county: providerGroup.shape.counties.element,
});

/** Sort by the mirror's provider dimension key for reproducible first-name selection. */
export function generateProviderIndex(rows: unknown[]) {
  const groups = new Map<string, z.infer<typeof providerGroup>>();
  for (const row of rows) {
    const { county, ...fields } = projection.parse(row);
    const { hoconum, stateabbr, techcode, holdingcompanyname, consumer, business } = fields;
    const key = providerAliasKey(
      hoconum,
      stateabbr,
      techcode,
      holdingcompanyname,
      consumer,
      business,
    );
    const group = groups.get(key);
    if (group) group.counties.push(county);
    else groups.set(key, { ...fields, counties: [county] });
  }
  if (!groups.size) throw new Error('The deployment projection is empty.');
  const ordered = [...groups]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, group]) => group);
  for (const group of ordered) group.counties.sort();
  mkdirSync(new URL('.', providerIndexUrl), { recursive: true });
  writeFileSync(providerIndexUrl, gzipSync(JSON.stringify(ordered), { level: 9 }));
  console.log(`Wrote ${rows.length} distinct filings in ${ordered.length} groups.`);
}

if (import.meta.main) {
  using db = new DatabaseSync(join(getServerConfig().mirrorPath, 'deployment.sqlite'), {
    readOnly: true,
  });
  const covered = db.prepare('SELECT scope FROM mirror_coverage WHERE scope = ?');
  const verified = db.prepare('SELECT scope FROM mirror_coverage WHERE scope = ? AND verified = 1');
  if (!covered.get(FULL_SCOPE) || !ALL_STATE_FIPS.every((fips) => verified.get(stateScope(fips)))) {
    throw new Error('A verified full Form 477 deployment mirror is required.');
  }
  generateProviderIndex(
    db
      .prepare(`
    SELECT DISTINCT substr(blockcode,1,5) AS county, hoconum, holdingcompanyname,
      stateabbr, techcode, consumer, business FROM deployment
  `)
      .all(),
  );
}
