/**
 * @fileoverview Types for the FCC Geo API service.
 * @module services/geo-api/types
 */

/** Raw intersection element returned inside `Block.intersection` when `showall=true`. */
export interface GeoApiBlockIntersection {
  /** Upstream Area API misspells the key as `FIPF` in `Block.intersection`. */
  FIPF?: string | null;
  /** Fallback key in case the FCC corrects the upstream typo to `FIPS`. */
  FIPS?: string | null;
}

/** Raw response from FCC Geo API `/api/census/block/find`. */
export interface GeoApiBlockResponse {
  Block?: {
    FIPS?: string | null;
    bbox?: number[] | null;
    intersection?: GeoApiBlockIntersection[] | null;
  } | null;
  County?: {
    FIPS?: string | null;
    name?: string | null;
  } | null;
  executionTime?: string;
  isError?: boolean;
  messages?: string[];
  State?: {
    FIPS?: string | null;
    code?: string | null;
    name?: string | null;
  } | null;
  status?: string;
}

/**
 * Normalized census block location result. The Area API does not echo the
 * census vintage it resolved against, so `censusVintage` records the year the
 * request pinned — the decennial census whose block boundaries `blockFips`
 * belongs to.
 */
export interface BlockLocation {
  blockFips: string;
  /**
   * All distinct 15-digit census blocks intersecting the queried coordinate,
   * in upstream order with `blockFips` first. Present only when two or more
   * distinct blocks meet at the point; may span counties or states while
   * county and state fields describe `blockFips`.
   */
  boundaryBlocks?: string[];
  censusVintage: string;
  countyFips: string;
  countyName: string;
  stateCode: string;
  stateFips: string;
  stateName: string;
}
