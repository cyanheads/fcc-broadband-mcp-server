/**
 * @fileoverview FCC coverage comparison across multiple geographies — ranked table.
 * @module mcp-server/tools/definitions/compare-areas.tool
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
import { geographyNameNotices, readOptionalNames } from '@/services/open-data/name-lookup.js';
import { getOpenDataService } from '@/services/open-data/open-data-service.js';
import { geoidShapeError } from '@/services/open-data/types.js';
import { blankAsUnset, blankOrEmptyArrayAsUnset } from '../blank-as-unset.js';

/** FIPS codes for all 50 states + DC. */
const ALL_STATE_FIPS = [
  '01',
  '02',
  '04',
  '05',
  '06',
  '08',
  '09',
  '10',
  '11',
  '12',
  '13',
  '15',
  '16',
  '17',
  '18',
  '19',
  '20',
  '21',
  '22',
  '23',
  '24',
  '25',
  '26',
  '27',
  '28',
  '29',
  '30',
  '31',
  '32',
  '33',
  '34',
  '35',
  '36',
  '37',
  '38',
  '39',
  '40',
  '41',
  '42',
  '44',
  '45',
  '46',
  '47',
  '48',
  '49',
  '50',
  '51',
  '53',
  '54',
  '55',
  '56',
];

/**
 * Display label per sort metric, paired with what holding rank 1 means under
 * it. Every metric ranks worst-first, but the sort direction that produces
 * differs by the metric's polarity — the handler's comparator sorts the two
 * unserved metrics descending and the two "good" shares ascending. A reader
 * given only the metric name cannot tell an intentionally reversed comparator
 * from a broken one, since coverage share is the exact complement of unserved
 * share and the two orderings are always the same sequence. Naming the end
 * rank 1 sits at is what separates them.
 */
const SORT_METRICS: Record<string, { label: string; rank1: string }> = {
  unserved_pct: { label: 'Unserved %', rank1: 'highest unserved share' },
  unserved_pop: { label: 'Unserved Population', rank1: 'largest unserved population' },
  coverage_pct: { label: 'Coverage %', rank1: 'lowest coverage share' },
  competitive_pct: { label: 'Competitive %', rank1: 'lowest competitive share' },
};

