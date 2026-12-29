/**
 * @fileoverview Fixed BDC availability from the latest locally indexed National Broadband Map.
 * @module mcp-server/tools/definitions/get-current-availability.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { readAvailability } from '@/services/current-availability.js';
import { pageLimit } from '../page-limit.js';

const name = 'fcc_get_current_availability';
const page = pageLimit(name, 200, 25);
const widths = { state: 2, county: 5, tract: 11, block: 15 };
const technologies = ['0', '10', '40', '50', '60', '61', '70', '71', '72'] as const;
const source =
  'FCC Broadband Data Collection via the Virginia Tech National Broadband Map Archive (https://broadband.cs.vt.edu/).';
const method =
  'Each location with a filed offer counts once. Its best low-latency offer on technology 10, 40, 50, 71 or 72 determines service, including business-only offers. Served requires 100/20 Mbps, underserved requires at least 25/3 below that tier, and the rest are unserved.';

/** Only registered with a complete index, independently of the FCC download API credentials. */
export const getCurrentAvailabilityTool = tool(name, {
  title: 'Get Current Broadband Availability',
  description: `Read fixed broadband location counts and provider offerings for one 2020 Census geography in the newest locally indexed BDC filing. Check filingDate and releaseDate for freshness. ${method} Technology filters affect only provider rows. Location counts cannot establish service at one address or eligibility for funding. Do not combine these counts with historical Form 477 population figures as a single trend. ${source}`,
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  input: z.object({
    geography_type: z
      .enum(['state', 'county', 'tract', 'block'])
      .describe('2020 Census geography level for geography_id.'),
    geography_id: z
      .string()
      .regex(/^\d+$/)
      .describe(
        '2020 Census GEOID with leading zeros. Use 2 digits for state, 5 for county, 11 for tract or 15 for block. For a point, use blockFips2020 from fcc_geocode_block and query each boundaryBlocks2020 entry separately.',
      ),
    technology: z
      .array(z.enum(technologies))
      .min(1)
      .optional()
      .describe(
        'BDC provider technologies. 0 Other, 10 copper, 40 cable, 50 fiber, 60 geostationary satellite, 61 non-geostationary satellite, 70 unlicensed, 71 licensed and 72 licensed-by-rule fixed wireless. Omit for all.',
      ),
    offset: z
      .int()
      .nonnegative()
      .default(0)
      .describe(
        'Zero-based provider row offset. Continue with nextOffset using the same geography and filters.',
      ),
    limit: page.input,
  }),
  output: z.object({
    geographyType: z.string().describe('Requested census geography type.'),
    geographyId: z.string().describe('Requested 2020 GEOID.'),
    filingDate: z.string().describe('As-of date of the indexed BDC filing, YYYY-MM-DD.'),
    releaseDate: z.string().describe('Map revision date for this filing, YYYY-MM-DD.'),
    source: z.string().describe('Publisher and archive attribution.'),
    locations: z
      .object({
        total: z
          .number()
          .describe(
            'Distinct locations with at least one filed offer, across all providers and technologies.',
          ),
        served: z.number().describe('Locations meeting the low-latency 100/20 Mbps tier.'),
        underserved: z.number().describe('Locations meeting the low-latency 25/3 Mbps tier only.'),
        unserved: z
          .number()
          .describe('Locations without an eligible low-latency offer of at least 25/3 Mbps.'),
      })
      .describe(method),
    providers: z
      .array(
        z
          .object({
            hoconum: z
              .string()
              .describe(
                'BDC provider ID. Try as hoconum in fcc_get_provider. Providers absent from the historical filing have no profile there.',
              ),
            brandName: z.string().describe('Filed BDC brand.'),
            technology: z.string().describe('Fixed BDC technology code.'),
            locations: z
              .number()
              .describe(
                'Distinct locations for this provider, brand and technology. Rows can overlap.',
              ),
            maxDownloadMbps: z
              .number()
              .describe('Highest advertised download in Mbps for this row.'),
            maxUploadMbps: z
              .number()
              .describe(
                'Highest advertised upload in Mbps, possibly from a different offer than the download maximum.',
              ),
            lowLatency: z.boolean().describe('At least one offer reports low latency.'),
            residential: z.boolean().describe('At least one offer serves homes.'),
            business: z.boolean().describe('At least one offer serves businesses.'),
          })
          .describe('Provider, brand and technology aggregate.'),
      )
      .describe('Provider page in provider ID, brand and technology code order.'),
    offset: z.number().describe('Provider offset applied.'),
    nextOffset: z.number().optional().describe('Next provider offset if additional rows remain.'),
    technology: z
      .array(z.string())
      .optional()
      .describe('Provider technology filter, absent when unfiltered.'),
  }),
  enrichment: {
    notice: z
      .string()
      .optional()
      .describe('Page adjustment or guidance for an empty provider page.'),
  },
  errors: [
    {
      reason: 'invalid_geography_id',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The GEOID length does not match geography_type.',
      recovery: 'Send the full 2020 GEOID including leading zeros.',
    },
    {
      reason: 'geography_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No locations are indexed for the supplied GEOID.',
      recovery:
        'Check the 2020 GEOID and try its parent geography. Missing records do not establish absence of service.',
    },
  ],
  handler(input, ctx) {
    const { geography_id: id, geography_type: type, technology, offset } = input;
    const width = widths[type];
    if (id.length !== width)
      throw ctx.fail('invalid_geography_id', `A ${type} GEOID requires ${width} digits.`);
    const { limit, notice } = page.apply(input.limit, ctx);
    ctx.signal.throwIfAborted();
    const result = readAvailability(id, technology, limit, offset);
    if (!result)
      throw ctx.fail(
        'geography_not_found',
        `No BDC location records for ${type} ${id} in this snapshot.`,
      );
    const notices = notice ? [notice] : [];
    if (!result.providers.length)
      notices.push(
        offset
          ? 'No providers on this page. Restart at offset 0.'
          : 'No providers matched the selected technology. Omit technology to see all offers.',
      );
    if (notices.length) ctx.enrich.notice(notices.join(' '));
    return {
      geographyId: id,
      geographyType: type,
      source,
      ...result,
      offset,
      ...(technology && { technology }),
    };
  },
  format: (r) => [
    {
      type: 'text',
      text: [
        `## BDC availability — ${r.geographyType} ${r.geographyId}`,
        `Filing ${r.filingDate} · Release ${r.releaseDate} · ${r.source}`,
        `Locations: ${r.locations.total} total, ${r.locations.served} served, ${r.locations.underserved} underserved, ${r.locations.unserved} unserved.`,
        method,
        `Provider offset: ${r.offset}${r.technology ? ` · Technologies: ${r.technology.join(', ')}` : ''}`,
        ...r.providers.map(
          (p) =>
            `- ${escapeMarkdownInline(p.brandName)} (hoconum ${p.hoconum}) · Technology ${p.technology} · ${p.locations} locations · Max download ${p.maxDownloadMbps} Mbps · Max upload ${p.maxUploadMbps} Mbps · Low latency ${p.lowLatency} · Residential ${p.residential} · Business ${p.business}`,
        ),
        ...(r.nextOffset === undefined ? [] : [`Next offset: ${r.nextOffset}`]),
      ].join('\n'),
    },
  ],
});
