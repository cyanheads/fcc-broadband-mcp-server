/**
 * @fileoverview Census address estimates and FCC block lookups for Form 477 and BDC.
 * @module mcp-server/tools/definitions/geocode-block.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { geocodeAddress } from '@/services/geo-api/census-geocoder.js';
import { getGeoApiService } from '@/services/geo-api/geo-api-service.js';

export const geocodeBlockTool = tool('fcc_geocode_block', {
  title: 'Geocode Census Block',
  description:
    'Find FCC census blocks from a US street address or latitude and longitude. Addresses go to the Census Geocoder for an estimated point. Coordinates go to the FCC Geo API. Use blockFips or all boundaryBlocks (2010) with fcc_search_availability for Form 477. Use blockFips2020 or each of boundaryBlocks2020 with fcc_get_current_availability when listed. Neither lookup establishes service at an address.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },

  input: z
    .object({
      // Census counts UTF-16 units. Zod's string max counts code points.
      address: z
        .string()
        .trim()
        .refine(
          (value) => value.length <= 100,
          'Provide an address of at most 100 UTF-16 code units.',
        )
        .optional()
        .describe(
          'US street address with city and state or ZIP (up to 100 UTF-16 code units), sent to the Census Geocoder. Omit latitude and longitude.',
        ),
      latitude: z
        .number()
        .min(-90)
        .max(90)
        .optional()
        .describe(
          'Latitude of the location in decimal degrees (e.g., 47.6062 for Seattle, WA). Must be within the continental US, Alaska, Hawaii, or US territories.',
        ),
      longitude: z
        .number()
        .min(-180)
        .max(180)
        .optional()
        .describe(
          'Longitude of the location in decimal degrees (e.g., -122.3321 for Seattle, WA). Negative for western hemisphere.',
        ),
    })
    .refine(
      (
        value,
      ): value is
        | { address: string; latitude?: never; longitude?: never }
        | { latitude: number; longitude: number; address?: string } =>
        value.address
          ? value.latitude === undefined && value.longitude === undefined
          : value.latitude !== undefined && value.longitude !== undefined,
      'Provide either a street address or both latitude and longitude.',
    ),

  output: z.object({
    matchedAddress: z
      .string()
      .optional()
      .describe('Street address matched by the Census Geocoder for an address lookup.'),
    latitude: z
      .number()
      .optional()
      .describe('Estimated latitude of the address in decimal degrees.'),
    longitude: z
      .number()
      .optional()
      .describe('Estimated longitude of the address in decimal degrees.'),
    blockFips2020: z
      .string()
      .optional()
      .describe('Primary 2020 census block for BDC when available.'),
    boundaryBlocks2020: z
      .array(z.string())
      .optional()
      .describe(
        'Every intersecting 2020 block when multiple blocks meet, with blockFips2020 first.',
      ),
    blockFips: z
      .string()
      .describe(
        '15-digit census block FIPS code on 2010 census boundaries (e.g., "530330081002024"). Pass this to fcc_search_availability to look up broadband providers.',
      ),
    boundaryBlocks: z
      .array(z.string())
      .optional()
      .describe(
        'All distinct 15-digit 2010 census block FIPS codes intersecting this coordinate, with blockFips first. Present only when the coordinate lies on a boundary shared by two or more blocks; may span counties or states while county and state fields describe blockFips.',
      ),
    censusVintage: z
      .string()
      .describe(
        'Decennial census whose block boundaries blockFips belongs to. Always "2010" — the vintage the Form 477 deployment dataset behind fcc_search_availability is keyed by.',
      ),
    countyFips: z
      .string()
      .describe('5-digit county FIPS code (e.g., "53033" for King County, WA).'),
    countyName: z.string().describe('Human-readable county name (e.g., "King").'),
    stateFips: z.string().describe('2-digit state FIPS code (e.g., "53" for Washington).'),
    stateCode: z.string().describe('2-letter state abbreviation (e.g., "WA").'),
    stateName: z.string().describe('Full state name (e.g., "Washington").'),
  }),

  enrichment: {
    notice: z
      .string()
      .optional()
      .describe('Address estimate, boundary guidance by vintage, or unavailable 2020 block.'),
  },

  errors: [
    {
      reason: 'census_geocoder_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      thrownBy: 'service',
      retryable: true,
      when: 'Census Geocoder failed or returned unusable matches.',
      recovery: 'Try again later or supply latitude and longitude directly.',
    },
    {
      reason: 'address_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'Census Geocoder returned no matches.',
      recovery: 'Provide a street address with city and state or ZIP. PO boxes may not resolve.',
    },
    {
      reason: 'ambiguous_address',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Census Geocoder returned multiple matches.',
      recovery: 'Resubmit the latitude and longitude of one candidate without address.',
    },
    {
      reason: 'geo_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'The FCC Geo API timed out before returning a complete response.',
      recovery: 'Retry these coordinates later or resubmit the address. The FCC Geo API timed out.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'geo_backend_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The FCC Geo API reports a structured backend fault with HTTP 400.',
      recovery:
        'Retry these coordinates later or resubmit the address. The FCC Geo API backend is temporarily unavailable.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'block_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No census block found at the given coordinates — may be over water or outside US coverage.',
      recovery:
        'Check the street address or coordinate pair for a US location on land. Try nearby coordinates.',
    },
  ],

  async handler(input, ctx) {
    let point: { latitude: number; longitude: number; matchedAddress?: string };
    if (input.latitude !== undefined) {
      point = input;
    } else {
      const candidates = await geocodeAddress(input.address, ctx);
      const [candidate] = candidates;
      if (!candidate) throw ctx.fail('address_not_found', 'Census Geocoder found no matches.');
      if (candidates.length > 1) {
        const choices = candidates.map(
          ({ matchedAddress, latitude, longitude }) =>
            `${matchedAddress} (latitude ${latitude}, longitude ${longitude})`,
        );
        throw ctx.fail('ambiguous_address', 'Census Geocoder found multiple matches.', {
          candidates,
          recovery: {
            hint: `Resubmit one candidate using latitude and longitude without address. ${choices.join(' · ')}`,
          },
        });
      }
      point = candidate;
    }
    const match = 'matchedAddress' in point ? point : undefined;
    const result = await getGeoApiService().findBlocks(point.latitude, point.longitude, ctx);

    if (!result) {
      throw ctx.fail(
        'block_not_found',
        'No census block found at the given coordinates — may be over water or outside US coverage.',
      );
    }

    const notices = [];
    if (match)
      notices.push(
        'The point is a Census street-range estimate. Block filings cannot establish service at the address.',
      );
    if (result.boundaryBlocks) {
      notices.push(
        `This coordinate lies on a 2010 boundary shared by ${result.boundaryBlocks.length} blocks (${result.boundaryBlocks.join(', ')}). Pass boundaryBlocks as block_fips to fcc_search_availability because providers may differ. County and state fields describe the primary block ${result.blockFips}.`,
      );
    }
    if (!result.blockFips2020)
      notices.push(
        'The FCC returned no usable 2020 block. Retry later for BDC. Use 2010 blocks only for Form 477.',
      );
    if (result.boundaryBlocks2020)
      notices.push(
        `The 2020 boundary intersects ${result.boundaryBlocks2020.join(', ')}. Check each separately with fcc_get_current_availability when listed.`,
      );
    if (notices.length) ctx.enrich.notice(notices.join(' '));

    ctx.log.info('fcc_geocode_block succeeded', {
      blockFips: result.blockFips,
      ...(result.boundaryBlocks && { boundaryBlockCount: result.boundaryBlocks.length }),
    });
    return { ...result, ...match };
  },

  format: (result) => {
    const lines = [
      `## Census Block Location`,
      ...(result.matchedAddress
        ? [
            `**Matched address:** ${escapeMarkdownInline(result.matchedAddress)} (latitude ${result.latitude}, longitude ${result.longitude})`,
          ]
        : []),
      `**Block FIPS:** \`${result.blockFips}\` (${result.censusVintage} census boundaries)`,
      `**County:** ${result.countyName} (FIPS: ${result.countyFips})`,
      `**State:** ${result.stateName} (${result.stateCode}, FIPS: ${result.stateFips})`,
    ];
    if (result.boundaryBlocks?.length) {
      lines.push(
        `**Boundary Blocks:** ${result.boundaryBlocks.map((fips) => `\`${fips}\``).join(', ')}`,
      );
    }
    lines.push(
      ``,
      result.boundaryBlocks?.length
        ? `Pass \`block_fips: ${JSON.stringify(result.boundaryBlocks)}\` to \`fcc_search_availability\` to look up broadband providers across all intersecting ${result.censusVintage} blocks.`
        : `Use \`block_fips: "${result.blockFips}"\` with \`fcc_search_availability\` to look up broadband providers — Form 477 deployment data is keyed by ${result.censusVintage} blocks.`,
    );
    if (result.blockFips2020) {
      lines.push(`**2020 Block FIPS:** \`${result.blockFips2020}\``);
      if (result.boundaryBlocks2020)
        lines.push(`**2020 Boundary Blocks:** ${result.boundaryBlocks2020.join(', ')}`);
      lines.push(
        'When fcc_get_current_availability is listed, pass geography_type="block" and one 2020 block at a time as geography_id.',
      );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
