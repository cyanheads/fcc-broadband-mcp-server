/**
 * @fileoverview FCC underserved area finder — ranked list of areas by broadband gap.
 * @module mcp-server/tools/definitions/find-underserved.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { fccDeadline } from '@/services/fcc-deadline.js';
import {
  areaFilingDateInput,
  areaVintage,
  vintageNoticeOutput,
} from '@/services/open-data/area-filing-periods.js';
import {
  AREA_SPEED_DESCRIPTION,
  AREA_TECH_DESCRIPTION,
  AREA_TECH_FILTERS,
  AREA_TRIBAL_DESCRIPTION,
  AREA_TRIBAL_FILTERS,
  AREA_URBAN_RURAL_DESCRIPTION,
  AREA_URBAN_RURAL_FILTERS,
  hasSegmentPopulation,
} from '@/services/open-data/area-filters.js';
import { STATE_ABBR_TO_FIPS } from '@/services/open-data/mirror/state-fips.js';
import { geographyNameNotices, readOptionalNames } from '@/services/open-data/name-lookup.js';
import { getOpenDataService } from '@/services/open-data/open-data-service.js';
import { blankAsUnset } from '../blank-as-unset.js';
import { pageLimit } from '../page-limit.js';

const TOOL_NAME = 'fcc_find_underserved';
// A 1,000-area page can require 20 sequential name batches under the lookup deadline.
const page = pageLimit(TOOL_NAME, 1_000, 20);

export const findUnderservedTool = tool(TOOL_NAME, {
  title: 'Find Underserved Areas',
  description:
    'Finds geographic areas with limited or no broadband coverage at a given speed threshold, ranked by unserved population or unserved share of population. Supports historical population screening and broadband equity research across counties, congressional districts, places, CBSAs, and tribal areas; it cannot establish current BEAD eligibility or address service. Accepts a state abbreviation to narrow state-scoped types or runs nationwide (tribal areas are nationwide only). Defaults to rural areas where underservice is most concentrated and supports urban/rural and tribal segment filters. Uses historical FCC Form 477 filings (June 2021 by default). Follow nextOffset with the same filters until it is absent.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    as_of_date: areaFilingDateInput,
    state: blankAsUnset(
      z
        .string()
        .regex(/^[A-Za-z]{2}$/)
        .optional(),
      '2-letter USPS state or territory code (e.g., "WY", "MS", "PR") to limit scope. For CBSA, matches any state named in the filing-year title and uses figures for the whole CBSA. Cannot be combined with geography_type="tribal". An unrecognized code is rejected. Omit for nationwide search.',
    ),
    geography_type: blankAsUnset(
      z.enum(['county', 'cd', 'place', 'cbsa', 'tribal']).default('county'),
      'Geographic granularity for historical population screening. "county" = county. "cd" = congressional district. "place" = census-designated place. "cbsa" = metro area. "tribal" = tribal land area (cannot be combined with state).',
    ),
    speed_down: blankAsUnset(
      z.enum(['0.2', '4', '10', '25', '100', '250', '1000']).default('25'),
      AREA_SPEED_DESCRIPTION,
    ),
    tech_filter: blankAsUnset(z.enum(AREA_TECH_FILTERS).default('acfow'), AREA_TECH_DESCRIPTION),
    min_unserved_pop: z
      .number()
      .int()
      .min(0)
      .default(1)
      .describe(
        'Minimum population with no coverage to include. Defaults to 1, which keeps fully covered areas out of a ranking of underserved ones. Set to 0 to rank every populated area regardless of unserved population, or higher to drop small gaps (e.g., 500 keeps only areas with at least 500 unserved residents). Areas with zero population in the selected segment are always omitted.',
      ),
    urban_rural_filter: blankAsUnset(
      z.enum(AREA_URBAN_RURAL_FILTERS).default('R'),
      `Defaults to rural ("R") — where underservice is most concentrated. ${AREA_URBAN_RURAL_DESCRIPTION} Use "U" to find underserved urban areas (digital redlining research).`,
    ),
    tribal_filter: blankAsUnset(
      z.enum(AREA_TRIBAL_FILTERS).default('all'),
      AREA_TRIBAL_DESCRIPTION,
    ),
    sort_by: blankAsUnset(
      z.enum(['unserved_pop', 'unserved_pct']).default('unserved_pop'),
      '"unserved_pop" = rank by raw unserved population descending (default). "unserved_pct" = rank by unserved share of population descending (breaks ties by unserved headcount descending, then GEOID ascending). Raise min_unserved_pop when sorting by unserved_pct to keep very small areas out of top ranks.',
    ),
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe('Number of globally ranked matching areas to skip.'),
    limit: page.input,
  }),

  output: z.object({
    offset: z.number().describe('Number of ranked matching areas skipped.'),
    nextOffset: z.number().optional().describe('Next offset when another ranked page remains.'),
    areas: z
      .array(
        z
          .object({
            id: z.string().describe('FIPS GEOID of the geography.'),
            name: z
              .string()
              .optional()
              .describe('Human-readable geography name if resolved (e.g., "Pontotoc County, MS").'),
            rank: z
              .number()
              .describe('Rank in the sorted results (1 = highest unserved population or share).'),
            noCoverage: z
              .number()
              .describe('Population with zero providers at the given speed threshold.'),
            oneProvider: z.number().describe('Population with exactly one provider.'),
            twoProviders: z.number().describe('Population with exactly two providers.'),
            threeOrMore: z.number().describe('Population with three or more providers.'),
            total: z.number().describe('Total population in the geography.'),
            unservedPct: z.number().describe('Percentage of population with no coverage.'),
            coveragePct: z
              .number()
              .describe('Percentage of population with at least one provider.'),
            competitivePct: z
              .number()
              .describe('Percentage of population with two or more providers.'),
          })
          .describe('An underserved area ranked by the selected sort_by metric.'),
      )
      .describe('Ranked list of underserved areas.'),
    geographyType: z.string().describe('Geography type returned.'),
    speedDownMbps: z.number().describe('Speed threshold used in Mbps.'),
    urbanRuralFilter: z.string().describe('Urban/rural filter applied.'),
    tribalFilter: z.string().describe('Tribal/non-tribal filter applied.'),
    sortBy: z.string().describe('Ranking field used ("unserved_pop" or "unserved_pct").'),
    dataVintage: z.string().describe('Form 477 filing vintage.'),
    vintageNotice: vintageNoticeOutput,
  }),

  // Agent-facing success-path context: result count, truncation disclosure, applied filter echo, and empty-result notice.
  enrichment: {
    totalFound: z
      .number()
      .describe('Total number of areas found before applying the limit filter.'),
    truncated: z
      .boolean()
      .optional()
      .describe('True when more areas matched than the limit returned. Absent when not truncated.'),
    shown: z
      .number()
      .optional()
      .describe('Number of areas returned after applying the limit. Present when truncated.'),
    cap: z.number().optional().describe('The limit that was applied. Present when truncated.'),
    scanTruncated: z
      .boolean()
      .optional()
      .describe(
        'True when the upstream row scan stopped at its ceiling before reaching the end of the matching data, so totalFound and the ranking cover only the portion that was scanned. Absent when the scan read every matching row.',
      ),
    scanRowCap: z
      .number()
      .optional()
      .describe(
        'Raw upstream row ceiling that bound the scan. Present only when scanTruncated is true.',
      ),
    appliedFilters: z
      .object({
        state: z
          .string()
          .optional()
          .describe('State abbreviation filter applied. Absent for nationwide searches.'),
        geographyType: z.string().describe('Geographic granularity queried.'),
        speedDownMbps: z.number().describe('Download speed threshold in Mbps.'),
        techFilter: z.string().describe('Technology filter applied.'),
        urbanRuralFilter: z.string().describe('Urban/rural filter applied.'),
        tribalFilter: z.string().describe('Tribal/non-tribal filter applied.'),
        sortBy: z.string().describe('Ranking field used.'),
        minUnservedPop: z.number().describe('Minimum unserved population filter applied.'),
      })
      .describe('Filters applied to this query.'),
    notice: z
      .string()
      .optional()
      .describe(
        'Guidance about the result set — how to broaden the filters when nothing matched, and how to narrow the query when the upstream scan hit its row ceiling. Absent when neither applies.',
      ),
  },

  /*
   * `format()` renders the domain output only — the framework mirrors this
   * block's fields into `content[]` afterwards, and that trailer is the sole
   * path by which a `content[]`-only client learns the ranking was capped or
   * the upstream scan stopped short. Left unconfigured each field renders under
   * its raw declared key (`**scanRowCap:** 50000`), which reads as debug output
   * next to the prose notice and prints a row count the table's own figures
   * would have grouped. These entries only relabel and reformat; the values
   * reaching `structuredContent` are untouched.
   */
  enrichmentTrailer: {
    totalFound: { label: 'Total matching areas' },
    truncated: { label: 'List truncated' },
    shown: { label: 'Areas shown' },
    cap: { label: 'Limit applied' },
    scanTruncated: { label: 'Upstream scan truncated' },
    scanRowCap: {
      // Only rendered when populated, which happens only alongside scanTruncated.
      render: (rowCap) => `**Scan row ceiling:** ${Number(rowCap).toLocaleString()}`,
    },
    appliedFilters: {
      render: (filters) => {
        const lines = [
          `- **Geography:** ${filters.geographyType}`,
          `- **Speed threshold:** ${filters.speedDownMbps} Mbps`,
          `- **Tech filter:** ${filters.techFilter}`,
          `- **Area filter:** ${filters.urbanRuralFilter}`,
          `- **Tribal filter:** ${filters.tribalFilter}`,
          `- **Sorted by:** ${filters.sortBy}`,
          `- **Min unserved pop:** ${filters.minUnservedPop}`,
        ];
        if (filters.state) lines.unshift(`- **State:** ${filters.state}`);
        return `**Applied Filters:**\n${lines.join('\n')}`;
      },
    },
  },

  /*
   * A filter set matching no area is a successful empty ranking carrying a
   * notice, not a failure, so no not-found reason is declared.
   */
  errors: [
    {
      reason: 'fcc_open_data_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: true,
      when: 'Required FCC Open Data reads exceed the shared 48 second deadline.',
      recovery: 'Retry the request later when FCC Open Data is available.',
    },
    {
      reason: 'invalid_geography_combo',
      code: JsonRpcErrorCode.ValidationError,
      when: 'geography_type="tribal" is paired with a state filter.',
      recovery:
        'Omit state to rank tribal areas nationwide, or pick a state-scoped geography_type ("county", "cd", "place", or "cbsa").',
    },
    {
      reason: 'unknown_state',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The state input is two letters but is not a USPS state or territory abbreviation.',
      recovery:
        'Use a real two-letter USPS state or territory abbreviation such as "MS" or "PR", or omit state entirely to search nationwide.',
    },
  ],

  async handler(input, ctx) {
    const state = input.state?.toUpperCase();
    if (input.geography_type === 'tribal' && state) {
      throw ctx.fail(
        'invalid_geography_combo',
        'geography_type="tribal" cannot be combined with a state filter because tribal GEOIDs are not state-scoped.',
      );
    }
    const { limit, notice: clampNotice } = page.apply(input.limit, ctx);
    ctx.log.info('fcc_find_underserved', {
      state,
      geographyType: input.geography_type,
      speedDown: input.speed_down,
      urbanRuralFilter: input.urban_rural_filter,
      tribalFilter: input.tribal_filter,
      sortBy: input.sort_by,
    });

    // A code the map doesn't know can't be turned into a filter, and dropping
    // it would answer a nationwide query the caller never asked for.
    const stateFipsPrefix = state ? STATE_ABBR_TO_FIPS.get(state) : undefined;
    if (state && stateFipsPrefix === undefined) {
      throw ctx.fail('unknown_state', `"${state}" is not a USPS state or territory abbreviation.`);
    }
    const service = getOpenDataService();
    using requestCtx = fccDeadline(ctx, () =>
      ctx.fail(
        'fcc_open_data_timeout',
        'FCC Open Data reads exceeded their shared 48 second deadline.',
      ),
    );
    // The scan reads every matching row it can; the caller-facing `limit` trims
    // the ranked list afterwards and never bounds the data the ranking sees.
    const scan = await service.getAreaStatsByType(
      {
        asOfDate: input.as_of_date,
        geographyType: input.geography_type,
        techFilter: input.tech_filter,
        speedDown: input.speed_down,
        urbanRuralFilter: input.urban_rural_filter,
        tribalFilter: input.tribal_filter,
        ...(input.geography_type === 'cbsa'
          ? state && { cbsaState: state }
          : stateFipsPrefix && { stateFipsPrefix }),
      },
      requestCtx,
    );

    const filtered = scan.stats.filter(
      (s) => hasSegmentPopulation(s) && s.noCoverage >= input.min_unserved_pop,
    );

    if (input.sort_by === 'unserved_pct') {
      filtered.sort(
        (a, b) =>
          b.noCoverage / b.total - a.noCoverage / a.total ||
          b.noCoverage - a.noCoverage ||
          a.id.localeCompare(b.id),
      );
    } else {
      filtered.sort((a, b) => b.noCoverage - a.noCoverage || a.id.localeCompare(b.id));
    }

    const totalFound = filtered.length;
    const limited = filtered.slice(input.offset, input.offset + limit);
    const nextOffset =
      input.offset + limited.length < totalFound ? input.offset + limited.length : undefined;

    const appliedFilters = {
      ...(state && { state }),
      geographyType: input.geography_type,
      speedDownMbps: parseFloat(input.speed_down),
      techFilter: input.tech_filter,
      urbanRuralFilter: input.urban_rural_filter,
      tribalFilter: input.tribal_filter,
      sortBy: input.sort_by,
      minUnservedPop: input.min_unserved_pop,
    };
    ctx.enrich({
      totalFound,
      appliedFilters,
      ...(scan.scanTruncated && { scanTruncated: true, scanRowCap: scan.scanRowCap }),
    });

    /*
     * Every notice source lands in the single `notice` field (ctx.enrich.truncated
     * routes through it too, last-wins), so compose one string and emit it once.
     */
    const notices = clampNotice ? [clampNotice] : [];
    if (scan.cbsaMembership) {
      notices.push('Counts cover the whole CBSA, including any portions in other states.');
      if (scan.cbsaMembership.unresolvedIds.length > 0) {
        notices.push(
          `State membership could not be determined from the FCC filing-year titles for these CBSA GEOIDs, so they were excluded: ${scan.cbsaMembership.unresolvedIds.join(', ')}.`,
        );
      }
    }
    const listTruncated = nextOffset !== undefined;
    if (listTruncated) {
      notices.push(
        `Showing ${input.offset === 0 ? 'the top ' : ''}${limited.length} of ${totalFound} matching areas. Continue with offset=${nextOffset} and the same filters.`,
      );
    }
    if (scan.scanTruncated) {
      notices.push(
        `The upstream scan stopped at its ${scan.scanRowCap.toLocaleString()}-row ceiling, so totalFound and this ranking cover only the rows that were read. Narrow the query with a state filter, a single urban_rural_filter, or a coarser geography_type.`,
      );
    }
    // Only reachable at min_unserved_pop 0, where a populated, fully covered
    // area still ranks. Say so rather than let the tool name imply every row is a gap.
    const fullyCovered = limited.filter((s) => s.noCoverage === 0).length;
    if (fullyCovered > 0) {
      notices.push(
        `${fullyCovered} of the ${limited.length} returned areas have no unserved population at ${input.speed_down} Mbps — they are fully covered and rank only because min_unserved_pop is 0. Set min_unserved_pop to 1 to drop them, or raise speed_down to find gaps at a higher threshold.`,
      );
    }
    if (limited.length === 0 && totalFound > 0) {
      notices.push(
        `This page is exhausted at offset=${input.offset}; ${totalFound} areas matched the filters.`,
      );
    } else if (limited.length === 0) {
      notices.push(
        `No areas found with the current filters. Try lowering min_unserved_pop or setting urban_rural_filter${
          input.tribal_filter !== 'all' ? ' or tribal_filter' : ''
        } to "all".${state !== undefined ? ` Dropping state="${state}" searches nationwide.` : ''}`,
      );
    }
    const ids = limited.map((s) => s.id);
    const availability = { callerSignal: ctx.signal, unavailableIds: new Set<string>() };
    const names =
      scan.cbsaMembership?.names ??
      (ids.length > 0
        ? await readOptionalNames(
            () =>
              service.getGeographyNames(
                input.geography_type,
                ids,
                requestCtx,
                input.as_of_date,
                availability,
              ),
            ids,
            availability,
            requestCtx.signal,
          )
        : undefined) ??
      new Map<string, string>();
    notices.push(...geographyNameNotices(ids, names, availability.unavailableIds));
    const notice = notices.join(' ');
    if (listTruncated) {
      ctx.enrich.truncated({ shown: limited.length, cap: limit, guidance: notice });
    } else if (notice) {
      ctx.enrich.notice(notice);
    }

    const areas = limited.map((s, i) => {
      const coveragePct = ((s.total - s.noCoverage) / s.total) * 100;
      const unservedPct = (s.noCoverage / s.total) * 100;
      const competitivePct = ((s.twoProviders + s.threeOrMore) / s.total) * 100;
      const name = names.get(s.id);
      return {
        id: s.id,
        ...(name && { name }),
        rank: input.offset + i + 1,
        noCoverage: s.noCoverage,
        oneProvider: s.oneProvider,
        twoProviders: s.twoProviders,
        threeOrMore: s.threeOrMore,
        total: s.total,
        unservedPct: Math.round(unservedPct * 10) / 10,
        coveragePct: Math.round(coveragePct * 10) / 10,
        competitivePct: Math.round(competitivePct * 10) / 10,
      };
    });

    ctx.log.info('fcc_find_underserved succeeded', {
      totalFound,
      returned: areas.length,
    });

    return {
      offset: input.offset,
      ...(nextOffset !== undefined && { nextOffset }),
      areas,
      geographyType: input.geography_type,
      speedDownMbps: parseFloat(input.speed_down),
      urbanRuralFilter: input.urban_rural_filter,
      tribalFilter: input.tribal_filter,
      sortBy: input.sort_by,
      ...areaVintage(input.as_of_date),
    };
  },

  format: (result) => {
    const urLabel =
      result.urbanRuralFilter === 'R' ? 'Rural' : result.urbanRuralFilter === 'U' ? 'Urban' : 'All';
    const trLabel =
      result.tribalFilter === 'T' ? 'Tribal' : result.tribalFilter === 'N' ? 'Non-tribal' : 'All';
    const sortLabel =
      result.sortBy === 'unserved_pct'
        ? 'Unserved % (unserved_pct)'
        : result.sortBy === 'unserved_pop'
          ? 'Unserved Population (unserved_pop)'
          : result.sortBy;

    const lines = [
      `## Underserved Areas — ${result.geographyType} level`,
      `**Speed Threshold:** ${result.speedDownMbps} Mbps | **Area Filter:** ${urLabel} (${result.urbanRuralFilter}) | **Tribal Filter:** ${trLabel} (${result.tribalFilter}) | **Sorted By:** ${sortLabel}`,
      `**Data Vintage:** ${result.dataVintage}`,
      ...(result.vintageNotice ? [`> ${result.vintageNotice}`] : []),
      `**Shown:** ${result.areas.length}`,
      `**Offset:** ${result.offset}`,
      ...(result.nextOffset !== undefined ? [`**Next offset:** ${result.nextOffset}`] : []),
    ];

    if (result.areas.length === 0) {
      lines.push(
        result.offset > 0
          ? '\nThis page is exhausted.'
          : '\nNo underserved areas found with current filters.',
      );
    } else {
      lines.push(
        '',
        `| Rank | Name (GEOID) | Total Pop | No Coverage | 1 Provider | 2 Providers | 3+ Providers | Unserved% | Coverage% | Competitive% |`,
      );
      lines.push(
        `|:-----|:-------------|:----------|:------------|:-----------|:------------|:-------------|:----------|:----------|:-------------|`,
      );
      for (const a of result.areas) {
        const geoLabel = a.name ? `${a.name} (${a.id})` : a.id;
        lines.push(
          `| ${a.rank} | ${geoLabel} | ${a.total.toLocaleString()} | ${a.noCoverage.toLocaleString()} | ${a.oneProvider.toLocaleString()} | ${a.twoProviders.toLocaleString()} | ${a.threeOrMore.toLocaleString()} | ${a.unservedPct}% | ${a.coveragePct}% | ${a.competitivePct}% |`,
        );
      }
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
