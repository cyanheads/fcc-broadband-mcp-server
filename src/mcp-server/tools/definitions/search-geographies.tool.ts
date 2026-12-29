/**
 * @fileoverview Discover Form 477 geography IDs by literal name fragment for a filing year.
 * @module mcp-server/tools/definitions/search-geographies.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { fccDeadline } from '@/services/fcc-deadline.js';
import {
  areaFilingDateInput,
  LATEST_AREA_FILING_DATE,
} from '@/services/open-data/area-filing-periods.js';
import { getOpenDataService } from '@/services/open-data/open-data-service.js';
import { GEOGRAPHY_TYPES } from '@/services/open-data/types.js';
import { pageLimit } from '../page-limit.js';

const TOOL_NAME = 'fcc_search_geographies';
// 12,500 real lookup rows serialize to about 944 kB in structuredContent.
const page = pageLimit(TOOL_NAME, 12_500, 20);

export const searchGeographiesTool = tool(TOOL_NAME, {
  title: 'Search Geographies',
  description:
    'Find states, counties, congressional districts (cd), census places, CBSAs (metro areas), and tribal areas by case-insensitive literal name substring in the FCC geography lookup for the selected Form 477 filing year (June 2021 by default). Pass as_of_date to resolve IDs for an earlier filing when geography codes or boundaries differ across filings. Keep ambiguous matches distinct and choose the geography_type and geography_id to pass to fcc_get_coverage_summary. Include a location qualifier in name to narrow results; names do not establish exhaustive state membership. Always queries live FCC Open Data, even with the Form 477 mirror enabled, and needs no BDC credentials. Follow nextOffset until absent; no total match count is computed.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  input: z.object({
    name: z
      .string()
      .trim()
      .min(1)
      .describe(
        'Nonblank literal name fragment, such as "Casper, WY". Matching ignores case, accents, curly quotes, dash variants, and repeated whitespace; percent signs and underscores are literal characters, and abbreviations are not expanded ("Saint Louis" does not match "St. Louis").',
      ),
    geography_type: z
      .union([z.literal(''), z.enum(GEOGRAPHY_TYPES).describe('Geography type to discover.')])
      .optional()
      .describe(
        'Limit to state, county, cd, place, cbsa, or tribal; omit or leave blank to search all six.',
      ),
    as_of_date: areaFilingDateInput,
    limit: page.input,
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe('Zero-based match offset; start at 0, then use nextOffset.'),
  }),
  output: z.object({
    geographies: z
      .array(
        z
          .object({
            geography_type: z
              .enum(GEOGRAPHY_TYPES)
              .describe('Type to pass to fcc_get_coverage_summary.'),
            geography_id: z.string().describe('GEOID to pass to fcc_get_coverage_summary.'),
            name: z.string().describe('Name as recorded in the FCC lookup.'),
          })
          .describe('One distinct named geography.'),
      )
      .describe('Distinct named matches ordered by name, type, and GEOID.'),
    count: z.number().describe('Number of matches on this page, not a total.'),
    offset: z.number().describe('Zero-based match offset applied.'),
    nextOffset: z
      .number()
      .optional()
      .describe('Offset for the next page; absent on a final or empty page.'),
    dataVintage: z.string().describe('Geography lookup year.'),
  }),
  enrichment: {
    truncated: z.boolean().optional().describe('More matches remain after this page.'),
    shown: z.number().optional().describe('Matches shown on this page.'),
    cap: z.number().optional().describe('Page limit applied.'),
    notice: z
      .string()
      .optional()
      .describe('Page-size adjustment, empty-page guidance, or how to continue.'),
  },
  errors: [
    {
      reason: 'fcc_open_data_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: true,
      when: 'Required FCC Open Data reads exceed the shared 48 second deadline.',
      recovery: 'Retry the request later when FCC Open Data is available.',
    },
  ],
  async handler(input, ctx) {
    const { limit, notice } = page.apply(input.limit, ctx);
    using requestCtx = fccDeadline(ctx, () =>
      ctx.fail(
        'fcc_open_data_timeout',
        'FCC Open Data reads exceeded their shared 48 second deadline.',
      ),
    );
    const result = await getOpenDataService().searchGeographies(
      {
        ...(input.as_of_date !== LATEST_AREA_FILING_DATE && { asOfDate: input.as_of_date }),
        name: input.name,
        ...(input.geography_type && { geographyType: input.geography_type }),
        limit,
        offset: input.offset,
      },
      requestCtx,
    );
    if (result.geographies.length === 0) {
      const guidance =
        input.offset > 0
          ? 'No matches on this page. The offset may be past the end; restart at offset 0 or shorten the name fragment.'
          : 'No geographies matched. Try a shorter name fragment, remove geography_type, or check as_of_date.';
      ctx.enrich.notice(notice ? `${notice} ${guidance}` : guidance);
    } else if (result.nextOffset !== undefined) {
      const guidance = `This page reached limit ${limit}; more matches remain. Repeat with offset=${result.nextOffset}.`;
      ctx.enrich.truncated({
        shown: result.geographies.length,
        cap: limit,
        guidance: notice ? `${notice} ${guidance}` : guidance,
      });
    } else if (notice) {
      ctx.enrich.notice(notice);
    }
    return {
      ...result,
      count: result.geographies.length,
      offset: input.offset,
      dataVintage: input.as_of_date.slice(0, 4),
    };
  },
  format: (result) => [
    {
      type: 'text',
      text: [
        '## Geography Matches',
        `**Data Vintage:** ${result.dataVintage} | **Count:** ${result.count} | **Offset:** ${result.offset}`,
        ...result.geographies.map(
          (geo) =>
            `- ${geo.name} — geography_type=${geo.geography_type}, geography_id=${geo.geography_id}`,
        ),
        ...(result.nextOffset !== undefined ? [`**Next Offset:** ${result.nextOffset}`] : []),
      ].join('\n'),
    },
  ],
});
