/**
 * @fileoverview Types for the FCC BDC Public Data API service.
 * @module services/bdc-api/types
 */

import { z } from '@cyanheads/mcp-ts-core';
import { AREA_TABLE_BY_DATE } from '../open-data/area-filing-periods.js';

/** BDC API response envelope. */
export const bdcApiEnvelopeSchema = z.object({
  data: z.unknown().optional(),
  status: z.string().min(1),
  status_code: z.int().min(100).max(599),
});

/** Manifest types returned by /listAsOfDates. */
export const BDC_DATA_TYPES = ['availability', 'challenge'] as const;
export type BdcDataType = (typeof BDC_DATA_TYPES)[number];

/** Manifest categories published by the FCC Public Data API. */
export const AVAILABILITY_CATEGORIES = ['Summary', 'State', 'Provider'] as const;
export const CHALLENGE_CATEGORIES = [
  'Fabric Challenge - In Progress',
  'Fabric Challenge - Resolved',
  'Fixed Challenge - Cumulative',
  'Fixed Challenge - In Progress',
  'Fixed Challenge - Resolved',
  'Mobile Challenge - In Progress',
  'Mobile Challenge - Resolved',
  'Mobile Verification - In Progress',
  'Mobile Verification - Resolved',
  'Mobile Audit - In Progress',
  'Mobile Audit - Resolved',
  'Fixed Verification - In Progress',
  'Fixed Verification - Resolved',
] as const;

/** Typed dates and both legacy forms of /listAsOfDates. */
export const bdcAsOfDatesSchema = z.array(
  z.union([
    z.iso.date(),
    z.object({
      as_of_date: z.iso.date(),
      data_type: z.enum(BDC_DATA_TYPES).nullish(),
      publication_date: z.string().nullish(),
    }),
  ]),
);

const fileId = z.union([z.string().min(1), z.int().nonnegative()]).transform(String);
const count = z
  .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.int().nonnegative());

/** Wire fields common to the availability and challenge manifests, including legacy aliases. */
export const bdcDownloadFilesSchema = z.array(
  z.object({
    as_of_date: z.string().nullish(),
    category: z.string().nullish(),
    download_url: z.string().nullish(),
    file_id: fileId.nullish(),
    file_name: z.string().nullish(),
    file_size: count.nullish(),
    file_type: z.string().nullish(),
    id: fileId.nullish(),
    name: z.string().nullish(),
    provider_name: z.string().nullish(),
    record_count: count.nullish(),
    state_abbr: z.string().nullish(),
    state_fips: z
      .string()
      .regex(/^\d{2}$/)
      .nullish(),
    state_name: z.string().nullish(),
    subcategory: z.string().nullish(),
    technology_type: z.string().nullish(),
    url: z.string().nullish(),
  }),
);

/** Normalized filing period entry. */
export interface FilingPeriod {
  asOfDate: string;
  dataType?: BdcDataType;
  publicationDate?: string;
  source: 'form477' | 'bdc';
}

/** Normalized download file entry. */
export interface DownloadFile {
  asOfDate: string;
  category: string;
  downloadUrl: string;
  fileId: string;
  fileName: string;
  fileSizeBytes?: number;
  providerName?: string;
  recordCount?: number;
  stateAbbr?: string;
  stateFips?: string;
  stateName?: string;
  subcategory?: string;
  technologyType?: string;
}

/**
 * First as-of date the Broadband Data Collection covers. Anything earlier is a
 * Form 477 filing period, served by the Open Data tools rather than the BDC
 * download manifests, so a date below this is rejected without credentials or a
 * network call. Which dates BDC has published *since* is only knowable from the
 * credentialed `/listAsOfDates` endpoint.
 */
export const BDC_FIRST_AS_OF_DATE = '2022-06-30';

/** Public Area Table dates and earlier Form 477 filing periods. */
export const FORM477_PERIODS: FilingPeriod[] = [
  ...Object.keys(AREA_TABLE_BY_DATE).map((asOfDate) => ({ asOfDate, source: 'form477' as const })),
  { asOfDate: '2016-06-30', source: 'form477' },
  { asOfDate: '2015-12-31', source: 'form477' },
  { asOfDate: '2015-06-30', source: 'form477' },
];
