/**
 * @fileoverview Types for the FCC Open Data (Socrata) service.
 * @module services/open-data/types
 */

import {
  AREA_TABLE_BY_DATE,
  DEPLOYMENT_TABLE_BY_DATE,
  LATEST_AREA_FILING_DATE,
  PROVIDER_TABLE_BY_DATE,
} from './area-filing-periods.js';

/** Dataset IDs on opendata.fcc.gov for Form 477 data. */
export const DATASET_IDS = {
  /** Block-level deployment: provider × block × technology × speed (Jun 2021) */
  DEPLOYMENT: DEPLOYMENT_TABLE_BY_DATE[LATEST_AREA_FILING_DATE],
  /** Area table: population by provider-count × speed tier × urban/rural × tribal (Jun 2021) */
  AREA_TABLE: AREA_TABLE_BY_DATE[LATEST_AREA_FILING_DATE],
  /** Provider summary table: national totals by tech × speed tier (Jun 2021) */
  PROVIDER_SUMMARY: PROVIDER_TABLE_BY_DATE[LATEST_AREA_FILING_DATE],
  /** Geography lookup: GEOID → name, centroid, bounding box */
  GEOGRAPHY_LOOKUP: 'v5vt-e7vw',
} as const;

/**
 * Expected FIPS GEOID digit length per geography type. Single source for the
 * shape rules so the tools sharing geoidShapeError cannot drift. `nation` (no
 * ID) and `tribal` (a letter suffix) have no digit-only shape.
 */
const GEOID_DIGIT_LENGTHS: Record<string, number> = {
  state: 2,
  county: 5,
  cd: 4,
  cbsa: 5,
  place: 7,
};

/**
 * Validates a GEOID's shape against its geography type. Returns a targeted,
 * correction-bearing message on mismatch, or undefined when the shape is valid
 * or the type has no shape rule (`nation`). Does not verify the
 * GEOID exists — existence stays an upstream lookup concern.
 */
export function geoidShapeError(geographyType: string, geographyId: string): string | undefined {
  if (geographyType === 'tribal') {
    if (/^\d{4}[RT]$/.test(geographyId)) return;
    return `geography_id "${geographyId}" must be four digits followed by uppercase R or T for geography_type="tribal". Find a tribal GEOID by name with fcc_search_geographies.`;
  }
  const expected = GEOID_DIGIT_LENGTHS[geographyType];
  if (expected === undefined) return;
  if (geographyId.length === expected && /^\d+$/.test(geographyId)) return;
  if (geographyType === 'state' && /^\d{5}$/.test(geographyId)) {
    return `geography_id "${geographyId}" is 5 digits — that's a county FIPS. For geography_type="state" use the 2-digit state prefix ("${geographyId.slice(0, 2)}"), or set geography_type="county".`;
  }
  const actual = /^\d+$/.test(geographyId)
    ? `is ${geographyId.length} digits`
    : 'is not all digits';
  return `geography_id "${geographyId}" ${actual} — geography_type="${geographyType}" expects a ${expected}-digit FIPS GEOID.`;
}

/** Raw row from the deployment table (jdr4-3q4p). Socrata returns all fields as strings. */
export interface RawDeploymentRow {
  blockcode?: string;
  business?: string;
  consumer?: string;
  dbaname?: string;
  frn?: string;
  hoconum?: string;
  holdingcompanyname?: string;
  maxaddown?: string;
  maxadup?: string;
  provider_id?: string;
  providername?: string;
  stateabbr?: string;
  techcode?: string;
}

/** Raw row from a Form 477 Area Table. */
export interface RawAreaRow {
  has_0?: string;
  has_1?: string;
  has_2?: string;
  has_3more?: string;
  id?: string;
  speed?: string;
  tech?: string;
  tribal_non?: string;
  type?: string;
  urban_rural?: string;
}

/** Raw row from a grouped provider query on the deployment table. */
export interface RawProviderRow {
  hoconum?: string;
  holdingcompanyname?: string;
  stateabbr?: string;
  techcode?: string;
}

/**
 * Raw row from the provider summary table (yd9y-6jqe) — one row per holding
 * company × technology, with marginal population counts by download and upload
 * speed. The table has no holding-company name column; resolve
 * names from the deployment table.
 */
export interface RawProviderSummaryRow extends Partial<Record<ProviderUploadTierColumn, string>> {
  d_1?: string;
  d_2?: string;
  d_3?: string;
  d_4?: string;
  d_5?: string;
  d_6?: string;
  d_7?: string;
  d_8?: string;
  hoconum?: string;
  /** Individual Form 477 technology code, or one of {@link PROVIDER_SUMMARY_ROLLUP_TECHS}. */
  tech?: string;
}

/**
 * The `tech` values that roll several technologies together, per the dataset's
 * own column definition: "all = any type; adsl = 10, 11, 12; cable = 40, 41,
 * 42, 43; other = 0, 20, 30, 90". Each one overlaps the individual technology
 * rows beside it, so any total summed across rows counts the same covered
 * population several times over. `all` is the FCC's non-overlapping national
 * figure; the rest of the set exists to be excluded.
 */
