/**
 * @fileoverview Canonical technology combinations and speed pairs for FCC Area Tables.
 * @module services/open-data/area-filters
 */

/** Every nonempty alphabetical combination of the Area Table's six technology letters. */
export const AREA_TECH_FILTERS = [
  'a',
  'ac',
  'acf',
  'acfo',
  'acfos',
  'acfosw',
  'acfow',
  'acfs',
  'acfsw',
  'acfw',
  'aco',
  'acos',
  'acosw',
  'acow',
  'acs',
  'acsw',
  'acw',
  'af',
  'afo',
  'afos',
  'afosw',
  'afow',
  'afs',
  'afsw',
  'afw',
  'ao',
  'aos',
  'aosw',
  'aow',
  'as',
  'asw',
  'aw',
  'c',
  'cf',
  'cfo',
  'cfos',
  'cfosw',
  'cfow',
  'cfs',
  'cfsw',
  'cfw',
  'co',
  'cos',
  'cosw',
  'cow',
  'cs',
  'csw',
  'cw',
  'f',
  'fo',
  'fos',
  'fosw',
  'fow',
  'fs',
  'fsw',
  'fw',
  'o',
  'os',
  'osw',
  'ow',
  's',
  'sw',
  'w',
] as const;

/** Technology definitions from the FCC Area Table metadata, distinct from deployment technology codes. */
export const AREA_TECH_DESCRIPTION =
  'Any nonempty alphabetical combination of a=ADSL/DSL, c=cable, f=fiber, o=other (symmetric DSL, other copper, power line), s=satellite, w=fixed wireless. Default acfow excludes satellite; explicit acfosw includes every technology. acfow includes all fixed wireless and is not an exact program-technology eligibility filter.';

/** Speed is keyed by download Mbps; the FCC metadata defines each corresponding upload threshold. */
export const AREA_SPEED_DESCRIPTION =
  'Download key for a download/upload threshold pair in Mbps: 0.2=0.2/0.2, 4=4/1, 10=10/1, 25=25/3, 100=100/10, 250=250/25, 1000=1000/100. These historical population aggregates cannot establish current BEAD eligibility or address service; 100/10 does not establish 100/20 availability.';

/** Canonical urban/rural segment filter values for FCC Area Tables. */
export const AREA_URBAN_RURAL_FILTERS = ['all', 'R', 'U'] as const;

/** Canonical tribal/non-tribal segment filter values for FCC Area Tables. */
export const AREA_TRIBAL_FILTERS = ['all', 'T', 'N'] as const;

/** Shared urban/rural segment filter description with 2010 Census (SF-1) provenance. */
export const AREA_URBAN_RURAL_DESCRIPTION =
  'Filter to urban ("U") or rural ("R") areas only, or "all" for both combined. Urban/rural splits come from 2010 Census (SF-1) data.';

/** Shared tribal/non-tribal segment filter description with 2010 Census (SF-1) provenance. */
export const AREA_TRIBAL_DESCRIPTION =
  'Filter to tribal ("T") or non-tribal ("N") areas, or "all" for both combined. Use "T" to assess Native American connectivity gaps. Tribal/non-tribal splits come from 2010 Census (SF-1) data.';

/** Returns true when a geography's selected Area Table segment has positive population. */
export function hasSegmentPopulation(area: { readonly total: number }): boolean {
  return area.total > 0;
}
