/**
 * @fileoverview FCC broadband coverage summary for a geography — population by provider count.
 * @module mcp-server/tools/definitions/get-coverage-summary.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  AREA_FILING_DATES_OLDEST_FIRST,
  type AreaFilingDate,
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
} from '@/services/open-data/area-filters.js';
import { geographyNameNotices, readOptionalNames } from '@/services/open-data/name-lookup.js';
import { getOpenDataService } from '@/services/open-data/open-data-service.js';
import { type AreaSegment, geoidShapeError } from '@/services/open-data/types.js';
import { blankAsUnset } from '../blank-as-unset.js';

const HISTORY_TIMEOUT_MS = 30_000;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const BOUNDARY_DRIFT_GEOGRAPHY_TYPES = new Set(['cd', 'place', 'cbsa', 'tribal']);
const HISTORY_BOUNDARY_NOTICE =
  'Geographic boundaries under the same ID can change between Form 477 filings (for example, redistricting or municipal boundary changes), so population shifts in history may reflect boundary changes rather than coverage changes alone.';

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
type HistoryOutcome =
  | { status: 'ok'; segments: AreaSegment[] }
  | { status: 'unavailable' }
  | { status: 'aborted'; error: unknown };

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );
}

function filterSegments(
  segments: AreaSegment[],
  urbanRuralFilter: 'all' | 'R' | 'U',
  tribalFilter: 'all' | 'T' | 'N',
): AreaSegment[] {
  return segments.filter(
    (seg) =>
      (urbanRuralFilter === 'all' || seg.urbanRural === urbanRuralFilter) &&
      (tribalFilter === 'all' || seg.tribal === tribalFilter),
  );
}

function summarizeSegments(segments: AreaSegment[]) {
  let noCoverage = 0;
  let oneProvider = 0;
  let twoProviders = 0;
  let threeOrMore = 0;
  let total = 0;
  for (const seg of segments) {
    noCoverage += seg.population.noCoverage;
    oneProvider += seg.population.oneProvider;
    twoProviders += seg.population.twoProviders;
    threeOrMore += seg.population.threeOrMore;
    total += seg.population.total;
  }
  return { noCoverage, oneProvider, twoProviders, threeOrMore, total };
}

function toHistoryRow(asOfDate: AreaFilingDate, filtered: AreaSegment[]) {
  const counts = summarizeSegments(filtered);
  return {
    asOfDate,
    ...counts,
    ...(counts.total > 0 && {
      unservedPct: Math.round((counts.noCoverage / counts.total) * 1000) / 10,
      coveragePct: Math.round(((counts.total - counts.noCoverage) / counts.total) * 1000) / 10,
    }),
  };
}

export const getCoverageSummaryTool = tool('fcc_get_coverage_summary', {
  title: 'Get Broadband Coverage Summary',
  description:
    'Returns a broadband coverage summary for a geography — population with zero, one, two, or three-plus providers at a given speed threshold, split by urban/rural and tribal/non-tribal segments. The primary tool for digital divide and equity analysis. Supports state, county, congressional district, census place, CBSA (metro area), tribal area, and national level. Set include_history=true to also return chronological coverage totals across all ten Form 477 filings (December 2016 to June 2021). Historical FCC Form 477 filings support population screening; they cannot establish current BEAD eligibility or address service.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    as_of_date: areaFilingDateInput,
    geography_type: z
      .enum(['nation', 'state', 'county', 'cd', 'place', 'cbsa', 'tribal'])
      .describe(
        'Geographic aggregation level. "nation" = US-wide totals (geography_id not needed). "cd" = congressional district. "place" = census-designated place. "cbsa" = core-based statistical area (metro area). "tribal" = tribal land area.',
      ),
    geography_id: blankAsUnset(
      z.string().optional(),
      'GEOID for the geography. State: 2 digits. County and CBSA: 5 digits. Congressional district: 4 digits. Place: 7 digits. Tribal: four digits followed by uppercase R or T (e.g., "2430R"). Find IDs by name with fcc_search_geographies. Omit for nation-level queries.',
    ),
    tech_filter: blankAsUnset(z.enum(AREA_TECH_FILTERS).default('acfow'), AREA_TECH_DESCRIPTION),
    speed_down: blankAsUnset(
      z.enum(['0.2', '4', '10', '25', '100', '250', '1000']).default('25'),
      AREA_SPEED_DESCRIPTION,
    ),
    urban_rural_filter: blankAsUnset(
      z.enum(AREA_URBAN_RURAL_FILTERS).default('all'),
      `${AREA_URBAN_RURAL_DESCRIPTION} An empty segment in a confirmed geography returns zero population with a notice.`,
    ),
    tribal_filter: blankAsUnset(
      z.enum(AREA_TRIBAL_FILTERS).default('all'),
      AREA_TRIBAL_DESCRIPTION,
    ),
    include_history: z
      .boolean()
      .default(false)
      .describe(
        'When true, also returns chronological (oldest-first) coverage totals across all ten Form 477 filings (December 2016 to June 2021). as_of_date still selects the main summary.',
      ),
  }),

  output: z.object({
    geography: z
      .object({
        type: z.string().describe('Geography type (e.g., "state").'),
        id: z
          .string()
          .describe('FIPS GEOID (e.g., "06"), or "0" for United States national coverage.'),
        name: z.string().optional().describe('Human-readable name if available.'),
      })
      .describe('The queried geography.'),
    techFilter: z.string().describe('Technology filter applied.'),
    speedDownMbps: z.number().describe('Download speed threshold used in Mbps.'),
    population: z
      .object({
        noCoverage: z
          .number()
          .describe('Population where zero providers offer service at the given speed.'),
        oneProvider: z
          .number()
          .describe('Population with exactly one provider — no competitive choice.'),
        twoProviders: z.number().describe('Population with exactly two providers.'),
        threeOrMore: z.number().describe('Population with three or more providers.'),
        total: z.number().describe('Total population in the geography.'),
      })
      .describe('Population counts by provider availability tier.'),
    coveragePct: z
      .number()
      .describe('Percentage of population with at least one provider at the given speed.'),
    unservedPct: z
      .number()
      .describe(
        'Percentage with zero providers in the selected historical technology and speed view.',
      ),
    competitivePct: z.number().describe('Percentage with two or more providers.'),
    breakdown: z
      .array(
        z
          .object({
            urbanRural: z.enum(['R', 'U']).describe('"R" = rural, "U" = urban.'),
            tribal: z.enum(['T', 'N']).describe('"T" = tribal land, "N" = non-tribal.'),
            population: z
              .object({
                noCoverage: z.number().describe('Population with no coverage in this segment.'),
                oneProvider: z.number().describe('Population with one provider in this segment.'),
                twoProviders: z.number().describe('Population with two providers in this segment.'),
                threeOrMore: z
                  .number()
                  .describe('Population with three or more providers in this segment.'),
                total: z.number().describe('Total population in this segment.'),
              })
              .describe('Population breakdown for this urban/rural × tribal segment.'),
            coveragePct: z.number().describe('Coverage percentage for this segment.'),
            unservedPct: z.number().describe('Unserved percentage for this segment.'),
          })
          .describe('One urban/rural × tribal/non-tribal segment.'),
      )
      .describe('Per-segment breakdown by urban/rural and tribal/non-tribal.'),
    dataVintage: z.string().describe('Form 477 filing vintage.'),
    vintageNotice: vintageNoticeOutput,
    history: z
      .array(
        z
          .object({
            asOfDate: z.string().describe('Form 477 filing date in YYYY-MM-DD format.'),
            total: z.number().describe('Total population in the selected segment for this filing.'),
            noCoverage: z
              .number()
              .describe('Population with zero providers at the selected speed and technology.'),
            oneProvider: z.number().describe('Population with exactly one provider.'),
            twoProviders: z.number().describe('Population with two providers.'),
            threeOrMore: z.number().describe('Population with three or more providers.'),
            unservedPct: z
              .number()
              .optional()
              .describe('Percentage with zero providers; omitted when total is 0.'),
            coveragePct: z
              .number()
              .optional()
              .describe('Percentage with at least one provider; omitted when total is 0.'),
          })
          .describe('Coverage totals for one Form 477 filing.'),
      )
      .optional()
      .describe(
        'Chronological (oldest-first) coverage trend across Form 477 filings when include_history is true.',
      ),
    historyMissingDates: z
      .array(z.string())
      .optional()
      .describe(
        'Filing dates where this geography had no Area Table rows at all; omitted when empty or when include_history is false.',
      ),
    historyUnavailableDates: z
      .array(z.string())
      .optional()
      .describe(
        'Filing dates whose history read timed out or failed; omitted when empty or when include_history is false.',
      ),
  }),

  // Agent-facing success-path context: applied filter echo.
  // Reaches both structuredContent and content[] trailer without a format() entry.
  enrichment: {
    notice: z
      .string()
      .optional()
      .describe(
        'Explains empty population segments, omitted geography names, or multi-filing boundary changes.',
      ),
    appliedFilters: z
      .object({
        geographyType: z.string().describe('Geographic aggregation level queried.'),
        geographyId: z.string().optional().describe('FIPS GEOID queried. Absent for nation-level.'),
        techFilter: z.string().describe('Technology filter applied.'),
        speedDownMbps: z.number().describe('Download speed threshold in Mbps.'),
        urbanRuralFilter: z.string().describe('Urban/rural filter applied.'),
        tribalFilter: z.string().describe('Tribal/non-tribal filter applied.'),
      })
      .describe('Filters applied to this query.'),
  },

  enrichmentTrailer: {
    appliedFilters: {
      render: (filters) => {
        const lines = [
          `- **Geography:** ${filters.geographyType}${filters.geographyId ? ` ${filters.geographyId}` : ''}`,
          `- **Tech filter:** ${filters.techFilter}`,
          `- **Speed threshold:** ${filters.speedDownMbps} Mbps`,
          `- **Area filter:** ${filters.urbanRuralFilter}`,
          `- **Tribal filter:** ${filters.tribalFilter}`,
        ];
        return `**Applied Filters:**\n${lines.join('\n')}`;
      },
    },
  },

  errors: [
    {
      reason: 'coverage_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'Required coverage reads exceed the shared 48 second deadline.',
      recovery: 'Narrow the geography or retry later when FCC Open Data is available.',
      retryable: true,
    },
    {
      reason: 'geography_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No Area Table rows exist for the geography in the selected filing at the requested technology and speed, including the unfiltered confirmation of an empty demographic selection.',
      recovery:
        'Geography IDs can differ between Form 477 filings. Call fcc_search_geographies with the same as_of_date to check IDs for that filing year, or try another as_of_date.',
    },
    {
      reason: 'invalid_geography_combo',
      code: JsonRpcErrorCode.ValidationError,
      when: 'geography_id is omitted for a non-nation type, or geography_type is "nation" but geography_id is provided.',
      recovery:
        'Omit geography_id for nation-level queries, or provide it for all other geography types.',
    },
    {
      reason: 'invalid_geography_id_shape',
      code: JsonRpcErrorCode.ValidationError,
      when: 'geography_id does not match the shape required by geography_type.',
      recovery: 'Find a GEOID for this type by name with fcc_search_geographies.',
    },
  ],

  async handler(input, ctx) {
    // Validate geography_id requirement
    if (input.geography_type !== 'nation' && !input.geography_id) {
      throw ctx.fail(
        'invalid_geography_combo',
        `geography_id is required for geography_type="${input.geography_type}"`,
      );
    }
    if (input.geography_type === 'nation' && input.geography_id) {
      throw ctx.fail(
        'invalid_geography_combo',
        'geography_id should be omitted for nation-level queries',
      );
    }
    if (input.geography_id) {
      const shapeError = geoidShapeError(input.geography_type, input.geography_id);
      if (shapeError) throw ctx.fail('invalid_geography_id_shape', shapeError);
    }

    ctx.log.info('fcc_get_coverage_summary', {
      type: input.geography_type,
      id: input.geography_id,
      ...(input.include_history && { includeHistory: true }),
    });

    const service = getOpenDataService();
    const deadline = new AbortController();
    const timer = setTimeout(
      () =>
        deadline.abort(
          ctx.fail(
            'coverage_timeout',
            'FCC coverage reads exceeded their shared 48 second deadline.',
          ),
        ),
      48_000,
    );
    const requestCtx = { ...ctx, signal: AbortSignal.any([ctx.signal, deadline.signal]) };
    const areaQuery = {
      asOfDate: input.as_of_date,
      geographyType: input.geography_type,
      ...(input.geography_id !== undefined && { geographyId: input.geography_id }),
      techFilter: input.tech_filter,
      speedDown: input.speed_down,
    } satisfies Parameters<typeof service.getAreaSegments>[0];
    const geographyId = input.geography_type === 'nation' ? '0' : (input.geography_id ?? '');
    const availability = { callerSignal: ctx.signal, unavailableIds: new Set<string>() };

    const historyDeadline = input.include_history ? new AbortController() : undefined;
    const historyTimer = historyDeadline
      ? setTimeout(() => historyDeadline.abort(new Error('history_timeout')), HISTORY_TIMEOUT_MS)
      : undefined;
    const historyCtx = historyDeadline
      ? { ...ctx, signal: AbortSignal.any([ctx.signal, historyDeadline.signal]) }
      : undefined;

    try {
      const hasDemographicFilter =
        input.urban_rural_filter !== 'all' || input.tribal_filter !== 'all';

      const mainPromise: Promise<{ segments: AreaSegment[]; confirmedEmptySegment: boolean }> =
        input.include_history
          ? service.getAreaSegments(areaQuery, requestCtx).then((allSegments) => {
              if (allSegments.length === 0) {
                return { segments: [], confirmedEmptySegment: false };
              }
              const filtered = filterSegments(
                allSegments,
                input.urban_rural_filter,
                input.tribal_filter,
              );
              return {
                segments: filtered,
                confirmedEmptySegment: filtered.length === 0 && hasDemographicFilter,
              };
            })
          : service
              .getAreaSegments(
                {
                  ...areaQuery,
                  urbanRuralFilter: input.urban_rural_filter,
                  tribalFilter: input.tribal_filter,
                },
                requestCtx,
              )
              .then(async (segments) => {
                if (segments.length > 0 || !hasDemographicFilter) {
                  return { segments, confirmedEmptySegment: false };
                }
                const unfiltered = await service.getAreaSegments(areaQuery, requestCtx);
                return { segments, confirmedEmptySegment: unfiltered.length > 0 };
              });

      const nameSettled = settle(
        readOptionalNames(
          () =>
            service.getGeographyName(
              input.geography_type,
              geographyId,
              requestCtx,
              input.as_of_date,
            ),
          [geographyId],
          availability,
          requestCtx.signal,
        ),
      );

      const historyPromise =
        input.include_history && historyCtx
          ? Promise.all(
              AREA_FILING_DATES_OLDEST_FIRST.filter((date) => date !== input.as_of_date).map(
                async (asOfDate): Promise<[AreaFilingDate, HistoryOutcome]> => {
                  try {
                    const rawSegments = await service.getAreaSegments(
                      { ...areaQuery, asOfDate },
                      historyCtx,
                    );
                    if (ctx.signal.aborted) {
                      return [asOfDate, { status: 'aborted', error: ctx.signal.reason }];
                    }
                    return [asOfDate, { status: 'ok', segments: rawSegments }];
                  } catch (error) {
                    if (ctx.signal.aborted) {
                      return [asOfDate, { status: 'aborted', error }];
                    }
                    ctx.log.warning('History filing read unavailable', {
                      asOfDate,
                      type: input.geography_type,
                      id: geographyId,
                      error: error instanceof Error ? error.message : String(error),
                    });
                    return [asOfDate, { status: 'unavailable' }];
                  }
                },
              ),
            )
          : undefined;

      const { segments, confirmedEmptySegment } = await mainPromise;

      if (segments.length === 0 && !confirmedEmptySegment) {
        throw ctx.fail(
          'geography_not_found',
          `No Area Table rows found for geography type="${input.geography_type}", id="${geographyId}" in the ${input.as_of_date} filing. Geography IDs can differ between Form 477 filings.`,
          {
            recovery: {
              hint: `Call fcc_search_geographies with as_of_date="${input.as_of_date}" to check IDs for that filing year (some Area Table entries are absent from the lookup), or try another as_of_date.`,
            },
          },
        );
      }

      const [nameResult, historyEntries] = await Promise.all([nameSettled, historyPromise]);
      if (!nameResult.ok) throw nameResult.error;
      const geoName = nameResult.value;

      let history: ReturnType<typeof toHistoryRow>[] | undefined;
      let historyMissingDates: string[] | undefined;
      let historyUnavailableDates: string[] | undefined;

      if (historyEntries) {
        ctx.signal.throwIfAborted();
        const byDate = new Map<AreaFilingDate, HistoryOutcome>(historyEntries);
        history = [];
        const missing: string[] = [];
        const unavailable: string[] = [];

        for (const asOfDate of AREA_FILING_DATES_OLDEST_FIRST) {
          if (asOfDate === input.as_of_date) {
            history.push(toHistoryRow(asOfDate, segments));
            continue;
          }
          const outcome = byDate.get(asOfDate);
          if (!outcome || outcome.status === 'unavailable') {
            unavailable.push(asOfDate);
            continue;
          }
          if (outcome.status === 'aborted') {
            throw outcome.error;
          }
          if (outcome.segments.length === 0) {
            missing.push(asOfDate);
            continue;
          }
          history.push(
            toHistoryRow(
              asOfDate,
              filterSegments(outcome.segments, input.urban_rural_filter, input.tribal_filter),
            ),
          );
        }

        if (missing.length > 0) historyMissingDates = missing;
        if (unavailable.length > 0) historyUnavailableDates = unavailable;
      }

      const notices = geographyNameNotices(
        [geographyId],
        new Map(geoName ? [[geographyId, geoName]] : []),
        availability.unavailableIds,
      );
      if (confirmedEmptySegment) {
        notices.unshift(
          `No population rows match urban_rural_filter="${input.urban_rural_filter}" and tribal_filter="${input.tribal_filter}" in this geography at tech_filter="${input.tech_filter}" and speed_down="${input.speed_down}". Unfiltered geography rows were confirmed; the requested segment has zero population and an empty breakdown.`,
        );
      }
      if (input.include_history && BOUNDARY_DRIFT_GEOGRAPHY_TYPES.has(input.geography_type)) {
        notices.push(HISTORY_BOUNDARY_NOTICE);
      }
      if (notices.length > 0) ctx.enrich.notice(notices.join(' '));

      // Aggregate totals across all segments
      const population = summarizeSegments(segments);
      const { total: totalPop } = population;

      const coveragePct = totalPop > 0 ? ((totalPop - population.noCoverage) / totalPop) * 100 : 0;
      const unservedPct = totalPop > 0 ? (population.noCoverage / totalPop) * 100 : 0;
      const competitivePct =
        totalPop > 0 ? ((population.twoProviders + population.threeOrMore) / totalPop) * 100 : 0;

      ctx.log.info('fcc_get_coverage_summary succeeded', {
        type: input.geography_type,
        id: geographyId,
        totalPop,
        unservedPct: unservedPct.toFixed(1),
      });

      ctx.enrich({
        appliedFilters: {
          geographyType: input.geography_type,
          ...(input.geography_id !== undefined && { geographyId: input.geography_id }),
          techFilter: input.tech_filter,
          speedDownMbps: parseFloat(input.speed_down),
          urbanRuralFilter: input.urban_rural_filter,
          tribalFilter: input.tribal_filter,
        },
      });

      return {
        geography: {
          type: input.geography_type,
          id: geographyId,
          ...(geoName && { name: geoName }),
        },
        techFilter: input.tech_filter,
        speedDownMbps: parseFloat(input.speed_down),
        population,
        coveragePct: Math.round(coveragePct * 10) / 10,
        unservedPct: Math.round(unservedPct * 10) / 10,
        competitivePct: Math.round(competitivePct * 10) / 10,
        breakdown: segments.map((seg) => ({
          urbanRural: seg.urbanRural,
          tribal: seg.tribal,
          population: {
            noCoverage: seg.population.noCoverage,
            oneProvider: seg.population.oneProvider,
            twoProviders: seg.population.twoProviders,
            threeOrMore: seg.population.threeOrMore,
            total: seg.population.total,
          },
          coveragePct: Math.round(seg.coveragePct * 10) / 10,
          unservedPct: Math.round(seg.unservedPct * 10) / 10,
        })),
        ...areaVintage(input.as_of_date, input.include_history),
        ...(history && { history }),
        ...(historyMissingDates && { historyMissingDates }),
        ...(historyUnavailableDates && { historyUnavailableDates }),
      };
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      if (deadline.signal.aborted) throw deadline.signal.reason;
      throw error;
    } finally {
      clearTimeout(timer);
      if (historyTimer !== undefined) clearTimeout(historyTimer);
      deadline.abort();
      historyDeadline?.abort();
    }
  },

  format: (result) => {
    const geoLabel = result.geography.name ?? `${result.geography.type} ${result.geography.id}`;

    const lines = [
      `## ${geoLabel} — Broadband Coverage Summary`,
      `**Geography:** ${result.geography.type}=${result.geography.id}`,
      `**Technology:** ${result.techFilter} | **Speed Threshold:** ${result.speedDownMbps} Mbps | **Data Vintage:** ${result.dataVintage}`,
      ...(result.vintageNotice ? [`> ${result.vintageNotice}`] : []),
      '',
      `### Population Overview`,
      `**Total Population:** ${result.population.total.toLocaleString()}`,
      `**Covered (≥1 provider):** ${result.coveragePct}% (${(result.population.total - result.population.noCoverage).toLocaleString()})`,
      `**Unserved (0 providers):** ${result.unservedPct}% (${result.population.noCoverage.toLocaleString()})`,
      `**Competitive (2+ providers):** ${result.competitivePct}% (${(result.population.twoProviders + result.population.threeOrMore).toLocaleString()})`,
      '',
      `| Tier | Population | Share |`,
      `|:-----|:-----------|:------|`,
      `| No coverage | ${result.population.noCoverage.toLocaleString()} | ${result.unservedPct}% |`,
      `| 1 provider | ${result.population.oneProvider.toLocaleString()} | ${result.population.total > 0 ? Math.round((result.population.oneProvider / result.population.total) * 1000) / 10 : 0}% |`,
      `| 2 providers | ${result.population.twoProviders.toLocaleString()} | ${result.population.total > 0 ? Math.round((result.population.twoProviders / result.population.total) * 1000) / 10 : 0}% |`,
      `| 3+ providers | ${result.population.threeOrMore.toLocaleString()} | ${result.population.total > 0 ? Math.round((result.population.threeOrMore / result.population.total) * 1000) / 10 : 0}% |`,
    ];

    if (result.breakdown.length > 0) {
      lines.push('', '### Segment Breakdown');
      lines.push(
        '| Urban/Rural | Tribal | Total Pop | No Coverage | 1 Provider | 2 Providers | 3+ Providers | Unserved% | Coverage% |',
      );
      lines.push(
        '|:------------|:-------|:----------|:------------|:-----------|:------------|:-------------|:----------|:---------|',
      );
      for (const seg of result.breakdown) {
        const urLabel = seg.urbanRural === 'R' ? 'Rural' : 'Urban';
        const tLabel = seg.tribal === 'T' ? 'Tribal' : 'Non-tribal';
        lines.push(
          `| ${urLabel} | ${tLabel} | ${seg.population.total.toLocaleString()} | ${seg.population.noCoverage.toLocaleString()} | ${seg.population.oneProvider.toLocaleString()} | ${seg.population.twoProviders.toLocaleString()} | ${seg.population.threeOrMore.toLocaleString()} | ${seg.unservedPct}% | ${seg.coveragePct}% |`,
        );
      }
    }

    if (result.history && result.history.length > 0) {
      lines.push('', '### Filing History (Oldest First)');
      lines.push(
        '| Filing Date | Total Pop | No Coverage | 1 Provider | 2 Providers | 3+ Providers | Unserved% | Coverage% |',
      );
      lines.push(
        '|:------------|:----------|:------------|:-----------|:------------|:-------------|:----------|:----------|',
      );
      let sawPreDiscontinuity = false;
      let markedDiscontinuity = false;
      for (const row of result.history) {
        const isIsoDate = ISO_DATE_PATTERN.test(row.asOfDate);
        if (isIsoDate && row.asOfDate < '2020-12-31') {
          sawPreDiscontinuity = true;
        } else if (
          isIsoDate &&
          row.asOfDate >= '2020-12-31' &&
          sawPreDiscontinuity &&
          !markedDiscontinuity
        ) {
          markedDiscontinuity = true;
          lines.push('| — *Dec 2020 series discontinuity* — | — | — | — | — | — | — | — |');
        }
        const unserved = row.unservedPct !== undefined ? `${row.unservedPct}%` : '—';
        const coverage = row.coveragePct !== undefined ? `${row.coveragePct}%` : '—';
        lines.push(
          `| ${row.asOfDate} | ${row.total.toLocaleString()} | ${row.noCoverage.toLocaleString()} | ${row.oneProvider.toLocaleString()} | ${row.twoProviders.toLocaleString()} | ${row.threeOrMore.toLocaleString()} | ${unserved} | ${coverage} |`,
        );
      }
    }

    if (result.historyMissingDates && result.historyMissingDates.length > 0) {
      lines.push('', `**Filings Without Area Rows:** ${result.historyMissingDates.join(', ')}`);
    }

    if (result.historyUnavailableDates && result.historyUnavailableDates.length > 0) {
      lines.push(
        '',
        `**Filings Unavailable (Retry Later):** ${result.historyUnavailableDates.join(', ')}`,
      );
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
