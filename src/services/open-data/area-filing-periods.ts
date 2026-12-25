/**
 * @fileoverview Supported FCC Open Data Form 477 filing tables (Area, Provider, Deployment) and their response vintages.
 * @module services/open-data/area-filing-periods
 */

import { z } from '@cyanheads/mcp-ts-core';
import { blankAsUnset } from '@/mcp-server/tools/blank-as-unset.js';

/** The only Form 477 filing vintage served by the local mirror. */
export const LATEST_AREA_FILING_DATE = '2021-06-30';

/** Vintage label shared by the latest Form 477 Area, Provider, and Deployment snapshots. */
export const FORM477_SNAPSHOT_LABEL = 'June 2021 (latest Form 477 snapshot served here)';

/** Public Socrata Area Table IDs, newest filing first. June 2020 uses Status V2. */
export const AREA_TABLE_BY_DATE = {
  [LATEST_AREA_FILING_DATE]: 'xvwq-qtaj',
  '2020-12-31': 'ymd4-xaiz',
  '2020-06-30': 'wxit-5xtm',
  '2019-12-31': 'ws2a-amik',
  '2019-06-30': 'udcw-naqn',
  '2018-12-31': 'wucg-w9k9',
  '2018-06-30': 'cekp-f8tj',
  '2017-12-31': 'fnid-qg8r',
  '2017-06-30': 'yikn-7er3',
  '2016-12-31': 'xv2f-wqqz',
} as const;

export type AreaFilingDate = keyof typeof AREA_TABLE_BY_DATE;

/** Supported Form 477 filing dates in chronological (oldest-first) order. */
export const AREA_FILING_DATES_OLDEST_FIRST: readonly AreaFilingDate[] = (
  Object.keys(AREA_TABLE_BY_DATE) as AreaFilingDate[]
).reverse();

/** Discontinuity notice shared by pre-December-2020 Area Table reads and multi-filing histories. */
export const AREA_DISCONTINUITY_NOTICE =
  'The Form 477 Area Table series has a discontinuity at December 2020. Differences across that boundary cannot be attributed to coverage change alone.';

/** Public Socrata Provider Table IDs, newest filing first. June 2020 uses Status V2. */
export const PROVIDER_TABLE_BY_DATE = {
  [LATEST_AREA_FILING_DATE]: 'yd9y-6jqe',
  '2020-12-31': '2ra3-4jd4',
  '2020-06-30': 'bzun-59r8',
  '2019-12-31': '6nz8-czf5',
  '2019-06-30': 'emke-zy79',
  '2018-12-31': '9wyt-yvgw',
  '2018-06-30': 'm7z2-kzex',
  '2017-12-31': 'qqhe-xtyw',
  '2017-06-30': 'sh3h-3cea',
  '2016-12-31': 's8yu-gdgv',
} as const satisfies Record<AreaFilingDate, string>;

/** Public Socrata Deployment Table IDs, newest filing first. June 2020 uses Status V2. */
export const DEPLOYMENT_TABLE_BY_DATE = {
  [LATEST_AREA_FILING_DATE]: 'jdr4-3q4p',
  '2020-12-31': 'hicn-aujz',
  '2020-06-30': 'pp56-kd4g',
  '2019-12-31': 'whue-6pnt',
  '2019-06-30': 'c67e-jknh',
  '2018-12-31': 'kydr-hyy5',
  '2018-06-30': 'ehbi-rr4z',
  '2017-12-31': 'pq3u-a6vs',
  '2017-06-30': '9r8r-g7ut',
  '2016-12-31': 'b5f4-szwq',
} as const satisfies Record<AreaFilingDate, string>;

/** The advertised input enum is derived from the dataset routing table. */
export const areaFilingDateInput = blankAsUnset(
  z.enum(Object.keys(AREA_TABLE_BY_DATE) as AreaFilingDate[]).default(LATEST_AREA_FILING_DATE),
  'Form 477 filing date in YYYY-MM-DD format. Defaults to June 2021. See fcc_list_filing_periods for supported dates.',
);

/** Optional notice shared by the structured and text vintage fields. */
export const vintageNoticeOutput = z
  .string()
  .optional()
  .describe(
    'Comparability caveat for dates before December 2020 or multi-filing histories crossing the December 2020 discontinuity.',
  );

/** Labels the selected Area Table snapshot and flags the December 2020 discontinuity. */
export function areaVintage(asOfDate: AreaFilingDate, includeHistory = false) {
  return {
    dataVintage: asOfDate === LATEST_AREA_FILING_DATE ? FORM477_SNAPSHOT_LABEL : asOfDate,
    ...((asOfDate < '2020-12-31' || includeHistory) && {
      vintageNotice: AREA_DISCONTINUITY_NOTICE,
    }),
  };
}

/** Labels the selected Provider Table snapshot and flags the December 2020 discontinuity. */
export function providerVintage(asOfDate: AreaFilingDate) {
  return {
    dataVintage: asOfDate === LATEST_AREA_FILING_DATE ? FORM477_SNAPSHOT_LABEL : asOfDate,
    ...(asOfDate < '2020-12-31' && {
      vintageNotice:
        'The Form 477 Provider Table series has a discontinuity at December 2020. Differences across that boundary cannot be attributed to provider coverage change alone.',
    }),
  };
}