export const compareAreasTool = tool('fcc_compare_areas', {
  title: 'Compare Broadband Coverage Across Areas',
  description:
    'Compares broadband coverage metrics across multiple geographies of the same type and returns a ranked table sorted by unserved or underserved population, optionally filtered by urban/rural and tribal segment. Compares historical population coverage gaps; it cannot establish current BEAD eligibility or address service. Compares the first 300 distinct geography IDs and discloses duplicates, unmatched IDs, empty-segment IDs, and excluded IDs, or set compare_all_states=true for all 50 states + DC. Uses historical FCC Form 477 filings (June 2021 by default).',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    as_of_date: areaFilingDateInput,
    geography_type: z
      .enum(['state', 'county', 'cd', 'place', 'cbsa', 'tribal'])
      .describe(
        'Geographic level to compare. Must be uniform across all geographies in the comparison.',
      ),
    geography_ids: blankOrEmptyArrayAsUnset(
      z.array(z.string()).min(2).optional(),
      'GEOIDs to compare. Tribal GEOIDs are four digits followed by uppercase R or T. Malformed tribal IDs are reported alongside valid matches. Find IDs by name with fcc_search_geographies. The first 300 distinct IDs are retained; remaining distinct IDs are disclosed as excluded. For all 50 states, omit and set compare_all_states=true.',
    ),
    compare_all_states: z
      .boolean()
      .default(false)
      .describe(
        'When true, compares all 50 states + DC. Overrides geography_ids. Requires geography_type="state".',
      ),
    tech_filter: blankAsUnset(z.enum(AREA_TECH_FILTERS).default('acfow'), AREA_TECH_DESCRIPTION),
    speed_down: blankAsUnset(
      z.enum(['0.2', '4', '10', '25', '100', '250', '1000']).default('25'),
      AREA_SPEED_DESCRIPTION,
    ),
    urban_rural_filter: blankAsUnset(
      z.enum(AREA_URBAN_RURAL_FILTERS).default('all'),
      `${AREA_URBAN_RURAL_DESCRIPTION} Matched geographies with zero population in the selected segment are omitted from ranking and reported in emptySegmentIds.`,
    ),
    tribal_filter: blankAsUnset(
      z.enum(AREA_TRIBAL_FILTERS).default('all'),
      `${AREA_TRIBAL_DESCRIPTION} Matched geographies with zero population in the selected segment are omitted from ranking and reported in emptySegmentIds.`,
    ),
    sort_by: blankAsUnset(
      z
        .enum(['unserved_pct', 'unserved_pop', 'coverage_pct', 'competitive_pct'])
        .default('unserved_pct'),
      '"unserved_pct" = share of population with no broadband (default). "unserved_pop" = raw headcount. "coverage_pct" = share with any coverage. "competitive_pct" = share with 2+ providers. Every option ranks worst-first, so rank 1 is the highest unserved share or headcount, or the lowest coverage or competitive share.',
    ),
  }),

  output: z.object({
    unmatchedIds: z
      .array(z.string())
      .describe('Retained geography IDs without matching Area Table data.'),
    emptySegmentIds: z
      .array(z.string())
      .describe(
        'Matched geography IDs omitted from ranking because their selected urban/rural and tribal segment has zero population.',
      ),
    excludedIds: z
      .array(z.string())
      .describe('Distinct geography IDs beyond the first 300, which were not queried.'),
    duplicateIds: z
      .array(z.string())
      .describe('IDs repeated in the input, listed once in first repeated-occurrence order.'),
    geographyType: z.string().describe('Geography type compared.'),
    techFilter: z.string().describe('Technology filter applied.'),
    speedDownMbps: z.number().describe('Speed threshold in Mbps.'),
    urbanRuralFilter: z.string().describe('Urban/rural filter applied.'),
    tribalFilter: z.string().describe('Tribal/non-tribal filter applied.'),
    sortBy: z.string().describe('Ranking field used.'),
    areas: z
      .array(
        z
          .object({
            id: z.string().describe('FIPS GEOID.'),
            name: z
              .string()
              .optional()
              .describe('Human-readable geography name if resolved (e.g., "Pontotoc County, MS").'),
            rank: z.number().describe('Rank in the sorted comparison (1 = worst/lowest).'),
            noCoverage: z.number().describe('Population with no providers at the given speed.'),
            oneProvider: z.number().describe('Population with exactly one provider.'),
            twoProviders: z.number().describe('Population with two providers.'),
            threeOrMore: z.number().describe('Population with three or more providers.'),
            total: z.number().describe('Total population.'),
            unservedPct: z.number().describe('Percentage with no coverage.'),
            coveragePct: z.number().describe('Percentage with at least one provider.'),
            competitivePct: z.number().describe('Percentage with two or more providers.'),
          })
          .describe('Coverage metrics for one geography in the comparison.'),
      )
      .describe('Ranked comparison of geographies by the selected sort field.'),
    totalAreas: z.number().describe('Total number of areas compared.'),
    dataVintage: z.string().describe('Form 477 filing vintage.'),
    vintageNotice: vintageNoticeOutput,
  }),

  // Agent-facing success-path context: applied filter echo.
  enrichment: {
    notice: z
      .string()
      .optional()
      .describe(
        'Discloses unmatched, empty-segment, excluded or duplicate IDs and optional name lookup outcomes.',
      ),
    appliedFilters: z
      .object({
        geographyType: z.string().describe('Geographic level compared.'),
        techFilter: z.string().describe('Technology filter applied.'),
        speedDownMbps: z.number().describe('Download speed threshold in Mbps.'),
        urbanRuralFilter: z.string().describe('Urban/rural filter applied.'),
        tribalFilter: z.string().describe('Tribal/non-tribal filter applied.'),
        sortBy: z.string().describe('Field used for ranking.'),
        areasCompared: z.number().describe('Total number of geographies compared.'),
      })
      .describe('Filters and parameters applied to this comparison.'),
  },

  enrichmentTrailer: {
    appliedFilters: {
      render: (filters) =>
        [
          `- **Geography:** ${filters.geographyType}`,
          `- **Tech filter:** ${filters.techFilter}`,
          `- **Speed threshold:** ${filters.speedDownMbps} Mbps`,
          `- **Area filter:** ${filters.urbanRuralFilter}`,
          `- **Tribal filter:** ${filters.tribalFilter}`,
          `- **Sorted by:** ${filters.sortBy}`,
          `- **Areas compared:** ${filters.areasCompared}`,
        ].join('\n'),
    },
  },

  errors: [
    {
      reason: 'fcc_open_data_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: true,
      when: 'Required FCC Open Data reads exceed the shared 48 second deadline.',
      recovery: 'Retry the request later when FCC Open Data is available.',
    },
    {
      reason: 'no_data_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No Area Table rows exist for any of the requested geography IDs in the selected filing.',
      recovery:
        'Geography IDs can differ between Form 477 filings. Call fcc_search_geographies with the same as_of_date to check IDs for that filing year, or try another as_of_date.',
    },
    {
      reason: 'invalid_all_states_combo',
      code: JsonRpcErrorCode.ValidationError,
      when: 'compare_all_states=true used with geography_type other than "state".',
      recovery:
        'Set geography_type="state" when using compare_all_states=true, or provide specific geography_ids.',
    },
    {
      reason: 'missing_geography_ids',
      code: JsonRpcErrorCode.ValidationError,
      when: 'No geography_ids provided and compare_all_states is false.',
      recovery:
        'Provide at least 2 geography_ids, or set compare_all_states=true with geography_type="state".',
    },
    {
      reason: 'invalid_geography_id_shape',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A non-tribal GEOID has the wrong shape, or no retained tribal GEOID has the required shape.',
      recovery: 'Find a GEOID for this type by name with fcc_search_geographies.',
    },
  ],

  async handler(input, ctx) {
    if (input.compare_all_states && input.geography_type !== 'state') {
      throw ctx.fail(
        'invalid_all_states_combo',
        'compare_all_states=true requires geography_type="state"',
      );
    }

    const requestedIds = input.compare_all_states ? ALL_STATE_FIPS : (input.geography_ids ?? []);

    if (requestedIds.length < 2) {
      throw ctx.fail(
        'missing_geography_ids',
        'Provide at least 2 geography_ids to compare, or set compare_all_states=true.',
      );
    }

    const malformedTribalIds = new Set<string>();
    for (const id of requestedIds) {
      const shapeError = geoidShapeError(input.geography_type, id);
      if (!shapeError) continue;
      if (input.geography_type !== 'tribal')
        throw ctx.fail('invalid_geography_id_shape', shapeError);
      malformedTribalIds.add(id);
    }

    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const id of requestedIds) {
      if (seen.has(id)) duplicates.add(id);
      else seen.add(id);
    }
    const distinctIds = [...seen];
    const geoIds = distinctIds.slice(0, 300);
    const queryIds = geoIds.filter((id) => !malformedTribalIds.has(id));
    if (queryIds.length === 0) {
      throw ctx.fail(
        'invalid_geography_id_shape',
        'None of the retained tribal GEOIDs have four digits followed by uppercase R or T.',
      );
    }
    const excludedIds = distinctIds.slice(300);
    const duplicateIds = [...duplicates];

    ctx.log.info('fcc_compare_areas', {
      geographyType: input.geography_type,
      geoCount: geoIds.length,
      urbanRuralFilter: input.urban_rural_filter,
      tribalFilter: input.tribal_filter,
      sortBy: input.sort_by,
    });

    const service = getOpenDataService();
    using requestCtx = fccDeadline(ctx, () =>
      ctx.fail(
        'fcc_open_data_timeout',
        'FCC Open Data reads exceeded their shared 48 second deadline.',
      ),
    );
    const stats = await service.getAreaStatsBatch(
      {
        asOfDate: input.as_of_date,
        geographyType: input.geography_type,
        geographyIds: queryIds,
        techFilter: input.tech_filter,
        speedDown: input.speed_down,
        urbanRuralFilter: input.urban_rural_filter,
        tribalFilter: input.tribal_filter,
      },
      requestCtx,
    );

    const matchedIds = new Set(stats.map((s) => s.id));
    const populatedStats = stats.filter(hasSegmentPopulation);
    const emptySegmentSet = new Set(stats.filter((s) => !hasSegmentPopulation(s)).map((s) => s.id));
    const emptySegmentIds = geoIds.filter((id) => emptySegmentSet.has(id));
    const unmatchedIds = geoIds.filter((id) => !matchedIds.has(id));
    const wellFormedUnmatchedIds = unmatchedIds.filter((id) => !malformedTribalIds.has(id));
    const disclosures = [
      ...(unmatchedIds.length
        ? [
            wellFormedUnmatchedIds.length > 0
              ? `Unmatched retained IDs (${unmatchedIds.length}): ${unmatchedIds.join(', ')}. No Area Table rows were found in the ${input.as_of_date} filing; geography IDs can differ between Form 477 filings, so call fcc_search_geographies with as_of_date="${input.as_of_date}" to check IDs for that filing year or try another filing date.`
              : `Unmatched retained IDs (${unmatchedIds.length}): ${unmatchedIds.join(', ')}.`,
          ]
        : []),
      ...(emptySegmentIds.length
        ? [
            `Empty-segment IDs (${emptySegmentIds.length}, zero population in selected segment): ${emptySegmentIds.join(', ')}.`,
          ]
        : []),
      ...(queryIds.length < geoIds.length
        ? [
            `Malformed tribal GEOIDs were omitted from the lookup: ${geoIds.filter((id) => malformedTribalIds.has(id)).join(', ')}. Use four digits followed by uppercase R or T.`,
          ]
        : []),
      ...(excludedIds.length
        ? [`Excluded unqueried IDs (${excludedIds.length}): ${excludedIds.join(', ')}.`]
        : []),
      ...(duplicateIds.length
        ? [`Duplicate IDs (${duplicateIds.length}): ${duplicateIds.join(', ')}.`]
        : []),
    ];
    if (stats.length === 0) {
      throw ctx.fail(
        'no_data_found',
        `No Area Table rows found for ${geoIds.length} ${input.geography_type} geography IDs in the ${input.as_of_date} filing. ${disclosures.join(' ')}`,
        {
          unmatchedIds,
          excludedIds,
          duplicateIds,
          recovery: {
            hint: `Geography IDs can differ between Form 477 filings. Call fcc_search_geographies with as_of_date="${input.as_of_date}" to check IDs for that filing year, or try another as_of_date.`,
          },
        },
      );
    }
    // Compute derived metrics and sort populated areas only
    const enriched = populatedStats.map((s) => {
      const coveragePct = ((s.total - s.noCoverage) / s.total) * 100;
      const unservedPct = (s.noCoverage / s.total) * 100;
      const competitivePct = ((s.twoProviders + s.threeOrMore) / s.total) * 100;
      return {
        id: s.id,
        noCoverage: s.noCoverage,
        oneProvider: s.oneProvider,
        twoProviders: s.twoProviders,
        threeOrMore: s.threeOrMore,
        total: s.total,
        unservedPct,
        coveragePct,
        competitivePct,
      };
    });

    /*
     * Worst first, so rank 1 is always the area most in need. Direction follows
     * the metric's polarity: a high unserved share or headcount is bad, a high
     * coverage or competitive share is good, so the latter two sort ascending.
     */
    const sorted = enriched.sort((a, b) => {
      const difference =
        input.sort_by === 'unserved_pop'
          ? b.noCoverage - a.noCoverage
          : input.sort_by === 'coverage_pct'
            ? a.coveragePct - b.coveragePct
            : input.sort_by === 'competitive_pct'
              ? a.competitivePct - b.competitivePct
              : b.unservedPct - a.unservedPct;
      return difference || a.id.localeCompare(b.id);
    });

    const ids = sorted.map((s) => s.id);
    const availability = { callerSignal: ctx.signal, unavailableIds: new Set<string>() };
    const names =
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
        : undefined) ?? new Map<string, string>();
    disclosures.push(...geographyNameNotices(ids, names, availability.unavailableIds));
    if (disclosures.length) ctx.enrich.notice(disclosures.join(' '));

    const areas = sorted.map((s, i) => {
      const name = names.get(s.id);
      return {
        ...s,
        ...(name && { name }),
        rank: i + 1,
        unservedPct: Math.round(s.unservedPct * 10) / 10,
        coveragePct: Math.round(s.coveragePct * 10) / 10,
        competitivePct: Math.round(s.competitivePct * 10) / 10,
      };
    });

    ctx.log.info('fcc_compare_areas succeeded', {
      areasCompared: areas.length,
      sortBy: input.sort_by,
    });

    ctx.enrich({
      appliedFilters: {
        geographyType: input.geography_type,
        techFilter: input.tech_filter,
        speedDownMbps: parseFloat(input.speed_down),
        urbanRuralFilter: input.urban_rural_filter,
        tribalFilter: input.tribal_filter,
        sortBy: input.sort_by,
        areasCompared: areas.length,
      },
    });

    return {
      unmatchedIds,
      emptySegmentIds,
      excludedIds,
      duplicateIds,
      geographyType: input.geography_type,
      techFilter: input.tech_filter,
      speedDownMbps: parseFloat(input.speed_down),
      urbanRuralFilter: input.urban_rural_filter,
      tribalFilter: input.tribal_filter,
      sortBy: input.sort_by,
      areas,
      totalAreas: areas.length,
      ...areaVintage(input.as_of_date),
    };
  },

  format: (result) => {
    /*
     * An unrecognized sort key still names itself, but claims no direction —
     * asserting one we cannot derive would be worse than leaving it unstated.
     */
    const metric = SORT_METRICS[result.sortBy];
    const sortedBy = metric
      ? `${metric.label} (worst first — rank 1 has the ${metric.rank1})`
      : result.sortBy;
    const urLabel =
      result.urbanRuralFilter === 'R' ? 'Rural' : result.urbanRuralFilter === 'U' ? 'Urban' : 'All';
    const trLabel =
      result.tribalFilter === 'T' ? 'Tribal' : result.tribalFilter === 'N' ? 'Non-tribal' : 'All';

    const lines = [
      `## Broadband Coverage Comparison`,
      `**Geography Type:** ${result.geographyType} | **Tech:** ${result.techFilter} | **Speed:** ${result.speedDownMbps} Mbps | **Sorted By:** ${sortedBy}`,
      `**Area Filter:** ${urLabel} (${result.urbanRuralFilter}) | **Tribal Filter:** ${trLabel} (${result.tribalFilter})`,
      `**Data Vintage:** ${result.dataVintage} | **Areas Compared:** ${result.totalAreas}`,
      ...(result.vintageNotice ? [`> ${result.vintageNotice}`] : []),
      `**Unmatched IDs:** ${result.unmatchedIds.join(', ') || 'none'}`,
      `**Empty-Segment IDs:** ${result.emptySegmentIds.join(', ') || 'none'}`,
      `**Excluded IDs:** ${result.excludedIds.join(', ') || 'none'}`,
      `**Duplicate IDs:** ${result.duplicateIds.join(', ') || 'none'}`,
    ];

    if (result.areas.length === 0) {
      lines.push('\nNo matched areas had population in the selected segment.');
    } else {
      lines.push(
        '',
        `| Rank | Name (GEOID) | Total Pop | No Coverage | 1 Provider | 2 Providers | 3+ Providers | Unserved% | Coverage% | Competitive% |`,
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
