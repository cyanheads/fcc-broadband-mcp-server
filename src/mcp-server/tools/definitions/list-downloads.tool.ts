/**
 * @fileoverview FCC BDC bulk download file lister — manifests for post-2022 data.
 * @module mcp-server/tools/definitions/list-downloads.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getBdcApiService } from '@/services/bdc-api/bdc-api-service.js';
import {
  AVAILABILITY_CATEGORIES,
  BDC_DATA_TYPES,
  CHALLENGE_CATEGORIES,
} from '@/services/bdc-api/types.js';
import { fccDeadline } from '@/services/fcc-deadline.js';
import { blankAsUnset } from '../blank-as-unset.js';
import { pageLimit } from '../page-limit.js';

const TOOL_NAME = 'fcc_list_downloads';
// 2,200 FCC availability example rows serialize to about 948 kB in content.
const page = pageLimit(TOOL_NAME, 2_200, 50);

export const listDownloadsTool = tool(TOOL_NAME, {
  title: 'List BDC Downloads',
  description:
    'Lists downloadable BDC data files for a specific as-of date — fixed availability by state and provider, mobile coverage, and challenge data — with file metadata (provider, state, technology, record count). ' +
    'Download URLs for FCC manifest entries require the username and hash_value request headers. GIS URLs select ESRI Shapefile format. ' +
    'Requires FCC BDC API credentials (FCC_BDC_USERNAME and FCC_BDC_HASH_VALUE). ' +
    'Use fcc_list_filing_periods first to determine valid as_of_date values (BDC dates start June 2022); a date that is not on the calendar, or that falls before the first BDC period, is rejected without credentials, while a well-formed date the BDC API does not publish is rejected once credentials let the published set be read. ' +
    'One as-of date can carry thousands of per-provider files, so results come back a page at a time: totalFiles counts every file matching the filters, the response reports the offset and the count on this page, and it carries a nextOffset to pass back for the following page until the last one, which omits it.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    as_of_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .describe(
        'BDC as-of date in YYYY-MM-DD format (e.g., "2024-06-30"). Get valid dates from fcc_list_filing_periods with include_bdc=true.',
      ),
    data_type: blankAsUnset(
      z.enum(BDC_DATA_TYPES).default('availability'),
      '"availability" = ISP-reported coverage files (by state and provider). "challenge" = consumer and government dispute records.',
    ),
    category: blankAsUnset(
      z.enum([...AVAILABILITY_CATEGORIES, ...CHALLENGE_CATEGORIES]).optional(),
      'File category for the selected data type. Summary, State, and Provider are availability categories. The other categories are for challenge data.',
    ),
    technology_type: blankAsUnset(
      z.enum(['Fixed Broadband', 'Mobile Broadband', 'Mobile Voice']).optional(),
      'Filter availability data to a specific technology type. Omit for challenge data.',
    ),
    state: blankAsUnset(
      z
        .string()
        .regex(/^[A-Za-z]{2}$/)
        .optional(),
      'Filter to one state\'s files (2-letter abbreviation, e.g., "WA").',
    ),
    provider_name: blankAsUnset(
      z.string().optional(),
      'Filter availability data by partial provider holding company name. Matching ignores case, accents, curly quotes, dash variants, and repeated whitespace; abbreviations are not expanded ("Saint Louis" does not match "St. Louis"). Omit for challenge data.',
    ),
    limit: page.input,
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe(
        'Zero-based index of the first file to return, within the files matching the filters. Start at 0 and follow the nextOffset each response carries.',
      ),
  }),

  output: z.object({
    files: z
      .array(
        z
          .object({
            fileId: z.string().describe('Unique file identifier.'),
            fileName: z.string().describe('File name, or an empty string when the FCC omits it.'),
            category: z.string().describe('File category (e.g., "State", "Provider", "Summary").'),
            subcategory: z.string().optional().describe('File subcategory when available.'),
            technologyType: z
              .string()
              .optional()
              .describe('Technology type covered (e.g., "Fixed Broadband", "Mobile Broadband").'),
            stateName: z.string().optional().describe('State name for state-level files.'),
            stateAbbr: z.string().optional().describe('State abbreviation for state-level files.'),
            stateFips: z
              .string()
              .optional()
              .describe('Two-digit state or territory FIPS code, including any leading zero.'),
            providerName: z.string().optional().describe('Provider name for provider-level files.'),
            fileSizeBytes: z.number().optional().describe('File size in bytes when available.'),
            recordCount: z
              .number()
              .optional()
              .describe('Number of records in the file when available.'),
            downloadUrl: z.string().describe('Direct download URL for the file.'),
            asOfDate: z.string().describe('As-of date for this file.'),
          })
          .describe('A downloadable BDC file entry.'),
      )
      .describe('Downloadable BDC files on this page, in the order the BDC API lists them.'),
    totalFiles: z
      .number()
      .describe(
        'Files matching the filters across every page, not just this one. Compare against the count enrichment field to see how much of the set this page holds.',
      ),
    asOfDate: z.string().describe('The queried as-of date.'),
    dataType: z.string().describe('Data type queried (availability or challenge).'),
  }),

  // Agent-facing success-path context: page window, applied filter echo, and
  // where this page sits in the matching set.
  enrichment: {
    offset: z.number().describe('Zero-based index of the first file on this page.'),
    pageSize: z.number().describe('Maximum files one page returns — the limit that was applied.'),
    count: z
      .number()
      .describe(
        'Files actually returned on this page. Zero both when nothing matched and when the offset is past the end; the notice says which.',
      ),
    nextOffset: z
      .number()
      .optional()
      .describe(
        'Offset to pass back for the next page. Omitted on the last page and when the offset is past the end.',
      ),
    truncated: z
      .boolean()
      .describe(
        'True when this page contains fewer files than totalFiles. Follow nextOffset only when it is present.',
      ),
    appliedFilters: z
      .object({
        asOfDate: z.string().describe('As-of date queried.'),
        dataType: z.string().describe('Data type queried.'),
        category: z
          .string()
          .optional()
          .describe('Category filter applied. Absent when not filtered.'),
        technologyType: z
          .string()
          .optional()
          .describe('Technology type filter applied. Absent when not filtered.'),
        state: z
          .string()
          .optional()
          .describe('State filter applied. Absent for all-state results.'),
        providerName: z
          .string()
          .optional()
          .describe('Provider name filter applied. Absent when not filtered.'),
      })
      .describe('Filters applied to this query.'),
    notice: z
      .string()
      .describe(
        'Where this page sits in the matching set, any page-size adjustment, and how to continue.',
      ),
  },

  enrichmentTrailer: {
    offset: { label: 'Offset' },
    pageSize: { label: 'Page size' },
    count: { label: 'Files on this page' },
    nextOffset: { label: 'Next offset' },
    truncated: { label: 'Partial result' },
    appliedFilters: {
      render: (filters) => {
        const lines = [
          `- **As-of date:** ${filters.asOfDate}`,
          `- **Data type:** ${filters.dataType}`,
        ];
        if (filters.category) lines.push(`- **Category:** ${filters.category}`);
        if (filters.technologyType) lines.push(`- **Technology:** ${filters.technologyType}`);
        if (filters.state) lines.push(`- **State:** ${filters.state}`);
        if (filters.providerName) lines.push(`- **Provider:** "${filters.providerName}"`);
        return `**Applied Filters:**\n${lines.join('\n')}`;
      },
    },
  },

  errors: [
    {
      reason: 'fcc_bdc_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: true,
      when: 'Required FCC BDC reads exceed the shared 48 second deadline.',
      recovery: 'Retry the request later when FCC BDC is available.',
    },
    {
      reason: 'credentials_required',
      code: JsonRpcErrorCode.Unauthorized,
      thrownBy: 'service',
      when: 'FCC_BDC_USERNAME or FCC_BDC_HASH_VALUE environment variables are not set.',
      recovery:
        'Set FCC_BDC_USERNAME and FCC_BDC_HASH_VALUE from the broadbandmap.fcc.gov "Manage API Access" page.',
    },
    {
      reason: 'invalid_as_of_date',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'The as_of_date is not a date on the calendar, falls before the first BDC filing period, or is not published for the requested data_type. The first two checks run without credentials; date and type membership uses the authenticated endpoint.',
      recovery:
        'Read the recovery hint and call fcc_list_filing_periods with include_bdc=true for published date and data type pairs.',
    },
    {
      reason: 'invalid_download_filters',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'The category belongs to a different data_type, or a challenge request supplies a technology_type or a nonempty provider_name.',
      recovery:
        'Use a category for the selected data_type. Only availability supports technology_type and provider_name.',
    },
  ],

  async handler(input, ctx) {
    const state = input.state?.toUpperCase();
    const providerName = input.provider_name?.trim() ? input.provider_name : undefined;
    const { limit, notice: clampNotice } = page.apply(input.limit, ctx);
    ctx.log.info('fcc_list_downloads', {
      asOfDate: input.as_of_date,
      dataType: input.data_type,
      limit,
      offset: input.offset,
    });

    const service = getBdcApiService();
    using requestCtx = fccDeadline(ctx, () =>
      ctx.fail('fcc_bdc_timeout', 'FCC BDC reads exceeded their shared 48 second deadline.'),
    );
    const { files, total } = await service.listDownloads(
      {
        asOfDate: input.as_of_date,
        dataType: input.data_type,
        ...(input.category !== undefined && { category: input.category }),
        ...(input.technology_type !== undefined && { technologyType: input.technology_type }),
        ...(state !== undefined && { state }),
        ...(providerName !== undefined && { providerName }),
        limit,
        offset: input.offset,
      },
      requestCtx,
    );

    ctx.log.info('fcc_list_downloads succeeded', {
      fileCount: files.length,
      totalFiles: total,
      asOfDate: input.as_of_date,
    });

    const nextOffset = input.offset + files.length;
    const hasMore = files.length > 0 && nextOffset < total;

    /*
     * An empty page is ambiguous on its own — nothing matched the filters and an
     * offset past the end look identical — so the notice names which of the two
     * it is, and otherwise says where the page sits and how to continue.
     */
    let notice: string;
    if (total === 0) {
      notice = `No files found for ${input.as_of_date} with the applied filters. Try removing category, technology, state, or provider filters, or verify the as_of_date with fcc_list_filing_periods.`;
    } else if (files.length === 0) {
      notice = `Offset ${input.offset} is past the end of the ${total} files matching the filters. Call again with offset=0 to start over.`;
    } else {
      const range = `${input.offset + 1}–${input.offset + files.length} of ${total}`;
      notice = hasMore
        ? `Showing files ${range}. Call again with offset=${nextOffset} for the next page.`
        : `Showing files ${range} — this is the last page.`;
    }

    const appliedFilters = {
      asOfDate: input.as_of_date,
      dataType: input.data_type,
      ...(input.category !== undefined && { category: input.category }),
      ...(input.technology_type !== undefined && { technologyType: input.technology_type }),
      ...(state !== undefined && { state }),
      ...(providerName !== undefined && { providerName }),
    };
    ctx.enrich({
      appliedFilters,
      offset: input.offset,
      pageSize: limit,
      count: files.length,
      ...(hasMore && { nextOffset }),
      truncated: files.length < total,
    });
    ctx.enrich.notice(clampNotice ? `${clampNotice} ${notice}` : notice);

    return {
      files,
      totalFiles: total,
      asOfDate: input.as_of_date,
      dataType: input.data_type,
    };
  },

  format: (result) => {
    const lines = [
      `## BDC Download Files — ${result.asOfDate}`,
      `**Data Type:** ${result.dataType} | **Showing:** ${result.files.length} of ${result.totalFiles} matching files`,
      '',
    ];

    if (result.files.length === 0) {
      // Same split the notice makes, so the two surfaces never disagree about
      // why a page came back empty.
      lines.push(
        result.totalFiles > 0
          ? `No files on this page — the offset is past the end of the ${result.totalFiles} matching files.`
          : 'No files found matching the filters.',
      );
    } else {
      for (const f of result.files) {
        lines.push(`### ${f.fileName || 'File name not provided'}`);
        lines.push(
          `**File ID:** ${f.fileId} | **Category:** ${f.category}${f.subcategory ? ` / ${f.subcategory}` : ''} | **As-Of Date:** ${f.asOfDate}`,
        );
        if (f.technologyType) lines.push(`**Technology:** ${f.technologyType}`);
        if (f.stateName && f.stateAbbr) lines.push(`**State:** ${f.stateName} (${f.stateAbbr})`);
        else if (f.stateName || f.stateAbbr) lines.push(`**State:** ${f.stateName || f.stateAbbr}`);
        if (f.stateFips) lines.push(`**State FIPS:** ${f.stateFips}`);
        if (f.providerName) lines.push(`**Provider:** ${f.providerName}`);
        if (f.recordCount !== undefined)
          lines.push(`**Records:** ${f.recordCount.toLocaleString()}`);
        lines.push(
          `**File Size:** ${f.fileSizeBytes !== undefined ? `${f.fileSizeBytes} bytes (${(f.fileSizeBytes / 1024 / 1024).toFixed(1)} MB)` : 'Not available'}`,
        );
        lines.push(
          `**Download URL:** ${f.downloadUrl ? `[Download file](${f.downloadUrl})` : 'Not available'}`,
        );
        lines.push('');
      }
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
