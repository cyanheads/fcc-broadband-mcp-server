/**
 * @fileoverview FCC broadband availability search by census block — queries ISPs and speeds
 * for one census block or a batch of up to 100 distinct 2010 census blocks.
 * @module mcp-server/tools/definitions/search-availability.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { fccDeadline } from '@/services/fcc-deadline.js';
import {
  areaFilingDateInput,
  FORM477_SNAPSHOT_LABEL,
  LATEST_AREA_FILING_DATE,
} from '@/services/open-data/area-filing-periods.js';
import { getOpenDataService } from '@/services/open-data/open-data-service.js';
import { sortDeploymentRecords, TECH_CODE_LABELS, TECH_CODES } from '@/services/open-data/types.js';

const MAX_BLOCKS_PER_CALL = 100;

function formatBlockSample(blocks: readonly { blockFips: string }[], maxShown = 5): string {
  const shown = blocks.slice(0, maxShown).map((b) => b.blockFips);
  return blocks.length > maxShown
    ? `${shown.join(', ')}, and ${blocks.length - maxShown} more`
    : shown.join(', ');
}

export const searchAvailabilityTool = tool('fcc_search_availability', {
  title: 'Search Broadband Availability',
  description:
    'Find broadband providers and advertised consumer speeds in one Form 477 filing from December 2016 through June 2021 (default). Business-only filings report availability without business bandwidth. Use fcc_geocode_block with a street address or coordinates, then pass blockFips or boundaryBlocks (2010). Reads up to 100 distinct blocks in request order and returns overflow in remainingBlocks. Compare providers by hoconum across filings. Block reports cannot establish address service. For newer BDC data, use fcc_get_current_availability with a 2020 block GEOID when listed.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    as_of_date: areaFilingDateInput,
    block_fips: z
      .union([
        z
          .string()
          .regex(/^\d{15}$/)
          .describe('Single 15-digit 2010 census block FIPS code (e.g., "530330081002024").'),
        z
          .array(
            z
              .string()
              .regex(/^\d{15}$/)
              .describe('15-digit 2010 census block FIPS code (e.g., "530330081002024").'),
          )
          .min(1)
          .describe(
            'Non-empty array of 15-digit 2010 census block FIPS codes (e.g., boundaryBlocks from fcc_geocode_block). Duplicates are collapsed preserving request order; up to 100 distinct blocks are read per call and overflow is returned in remainingBlocks.',
          ),
      ])
      .describe(
        'One 15-digit 2010 block FIPS code or a non-empty array of them from fcc_geocode_block. The same digits may identify a different block on 2020 boundaries. Use only 2010 IDs for every Form 477 filing.',
      ),
    tech_filter: z
      .array(z.enum(TECH_CODES))
      .optional()
      .describe(
        'Technology codes to filter, from the complete Form 477 taxonomy: 0=All other, 10=Asymmetric xDSL, 11=ADSL2, 12=VDSL, 20=Symmetric xDSL, 30=Other copper wireline, 40=Cable modem, 41=Cable modem DOCSIS 1/1.1/2.0, 42=Cable modem DOCSIS 3.0, 43=Cable modem DOCSIS 3.1, 50=Fiber to the end user, 60=Satellite, 70=Terrestrial fixed wireless, 90=Electric power line. Omit to return all technologies.',
      ),
    min_speed_down: z
      .number()
      .min(0)
      .optional()
      .describe(
        'Minimum advertised consumer download speed in Mbps. Business-only filings have no reported consumer bandwidth. Omit to return all providers regardless of speed.',
      ),
    consumer: z
      .boolean()
      .optional()
      .describe(
        'Filter to consumer service (true) or business service (false). Omit to return both consumer and business offerings.',
      ),
  }),

  output: z.object({
    blockFips: z
      .string()
      .optional()
      .describe(
        'The queried census block FIPS code. Present only when one distinct block was requested; omitted for multi-block queries.',
      ),
    blocks: z
      .array(
        z
          .object({
            blockFips: z.string().describe('15-digit 2010 census block FIPS code.'),
            totalProviders: z
              .number()
              .describe(
                'Number of distinct holding companies offering matching service at this block after filters.',
              ),
            hasFiling: z
              .boolean()
              .describe(
                'Whether the FCC Form 477 deployment dataset has any filing for this block before filters are applied.',
              ),
          })
          .describe('Per-block availability summary.'),
      )
      .describe('Per-block summaries for every block read in this call, in request order.'),
    providers: z
      .array(
        z
          .object({
            blockFips: z
              .string()
              .describe('15-digit 2010 census block FIPS code where this offering is reported.'),
            providerId: z.string().describe('FCC-assigned Form 477 filing number.'),
            providerName: z.string().describe('Registered provider name.'),
            frn: z
              .string()
              .optional()
              .describe('FCC Registration Number, including leading zeros.'),
            dbaName: z.string().optional().describe('Doing-business-as name published by the FCC.'),
            holdingCompanyName: z
              .string()
              .describe('Parent holding company name (e.g., "Comcast").'),
            hoconum: z
              .string()
              .describe(
                'Holding company number — use with fcc_get_provider for a national profile.',
              ),
            stateAbbr: z.string().describe('State where coverage is reported.'),
            techCode: z
              .string()
              .describe(
                'FCC Form 477 technology code (e.g., "50" = fiber, "43" = cable DOCSIS 3.1, "60" = satellite).',
              ),
            techLabel: z.string().describe('Human-readable technology description.'),
            maxDownloadMbps: z
              .number()
              .describe('FCC advertised consumer download bandwidth column in Mbps.'),
            maxUploadMbps: z
              .number()
              .describe('FCC advertised consumer upload bandwidth column in Mbps.'),
            speedBasis: z
              .enum(['consumer', 'not_reported'])
              .describe(
                'Consumer bandwidth for consumer and dual-market filings; business-only filings supply no advertised business speed.',
              ),
            consumer: z.boolean().describe('Whether this offering serves consumers.'),
            business: z.boolean().describe('Whether this offering serves businesses.'),
          })
          .describe('One ISP offering at a queried census block.'),
      )
      .describe('ISP offerings reported across the queried census blocks, in deterministic order.'),
    totalProviders: z
      .number()
      .describe(
        'Total number of distinct holding companies offering matching service across all read blocks.',
      ),
    remainingBlocks: z
      .array(z.string())
      .optional()
      .describe(
        'Distinct requested block FIPS codes beyond the 100-block per-call cap, in request order. Pass this array as block_fips with the same as_of_date and filters.',
      ),
    dataVintage: z
      .string()
      .describe('Selected Form 477 deployment filing date or June 2021 snapshot label.'),
  }),

  // Agent-facing success-path context: applied filter echo and notices.
  // Reaches both structuredContent and content[] trailer without a format() entry.
  enrichment: {
    appliedFilters: z
      .object({
        asOfDate: z.string().describe('Selected deployment filing in YYYY-MM-DD format.'),
        techFilter: z
          .array(z.string())
          .optional()
          .describe('Technology codes applied as a filter. Absent when no tech filter was used.'),
        minSpeedDown: z
          .number()
          .optional()
          .describe(
            'Minimum advertised consumer download speed in Mbps. Absent when no speed filter was used.',
          ),
        consumerFilter: z
          .boolean()
          .optional()
          .describe(
            'Market filter applied. True selects filings serving consumers and false selects filings serving businesses. Dual-market filings qualify for either.',
          ),
      })
      .describe('Filters applied to this query.'),
    notice: z
      .string()
      .optional()
      .describe(
        'Guidance for over-100 block overflow (remainingBlocks), blocks with no FCC filings versus filtered-out offerings, or temporarily unavailable mirrored identity details.',
      ),
  },

  enrichmentTrailer: {
    appliedFilters: {
      render: (filters) => {
        const lines = [`- **Filing date:** ${filters.asOfDate}`];
        if (filters.techFilter?.length)
          lines.push(`- **Tech filter:** ${filters.techFilter.join(', ')}`);
        if (filters.minSpeedDown !== undefined)
          lines.push(`- **Min speed:** ${filters.minSpeedDown} Mbps down (consumer bandwidth)`);
        if (filters.consumerFilter !== undefined)
          lines.push(
            `- **Service type:** ${filters.consumerFilter ? 'Consumer' : 'Business'} service (includes dual-market filings)`,
          );
        return `**Applied Filters:**\n${lines.join('\n')}`;
      },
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
      reason: 'block_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No providers in the FCC dataset for any queried census block (when unfiltered).',
      recovery:
        'Blocks may be non-residential, 2020-vintage, or have no reported coverage. Try fcc_geocode_block to verify 2010 block FIPS codes or check nearby blocks.',
    },
  ],

  async handler(input, ctx) {
    const rawBlocks = Array.isArray(input.block_fips) ? input.block_fips : [input.block_fips];
    const distinctBlocks = [...new Set(rawBlocks)];
    const blocksToRead = distinctBlocks.slice(0, MAX_BLOCKS_PER_CALL);
    const remainingBlocks = distinctBlocks.slice(MAX_BLOCKS_PER_CALL);
    const singleBlock = distinctBlocks.length === 1 ? blocksToRead[0] : undefined;

    ctx.log.info('fcc_search_availability', {
      blockCount: distinctBlocks.length,
      readBlockCount: blocksToRead.length,
      ...(singleBlock !== undefined && { blockFips: singleBlock }),
    });
    const service = getOpenDataService();

    const filedBlocks = new Set<string>();
    const notices: string[] = [];
    using requestCtx = fccDeadline(ctx, () =>
      ctx.fail(
        'fcc_open_data_timeout',
        'FCC Open Data reads exceeded their shared 48 second deadline.',
      ),
    );
    const records = await service.getDeploymentByBlock(
      singleBlock ?? blocksToRead,
      {
        asOfDate: input.as_of_date,
        ...(input.tech_filter?.length && { techCodes: input.tech_filter }),
        ...(input.min_speed_down !== undefined && { minSpeedDown: input.min_speed_down }),
        ...(input.consumer !== undefined && { consumer: input.consumer }),
        filedBlocks,
        notices,
      },
      requestCtx,
    );

    const sortedRecords = sortDeploymentRecords(records, blocksToRead);
    const holdingCompanyNumbers = new Set<string>();
    const hoconumsByBlock = new Map<string, Set<string>>();

    for (const r of sortedRecords) {
      filedBlocks.add(r.blockFips);
      holdingCompanyNumbers.add(r.hoconum);
      let blockHoconums = hoconumsByBlock.get(r.blockFips);
      if (!blockHoconums) {
        blockHoconums = new Set<string>();
        hoconumsByBlock.set(r.blockFips, blockHoconums);
      }
      blockHoconums.add(r.hoconum);
    }

    const blocks = blocksToRead.map((blockFips) => ({
      blockFips,
      totalProviders: hoconumsByBlock.get(blockFips)?.size ?? 0,
      hasFiling: filedBlocks.has(blockFips),
    }));

    const hasActiveFilter =
      Boolean(input.tech_filter?.length) ||
      input.min_speed_down !== undefined ||
      input.consumer !== undefined;

    if (!hasActiveFilter && remainingBlocks.length === 0 && !blocks.some((b) => b.hasFiling)) {
      const msg =
        singleBlock !== undefined
          ? `No broadband providers found for census block ${singleBlock}. The block may be non-residential or have no reported coverage.`
          : `No broadband providers found for any of the ${blocksToRead.length} queried census blocks (${formatBlockSample(blocks)}). The blocks may be non-residential, 2020-vintage, or have no reported coverage.`;
      throw ctx.fail('block_not_found', `Form 477 filing ${input.as_of_date}. ${msg}`);
    }

    const providers = sortedRecords.map((r) => ({
      blockFips: r.blockFips,
      providerId: r.providerId,
      providerName: r.providerName,
      ...(r.frn && { frn: r.frn }),
      ...(r.dbaName && { dbaName: r.dbaName }),
      holdingCompanyName: r.holdingCompanyName,
      hoconum: r.hoconum,
      stateAbbr: r.stateAbbr,
      techCode: r.techCode,
      techLabel: TECH_CODE_LABELS[r.techCode] ?? `Technology ${r.techCode}`,
      maxDownloadMbps: r.maxDownloadMbps,
      maxUploadMbps: r.maxUploadMbps,
      speedBasis: r.consumer ? ('consumer' as const) : ('not_reported' as const),
      consumer: r.consumer,
      business: r.business,
    }));

    ctx.log.info('fcc_search_availability succeeded', {
      readBlockCount: blocksToRead.length,
      recordCount: sortedRecords.length,
      distinctHolcos: holdingCompanyNumbers.size,
      ...(remainingBlocks.length > 0 && { remainingBlockCount: remainingBlocks.length }),
    });

    const appliedFilters = {
      asOfDate: input.as_of_date,
      ...(input.tech_filter?.length && { techFilter: input.tech_filter }),
      ...(input.min_speed_down !== undefined && { minSpeedDown: input.min_speed_down }),
      ...(input.consumer !== undefined && { consumerFilter: input.consumer }),
    };
    ctx.enrich({ appliedFilters });

    const noFilingBlocks = blocks.filter((b) => !b.hasFiling);
    const filteredOutBlocks = blocks.filter((b) => b.hasFiling && b.totalProviders === 0);

    if (providers.length === 0) {
      if (filteredOutBlocks.length > 0 && noFilingBlocks.length === 0) {
        notices.push(
          singleBlock !== undefined
            ? `FCC Form 477 filings exist for block ${singleBlock}, but none matched the current filters. Try removing tech, speed, or service-type filters.`
            : `FCC Form 477 filings exist for all ${blocks.length} queried blocks, but none matched the current filters. Try removing tech, speed, or service-type filters.`,
        );
      } else if (noFilingBlocks.length > 0 && filteredOutBlocks.length === 0) {
        const filterNote = hasActiveFilter ? ' (independent of active filters)' : '';
        notices.push(
          singleBlock !== undefined
            ? `No FCC Form 477 filings exist for block ${singleBlock}${filterNote}. Verify the 2010 FIPS code with fcc_geocode_block or check a nearby block.`
            : `No FCC Form 477 filings exist for any of the ${blocks.length} queried blocks${filterNote}. Verify the 2010 FIPS codes with fcc_geocode_block or check nearby blocks.`,
        );
      } else {
        notices.push(
          `No offerings matched the current filters: ${filteredOutBlocks.length} block(s) had FCC filings excluded by filters (${formatBlockSample(filteredOutBlocks)}), and ${noFilingBlocks.length} block(s) had no FCC Form 477 filings at all (${formatBlockSample(noFilingBlocks)}). Try relaxing filters or verifying the unfiled FIPS codes with fcc_geocode_block.`,
        );
      }
    } else if (noFilingBlocks.length > 0) {
      notices.push(
        `No FCC Form 477 filings exist for ${noFilingBlocks.length} of ${blocks.length} read blocks (${formatBlockSample(noFilingBlocks)}); those blocks may be non-residential, 2020-vintage, or have no reported coverage.`,
      );
    }

    if (remainingBlocks.length > 0) {
      notices.push(
        `Read the first ${MAX_BLOCKS_PER_CALL} of ${distinctBlocks.length} distinct blocks. Pass the ${remainingBlocks.length} entries in remainingBlocks as block_fips to fcc_search_availability with as_of_date=${input.as_of_date} and the same filters.`,
      );
    }

    if (notices.length > 0) {
      ctx.enrich.notice(`Form 477 filing ${input.as_of_date}. ${notices.join(' ')}`);
    }

    return {
      ...(singleBlock !== undefined && { blockFips: singleBlock }),
      blocks,
      providers,
      totalProviders: holdingCompanyNumbers.size,
      ...(remainingBlocks.length > 0 && { remainingBlocks }),
      dataVintage:
        input.as_of_date === LATEST_AREA_FILING_DATE ? FORM477_SNAPSHOT_LABEL : input.as_of_date,
    };
  },

  format: (result) => {
    const heading = result.blockFips
      ? `## Broadband Availability — Block ${result.blockFips}`
      : `## Broadband Availability — ${result.blocks.length} Census Blocks`;
    const lines = [
      heading,
      `**Data Vintage:** ${result.dataVintage}`,
      `**Distinct Providers:** ${result.totalProviders}`,
      '',
    ];

    if (result.blocks.length > 0) {
      lines.push('### Blocks');
      for (const b of result.blocks) {
        lines.push(
          `- **${b.blockFips}:** ${b.totalProviders} distinct provider(s) (hasFiling: ${b.hasFiling ? 'true' : 'false'})`,
        );
      }
      lines.push('');
    }

    if (result.remainingBlocks?.length) {
      lines.push(
        `**Remaining Blocks (${result.remainingBlocks.length}):** ${result.remainingBlocks.join(', ')}`,
      );
      lines.push('');
    }

    if (result.providers.length === 0) {
      lines.push(
        result.blockFips
          ? 'No providers found for this census block.'
          : 'No providers found for the queried census blocks.',
      );
    } else {
      for (const p of result.providers) {
        lines.push(`### ${p.holdingCompanyName} (${p.providerName})`);
        lines.push(
          `**Block:** ${p.blockFips} | **Hoconum:** ${p.hoconum} | **Provider ID:** ${p.providerId}`,
        );
        if (p.frn) lines.push(`**FRN:** ${escapeMarkdownInline(p.frn)}`);
        if (p.dbaName) lines.push(`**DBA:** ${escapeMarkdownInline(p.dbaName)}`);
        lines.push(`**Technology:** ${p.techLabel} (code: ${p.techCode})`);
        lines.push(
          p.speedBasis === 'consumer'
            ? `**Advertised consumer speed:** ${p.maxDownloadMbps} Mbps down / ${p.maxUploadMbps} Mbps up`
            : `**Speed:** speed not reported (business-only offering). FCC consumer columns (Mbps): download ${p.maxDownloadMbps}, upload ${p.maxUploadMbps}.`,
        );
        const serviceTypes = [p.consumer && 'Consumer', p.business && 'Business']
          .filter(Boolean)
          .join(', ');
        lines.push(`**Service Type:** ${serviceTypes || 'Unknown'} | **State:** ${p.stateAbbr}`);
        lines.push('');
      }
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