export const PROVIDER_SUMMARY_ROLLUP_TECHS: ReadonlySet<string> = new Set([
  'all',
  'adsl',
  'cable',
  'other',
]);

/** Raw row from the geography lookup table (v5vt-e7vw). */
export interface RawGeographyRow {
  geoid?: string;
  name?: string;
  type?: string;
}

/** Geography types discoverable by name in the FCC geography lookup. */
export const GEOGRAPHY_TYPES = ['state', 'county', 'cd', 'place', 'cbsa', 'tribal'] as const;

/** A distinct named geography in the FCC geography lookup for a filing year. */
export interface GeographyMatch {
  geography_id: string;
  geography_type: (typeof GEOGRAPHY_TYPES)[number];
  name: string;
}

/** One bounded geography page; continuation exists only after a lookahead match. */
export interface GeographySearchResult {
  geographies: GeographyMatch[];
  nextOffset?: number;
}

/** Normalized deployment record for fcc_search_availability. */
export interface DeploymentRecord {
  blockFips: string;
  business: boolean;
  consumer: boolean;
  dbaName?: string;
  frn?: string;
  hoconum: string;
  holdingCompanyName: string;
  maxDownloadMbps: number;
  maxUploadMbps: number;
  providerId: string;
  providerName: string;
  stateAbbr: string;
  techCode: string;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Deterministically orders block deployment offerings by requested block order,
 * then hoconum, techCode, providerId, dbaName, download/upload speeds, and
 * consumer/business flags across both live and mirror paths.
 */
export function sortDeploymentRecords<
  T extends Pick<
    DeploymentRecord,
    | 'blockFips'
    | 'hoconum'
    | 'techCode'
    | 'providerId'
    | 'dbaName'
    | 'maxDownloadMbps'
    | 'maxUploadMbps'
    | 'consumer'
    | 'business'
  >,
>(records: readonly T[], requestedBlocks: readonly string[]): T[] {
  const blockOrder = new Map(requestedBlocks.map((fips, index) => [fips, index]));
  return records.toSorted((a, b) => {
    const aBlock = blockOrder.get(a.blockFips) ?? Number.MAX_SAFE_INTEGER;
    const bBlock = blockOrder.get(b.blockFips) ?? Number.MAX_SAFE_INTEGER;
    if (aBlock !== bBlock) return aBlock - bBlock;
    return (
      compareStrings(a.blockFips, b.blockFips) ||
      compareStrings(a.hoconum, b.hoconum) ||
      compareStrings(a.techCode, b.techCode) ||
      compareStrings(a.providerId, b.providerId) ||
      compareStrings(a.dbaName ?? '', b.dbaName ?? '') ||
      a.maxDownloadMbps - b.maxDownloadMbps ||
      a.maxUploadMbps - b.maxUploadMbps ||
      Number(a.consumer) - Number(b.consumer) ||
      Number(a.business) - Number(b.business)
    );
  });
}

/** Population counts for one geography, summed across its area-table segments. */
export interface AreaStats {
  id: string;
  noCoverage: number;
  oneProvider: number;
  threeOrMore: number;
  total: number;
  twoProviders: number;
}

/**
 * Result of a type-wide area scan. `scanTruncated` says whether the raw row
 * read behind `stats` reached the end of the upstream match: when it is true
 * the stats cover only the rows that fit under `scanRowCap`, and any caller
 * ranking or counting them must disclose that rather than present a prefix as
 * the complete set.
 */
export interface AreaScanResult {
  cbsaMembership?: { names: Map<string, string>; unresolvedIds: string[] };
  scanRowCap: number;
  scanTruncated: boolean;
  stats: AreaStats[];
}

/** Normalized area summary for a geography × segment. */
export interface AreaSegment {
  coveragePct: number;
  population: {
    noCoverage: number;
    oneProvider: number;
    twoProviders: number;
    threeOrMore: number;
    total: number;
  };
  tribal: 'T' | 'N';
  unservedPct: number;
  urbanRural: 'R' | 'U';
}

/**
 * One holding company's complete national footprint — every state it filed
 * deployments in and every technology code it deployed, across the whole
 * Form 477 corpus rather than whatever rows a search window happened to read.
 * Both lists are sorted; a company with no deployment rows has two empty ones.
 */
export interface ProviderFootprint {
  states: string[];
  techs: string[];
}

/** Filing-level predicates applied before grouping deployments by holding company. */
export interface ProviderSearchFilters {
  countyFips?: string;
  market?: 'consumer' | 'business';
  nameSearch?: string;
  state?: string;
  techCodes?: string[];
}

/**
 * Normalized provider record for fcc_search_providers. `statesServed` and
 * `techCodes` are the company's whole national footprint, resolved per company
 * — never the subset a bounded search window happened to expose, and never
 * narrowed to the search's own state or technology filter.
 */
export interface ProviderRecord {
  hoconum: string;
  holdingCompanyName: string;
  statesServed: string[];
  techCodes: string[];
}

/**
 * Result of a provider search. `scanTruncated` says whether the raw row read
 * behind `providers` reached the end of the upstream match: when it is true the
 * search saw only the rows that fit under `scanRowCap`, so `providers` is a
 * sample of the holding companies matching the query and `matched` counts only
 * what that sample contained rather than the true number of matches. The sample
 * is of *which* companies come back; each one that does carries its complete
 * footprint.
 */
export interface ProviderSearchResult {
  /**
   * Distinct holding companies the scan found, before offset/limit trimmed the
   * returned list. The true match count only when `scanTruncated` is false.
   */
  matched: number;
  providers: ProviderRecord[];
  scanRowCap: number;
  scanTruncated: boolean;
}

/**
 * Every technology code the Form 477 deployment table emits, in the order the
 * dataset's own `techcode` column definition lists them. Single source for the
 * technology filters the tools expose, so an accepted code always has a label.
 */
export const TECH_CODES = [
  '0',
  '10',
  '11',
  '12',
  '20',
  '30',
  '40',
  '41',
  '42',
  '43',
  '50',
  '60',
  '70',
  '90',
] as const;

export type TechCode = (typeof TECH_CODES)[number];

/**
 * FCC Form 477 technology code labels, per the deployment dataset's `techcode`
 * column definition (jdr4-3q4p): "10=Asymetrical xDSL | 11=ADSL2 | 12=VDSL |
 * 20=Symetrical xDSL | 30=Other Copper Wireline | 40=Cable Modem | 41=Cable
 * Modem-DOCSIS1,1.1, and 2.0 | 42=Cable Modem-DOCSIS 3.0 | 43=Cable
 * Modem-DOCSIS 3.1 | 50=Optical Carrier/Fiber to the End User | 60=Satellite |
 * 70=Terrestrial Fixed Wireless | 90=Electric Power Line | 0=All Other". The
 * `satisfies` clause makes an unlabeled {@link TECH_CODES} entry a type error;
 * the index signature keeps lookups by a raw upstream code assignable, since
 * the dataset can emit a code its own definition does not document.
 */
export const TECH_CODE_LABELS: Record<string, string> = {
  '0': 'All other',
  '10': 'DSL (ADSL)',
  '11': 'DSL (ADSL2)',
  '12': 'DSL (VDSL)',
  '20': 'DSL (symmetric xDSL)',
  '30': 'Other copper wireline',
  '40': 'Cable modem',
  '41': 'Cable modem (DOCSIS 1, 1.1, 2.0)',
  '42': 'Cable modem (DOCSIS 3.0)',
  '43': 'Cable modem (DOCSIS 3.1)',
  '50': 'Fiber to premises',
  '60': 'Satellite',
  '70': 'Fixed wireless',
  '90': 'Electric power line',
} satisfies Record<TechCode, string>;

/** Per-technology population counts from one individual Form 477 Provider Table row. */
export interface ProviderTechnologyPopulation {
  speedTierPopulation: Record<string, number>;
  techCode: string;
  uploadSpeedTierPopulation: Record<string, number>;
}

/** National coverage profile for one holding company at a Form 477 filing date. */
export interface ProviderSummary {
  hoconum: string;
  holdingCompanyName: string;
  speedTierPopulation: Record<string, number>;
  techCodes: string[];
  technologyPopulation: ProviderTechnologyPopulation[];
  uploadSpeedTierPopulation: Record<string, number>;
}

/**
 * Download speed thresholds for the provider summary's `d_1`–`d_8` columns, as
 * published in the dataset's own column descriptions (yd9y-6jqe).
 */
export const SPEED_TIER_LABELS = {
  d_1: '0.2 Mbps or any',
  d_2: '4 Mbps',
  d_3: '10 Mbps',
  d_4: '25 Mbps',
  d_5: '100 Mbps',
  d_6: '250 Mbps',
  d_7: '500 Mbps',
  d_8: '1000 Mbps',
} as const;

/** The FCC provider summary's download population fields. */
type ProviderDownloadTierColumn = keyof typeof SPEED_TIER_LABELS;

/** Download population fields in FCC threshold order. */
export const DOWNLOAD_SPEED_TIER_COLUMNS = Object.keys(
  SPEED_TIER_LABELS,
) as ProviderDownloadTierColumn[];

/** Upload thresholds as published in the FCC provider summary column descriptions. */
export const UPLOAD_SPEED_TIER_LABELS = {
  u_1: '0.2 Mbps or any',
  u_2: '1 Mbps',
  u_3: '3 Mbps',
  u_4: '10 Mbps',
  u_5: '25 Mbps',
  u_6: '100 Mbps',
  u_7: '250 Mbps',
  u_8: '500 Mbps',
  u_9: '1000 Mbps',
} as const;

/** The FCC provider summary's upload population fields. */
type ProviderUploadTierColumn = keyof typeof UPLOAD_SPEED_TIER_LABELS;

/** Upload population fields in FCC threshold order. */
export const UPLOAD_SPEED_TIER_COLUMNS = Object.keys(
  UPLOAD_SPEED_TIER_LABELS,
) as ProviderUploadTierColumn[];
