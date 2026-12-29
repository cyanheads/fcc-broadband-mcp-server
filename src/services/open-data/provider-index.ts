/**
 * @fileoverview Complete June 2021 provider filings grouped by alias and market.
 * @module services/open-data/provider-index
 */

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { z } from '@cyanheads/mcp-ts-core';
import { foldSearchName } from './name-fold.js';
import { type ProviderFootprint, type ProviderSearchFilters, TECH_CODES } from './types.js';

/** Each county in a group has at least one filing satisfying every field together. */
export const providerGroup = z.object({
  hoconum: z.string().regex(/^\d+$/),
  holdingcompanyname: z.string().min(1),
  stateabbr: z.string().length(2),
  techcode: z.enum(TECH_CODES),
  consumer: z.enum(['0', '1']),
  business: z.enum(['0', '1']),
  counties: z.array(z.string().regex(/^\d{5}$/)).min(1),
});

/** Relative to both src/services/open-data and dist/services/open-data. */
export const providerIndexUrl = new URL(
  '../../../assets/providers-2021-06.json.gz',
  import.meta.url,
);

function loadIndex() {
  const data = gunzipSync(readFileSync(providerIndexUrl)).toString('utf8');
  const groups = z.array(providerGroup).min(1).parse(JSON.parse(data));
  const names = new Map<string, string>();
  const footprints = new Map<string, ProviderFootprint>();
  const folded = new Map<string, string>();
  for (const group of groups) {
    const { hoconum, holdingcompanyname, stateabbr, techcode } = group;
    if (!names.has(hoconum)) names.set(hoconum, holdingcompanyname);
    if (!folded.has(holdingcompanyname))
      folded.set(holdingcompanyname, foldSearchName(holdingcompanyname));
    const footprint = footprints.get(hoconum) ?? { states: [], techs: [] };
    if (!footprint.states.includes(stateabbr)) footprint.states.push(stateabbr);
    if (!footprint.techs.includes(techcode)) footprint.techs.push(techcode);
    footprints.set(hoconum, footprint);
  }
  for (const { states, techs } of footprints.values()) {
    states.sort();
    techs.sort();
  }

  function search(filters: ProviderSearchFilters) {
    const name = filters.nameSearch?.trim() && foldSearchName(filters.nameSearch);
    const matches = new Map<string, (typeof groups)[number]>();
    for (const group of groups) {
      if (filters.state && group.stateabbr !== filters.state) continue;
      if (filters.techCodes?.length && !filters.techCodes.includes(group.techcode)) continue;
      if (filters.market && group[filters.market] !== '1') continue;
      if (name && !folded.get(group.holdingcompanyname)?.includes(name)) continue;
      if (filters.countyFips && !group.counties.includes(filters.countyFips)) continue;
      // The mirror orders county matches by filed name and nationwide matches by alias key.
      const first = matches.get(group.hoconum);
      if (!first || (filters.countyFips && group.holdingcompanyname < first.holdingcompanyname)) {
        matches.set(group.hoconum, group);
      }
    }
    return matches.values();
  }

  return { search, names, footprints };
}

let index: ReturnType<typeof loadIndex> | undefined;

/** Load once on the first request requiring the bundled snapshot. */
export function getProviderIndex() {
  index ??= loadIndex();
  return index;
}
