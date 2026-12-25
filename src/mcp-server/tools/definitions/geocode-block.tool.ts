/**
 * @fileoverview FCC census block geocoder — converts lat/lon to census block FIPS.
 * @module mcp-server/tools/definitions/geocode-block.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getGeoApiService } from '@/services/geo-api/geo-api-service.js';

export const geocodeBlockTool = tool('fcc_geocode_block', {
  title: 'Geocode Census Block',
  description:
    'Converts a latitude/longitude coordinate to a 15-digit census block FIPS code, plus county FIPS, county name, state FIPS, state code, and state name. This is the required prerequisite for fcc_search_availability since the broadband dataset is indexed by census block, not address. The block is resolved against 2010 census boundaries, the vintage the Form 477 deployment dataset is keyed by, so the returned blockFips can be passed straight to fcc_search_availability; a 2020-vintage block ID from another source will not match. When the coordinate lies on a boundary between multiple blocks, boundaryBlocks lists every intersecting 2010 block (which may span counties or states) so callers can check broadband availability across all of them. Uses the FCC public Geo API — no authentication required.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    latitude: z
      .number()
      .min(-90)
      .max(90)
      .describe(
        'Latitude of the location in decimal degrees (e.g., 47.6062 for Seattle, WA). Must be within the continental US, Alaska, Hawaii, or US territories.',
      ),
    longitude: z
      .number()
      .min(-180)
      .max(180)
      .describe(
        'Longitude of the location in decimal degrees (e.g., -122.3321 for Seattle, WA). Negative for western hemisphere.',
      ),
  }),

  output: z.object({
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
      .describe(
        'Disclosure emitted when the coordinate lies on a census block boundary, advising callers to check every block in boundaryBlocks with fcc_search_availability.',
      ),
  },

  errors: [
    {
      reason: 'geo_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'The FCC Geo API timed out before returning a complete response.',
      recovery: 'Retry these coordinates later; the FCC Geo API timed out.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'geo_backend_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The FCC Geo API reports a structured backend fault with HTTP 400.',
      recovery:
        'Retry these coordinates later; the FCC Geo API backend is temporarily unavailable.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'block_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No census block found at the given coordinates — may be over water or outside US coverage.',
      recovery:
        'Verify the coordinates are within US territory and not over a large body of water. Try nearby coordinates.',
    },
  ],

  async handler(input, ctx) {
    ctx.log.info('fcc_geocode_block', { latitude: input.latitude, longitude: input.longitude });
    const service = getGeoApiService();
    const result = await service.findBlock(input.latitude, input.longitude, ctx);

    if (!result) {
      throw ctx.fail(
        'block_not_found',
        'No census block found at the given coordinates — may be over water or outside US coverage.',
      );
    }

    if (result.boundaryBlocks) {
      ctx.enrich.notice(
        `This coordinate lies on a census block boundary shared by ${result.boundaryBlocks.length} blocks (${result.boundaryBlocks.join(', ')}). Neighboring blocks can report different providers; pass boundaryBlocks as block_fips to fcc_search_availability (or check each block individually) to see full coverage. County and state fields describe the primary block ${result.blockFips}.`,
      );
    }

    ctx.log.info('fcc_geocode_block succeeded', {
      blockFips: result.blockFips,
      ...(result.boundaryBlocks && { boundaryBlockCount: result.boundaryBlocks.length }),
    });
    return result;
  },

  format: (result) => {
    const lines = [
      `## Census Block Location`,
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
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
