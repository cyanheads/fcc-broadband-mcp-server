/**
 * @fileoverview FCC broadband coverage summary resource — addressable by geography type and GEOID.
 * @module mcp-server/resources/definitions/geography-summary.resource
 */

import { resource, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, validationError } from '@cyanheads/mcp-ts-core/errors';
import { fccDeadline } from '@/services/fcc-deadline.js';
import {
  FORM477_SNAPSHOT_LABEL,
  LATEST_AREA_FILING_DATE,
} from '@/services/open-data/area-filing-periods.js';
import { geographyNameNotices, readOptionalNames } from '@/services/open-data/name-lookup.js';
import { getOpenDataService } from '@/services/open-data/open-data-service.js';
import { geoidShapeError } from '@/services/open-data/types.js';

const settings = { techFilter: 'acfosw', speedDownMbps: 25 } as const;

export const geographySummaryResource = resource('fcc-broadband://geography/{type}/{id}/summary', {
  name: 'fcc-broadband-geography-summary',
  description:
    'June 2021 population by provider count, urban/rural status and tribal status at the 25/3 Mbps tier. The acfosw filter includes satellite. For the terrestrial default, use fcc_get_coverage_summary. These historical data cannot establish current eligibility or address service.',
  mimeType: 'application/json',
  params: z.object({
    type: z
      .string()
      .describe(
        'Geography type: nation, state, county, cd (congressional district), place, cbsa, or tribal.',
      ),
    id: z
      .string()
      .describe(
        'GEOID validated against the shape its type expects. State: 2 digits. County and CBSA: 5 digits. Congressional district: 4 digits. Place: 7 digits. Nation: "0". Tribal: four digits followed by uppercase R or T (e.g., "2430R"). Find IDs by name with fcc_search_geographies.',
      ),
  }),
  output: z.object({
    techFilter: z.literal(settings.techFilter).describe('Satellite-inclusive technology filter.'),
    speedDownMbps: z
      .literal(settings.speedDownMbps)
      .describe('Download threshold for the 25/3 Mbps tier.'),
    geography: z
      .object({
        type: z.string().describe('Geography type.'),
        id: z.string().describe('FIPS GEOID, or "0" for United States national coverage.'),
        name: z.string().optional().describe('Human-readable name.'),
      })
      .describe('The queried geography.'),
    population: z
      .object({
        noCoverage: z.number().describe('Population with no coverage.'),
        oneProvider: z.number().describe('Population with one provider.'),
        twoProviders: z.number().describe('Population with two providers.'),
        threeOrMore: z.number().describe('Population with three or more providers.'),
        total: z.number().describe('Total population.'),
      })
      .describe('Population counts by provider tier.'),
    coveragePct: z.number().describe('Percentage with at least one provider.'),
    unservedPct: z.number().describe('Percentage with no providers.'),
    competitivePct: z.number().describe('Percentage with two or more providers.'),
    segments: z
      .array(
        z
          .object({
            urbanRural: z.enum(['R', 'U']).describe('Rural or urban.'),
            tribal: z.enum(['T', 'N']).describe('Tribal or non-tribal.'),
            total: z.number().describe('Total population in segment.'),
            noCoverage: z.number().describe('Unserved population in segment.'),
            unservedPct: z.number().describe('Unserved percentage in segment.'),
          })
          .describe('One urban/rural × tribal/non-tribal population segment.'),
      )
      .describe('Segment breakdown.'),
    dataVintage: z.string().describe('Data vintage.'),
    notice: z.string().optional().describe('Disclosures about the queried geography or its name.'),
  }),

  errors: [
    {
      reason: 'geography_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No Area Table rows exist for this geography in the June 2021 filing.',
      recovery: `Call fcc_search_geographies with as_of_date="${LATEST_AREA_FILING_DATE}" to check June 2021 IDs, or call fcc_get_coverage_summary with an earlier as_of_date if this ID belongs to a prior filing.`,
    },
    {
      reason: 'fcc_open_data_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: true,
      when: 'Required FCC Open Data reads exceed the shared 48 second deadline.',
      recovery: 'Retry the request later when FCC Open Data is available.',
    },
  ],

  async handler(params, ctx) {
    const validTypes = ['nation', 'state', 'county', 'cd', 'place', 'cbsa', 'tribal'];
    if (!validTypes.includes(params.type)) {
      throw validationError(
        `Invalid geography type "${params.type}". Valid types: ${validTypes.join(', ')}.`,
      );
    }

    if (params.type !== 'nation') {
      const shapeError = geoidShapeError(params.type, params.id);
      if (shapeError) {
        throw validationError(shapeError, {
          recovery: {
            hint: 'Find a GEOID for this type by name with fcc_search_geographies.',
          },
        });
      }
    }

    const service = getOpenDataService();
    const geographyId = params.type === 'nation' ? '0' : params.id;
    const availability = { callerSignal: ctx.signal, unavailableIds: new Set<string>() };
    using requestCtx = fccDeadline(ctx, () =>
      ctx.fail(
        'fcc_open_data_timeout',
        'FCC Open Data reads exceeded their shared 48 second deadline.',
      ),
    );
    const [segments, geoName] = await Promise.all([
      service.getAreaSegments(
        {
          geographyType: params.type,
          ...(params.type !== 'nation' && { geographyId: params.id }),
          techFilter: settings.techFilter,
          speedDown: String(settings.speedDownMbps),
        },
        requestCtx,
      ),
      readOptionalNames(
        () => service.getGeographyName(params.type, geographyId, requestCtx),
        [geographyId],
        availability,
        requestCtx.signal,
      ),
    ]);

    /*
     * No Area Table rows at all means the GEOID has no rows in the June 2021
     * filing — distinct from a geography whose rows report zero population,
     * which still comes back as segments and reads as genuine zero coverage below.
     */
    if (segments.length === 0) {
      throw ctx.fail(
        'geography_not_found',
        `No Area Table rows found for geography type="${params.type}", id="${geographyId}" in the ${LATEST_AREA_FILING_DATE} (June 2021) filing. Geography IDs can differ between Form 477 filings.`,
        ctx.recoveryFor('geography_not_found'),
      );
    }

    let totalNoCoverage = 0;
    let totalOne = 0;
    let totalTwo = 0;
    let totalThreePlus = 0;
    let totalPop = 0;

    for (const seg of segments) {
      totalNoCoverage += seg.population.noCoverage;
      totalOne += seg.population.oneProvider;
      totalTwo += seg.population.twoProviders;
      totalThreePlus += seg.population.threeOrMore;
      totalPop += seg.population.total;
    }

    const coveragePct = totalPop > 0 ? ((totalPop - totalNoCoverage) / totalPop) * 100 : 0;
    const unservedPct = totalPop > 0 ? (totalNoCoverage / totalPop) * 100 : 0;
    const competitivePct = totalPop > 0 ? ((totalTwo + totalThreePlus) / totalPop) * 100 : 0;

    const notices = geographyNameNotices(
      [geographyId],
      new Map(geoName ? [[geographyId, geoName]] : []),
      availability.unavailableIds,
    );
    if (params.type === 'nation' && params.id !== '0') {
      notices.unshift(
        `National coverage uses GEOID "0". The URI GEOID "${params.id}" was ignored.`,
      );
    }
    return {
      ...settings,
      ...(notices.length > 0 && { notice: notices.join(' ') }),
      geography: {
        type: params.type,
        id: geographyId,
        ...(geoName && { name: geoName }),
      },
      population: {
        noCoverage: totalNoCoverage,
        oneProvider: totalOne,
        twoProviders: totalTwo,
        threeOrMore: totalThreePlus,
        total: totalPop,
      },
      coveragePct: Math.round(coveragePct * 10) / 10,
      unservedPct: Math.round(unservedPct * 10) / 10,
      competitivePct: Math.round(competitivePct * 10) / 10,
      segments: segments.map((seg) => ({
        urbanRural: seg.urbanRural,
        tribal: seg.tribal,
        total: seg.population.total,
        noCoverage: seg.population.noCoverage,
        unservedPct: Math.round(seg.unservedPct * 10) / 10,
      })),
      dataVintage: FORM477_SNAPSHOT_LABEL,
    };
  },
});
