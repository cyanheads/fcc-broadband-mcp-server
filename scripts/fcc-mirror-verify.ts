/**
 * @fileoverview Verifies the local Form 477 mirror: per-store sync state, row
 * counts, SQLite integrity checks, and the coverage roster (which states are
 * fully ingested, whether the full-corpus marker is present).
 *
 * Usage: bun run mirror:verify
 * @module scripts/fcc-mirror-verify
 */

import { getServerConfig } from '@/config/server-config.js';
import { ALL_STATE_FIPS, STATE_FIPS_TO_ABBR } from '@/services/open-data/mirror/state-fips.js';
import {
  closeForm477Stores,
  createForm477Stores,
  type Form477Stores,
  FULL_SCOPE,
  listCovered,
  providerAliasesReady,
  providerSummaryUploadReady,
} from '@/services/open-data/mirror/stores.js';

/** Reports coverage and integrity, including whether full-mirror provider data is ready. */
export async function verifyMirror(
  stores: Form477Stores,
  writeLine: (line: string) => void,
): Promise<boolean> {
  let ok = true;
  for (const [name, store] of Object.entries(stores)) {
    const state = name === 'providerDim' ? undefined : await store.readState();
    const count = await store.count();
    const integrity = await store.integrityCheck();
    if (!integrity.ok) ok = false;
    writeLine(
      `${name.padEnd(16)} status=${(state?.status ?? 'derived').padEnd(11)} rows=${String(count).padStart(10)} ` +
        `integrity=${integrity.ok ? 'ok' : `FAILED (${integrity.results.join('; ')})`}` +
        (state?.error ? ` lastError=${state.error}` : ''),
    );
  }

  const covered = await listCovered(stores.deployment);
  const coveredStates = covered
    .filter((s) => s.startsWith('state:'))
    .map((s) => s.slice('state:'.length));
  const full = covered.includes(FULL_SCOPE);

  writeLine(
    `\nCovered states (${coveredStates.length}/${ALL_STATE_FIPS.length}): ` +
      (coveredStates.map((f) => `${f}=${STATE_FIPS_TO_ABBR[f] ?? '?'}`).join(' ') || 'none'),
  );
  writeLine(`Full-corpus marker: ${full ? 'present' : 'absent'}`);
  const [aliasesReady, uploadReady] = await Promise.all([
    providerAliasesReady(stores),
    providerSummaryUploadReady(stores.providerSummary),
  ]);
  writeLine(
    `Provider aliases and markets: ${aliasesReady ? 'ready' : 'pending (run mirror:init to repair from local deployment rows)'}`,
  );
  writeLine(
    `Upload tiers: ${uploadReady ? 'ready' : 'pending (run mirror:init to import provider summary)'}`,
  );
  writeLine(
    full
      ? aliasesReady && uploadReady
        ? 'The mirror covers June 2021 block, area and provider data nationwide.'
        : 'The mirror covers June 2021 block and area data nationwide. Provider searches use the bundled index when needed. Pending profile data uses FCC Open Data.'
      : 'The mirror covers June 2021 block and area data in the listed states. Provider searches use the bundled index. Provider profiles and areas without a state prefix use FCC Open Data until full coverage.',
  );
  writeLine('Earlier Area Tables and geography names use FCC Open Data.');
  return ok && (!full || (aliasesReady && uploadReady));
}

if (import.meta.main) {
  const { mirrorPath } = getServerConfig();
  const stores = createForm477Stores(mirrorPath);
  try {
    console.log(`Mirror directory: ${mirrorPath}\n`);
    process.exitCode = (await verifyMirror(stores, console.log)) ? 0 : 1;
  } finally {
    await closeForm477Stores(stores);
  }
}
