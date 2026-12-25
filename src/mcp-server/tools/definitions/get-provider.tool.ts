/**
 * @fileoverview FCC provider national profile — coverage by speed tier and technology across Form 477 filings.
 * @module mcp-server/tools/definitions/get-provider.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  areaFilingDateInput,
  LATEST_AREA_FILING_DATE,
  providerVintage,
  vintageNoticeOutput,
} from '@/services/open-data/area-filing-periods.js';
import { getOpenDataService } from '@/services/open-data/open-data-service.js';
import {
  SPEED_TIER_LABELS,
  TECH_CODE_LABELS,
  UPLOAD_SPEED_TIER_LABELS,
} from '@/services/open-data/types.js';

const NO_POPULATION_NOTICE =
  'No national population coverage is reported for this holding company in the FCC provider summary. Business-only carriers appear this way; use fcc_search_availability for their block-level deployments.';

const HISTORICAL_NO_POPULATION_NOTICE =
  'No national population coverage is reported for this holding company in this historical FCC provider summary. Business-only carriers appear this way; fcc_search_availability covers June 2021 blocks only and cannot confirm historical block-level deployments.';

const downloadTierItem = z
  .object({
    tier: z.string().describe('Download speed threshold (e.g., "25 Mbps").'),
    population: z
      .number()
      .describe('People covered at or above this download speed, counted once each.'),
  })
  .describe('A download speed tier with its covered population.');

const uploadTierItem = z
  .object({
    tier: z.string().describe('Upload speed threshold (e.g., "10 Mbps").'),
    population: z
      .number()
      .describe('People covered at or above this upload speed, counted once each.'),
  })
  .describe('An upload speed tier with its covered population.');

function mapSpeedTiers(
  counts: Record<string, number>,
  labels: Record<string, string>,
): Array<{ tier: string; population: number }> {
  return Object.entries(labels).flatMap(([column, tier]) => {
    const population = counts[column];
    return population !== undefined && population > 0 ? [{ tier, population }] : [];
  });
}

export const getProviderTool = tool('fcc_get_provider', {
  title: 'Get Provider Profile',
  description:
    'Returns a national-level coverage profile for a specific holding company (by hoconum) across ten Form 477 filings (December 2016 through June 2021, defaulting to June 2021): technologies deployed, national all-technology population covered at each download and upload speed tier, and per-technology download and upload population breakdowns. All-technology figures count each person once regardless of how many technologies reach them; per-technology rows overlap geographically and must not be summed across technologies. Download and upload are separate marginal counts, so joint coverage at a paired speed cannot be inferred. Use fcc_search_providers to find June 2021 hoconum values and fcc_list_filing_periods for supported as_of_date values.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    hoconum: z
      .string()
      .regex(/^\d+$/)
      .describe(
        'Holding company number from fcc_search_providers — digits only, e.g. "130317" for Comcast Corporation.',
      ),
    as_of_date: areaFilingDateInput,
  }),

  output: z.object({
    hoconum: z.string().describe('Holding company number.'),
    holdingCompanyName: z
      .string()
      .describe('Holding company name as filed in the selected Form 477 period.'),
    techCodes: z
      .array(z.string())
      .describe(
        'Technology codes this provider reports nationally. Empty when the provider reports no population coverage (e.g. business-only carriers).',
      ),
    techLabels: z.array(z.string()).describe('Human-readable technology descriptions.'),
    speedTierPopulation: z
      .array(downloadTierItem)
      .describe(
        'National covered population by download speed tier, from the FCC all-technology rollup. Tiers with no coverage are omitted; empty when the provider reports no population coverage.',
      ),
    uploadSpeedTierPopulation: z
      .array(uploadTierItem)
      .describe(
        'National covered population by upload speed tier, from the FCC all-technology rollup. Tiers with no coverage are omitted. These marginal counts cannot establish coverage at a paired download/upload speed.',
      ),
    technologyPopulation: z
      .array(
        z
          .object({
            techCode: z
              .string()
              .describe('Individual Form 477 technology code (rollups excluded).'),
            techLabel: z.string().describe('Human-readable technology description.'),
            speedTierPopulation: z
              .array(downloadTierItem)
              .describe(
                'Covered population by download speed tier for this technology. Tiers with zero coverage are omitted.',
              ),
            uploadSpeedTierPopulation: z
              .array(uploadTierItem)
              .describe(
                'Covered population by upload speed tier for this technology. Tiers with zero coverage are omitted. Download and upload remain separate marginals.',
              ),
          })
          .describe('Covered population tiers for one individual technology.'),
      )
      .describe(
        'Per-technology national covered population aligned 1:1 with techCodes, excluding FCC rollup rows (all, adsl, cable, other). Technologies overlap geographically and must not be summed across entries; download and upload remain separate marginals.',
      ),
    dataVintage: z.string().describe('Form 477 filing vintage.'),
    vintageNotice: vintageNoticeOutput,
  }),

  enrichment: {
    notice: z
      .string()
      .optional()
      .describe(
        'Explanation and block lookup guidance when both national population tier arrays are empty.',
      ),
  },

  errors: [
    {
      reason: 'provider_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No provider found with the given hoconum in the selected Form 477 filing.',
      recovery:
        'Use fcc_search_providers with a holding company name to find valid hoconum values, or try a different supported as_of_date.',
    },
    {
      reason: 'live_provider_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: false,
      thrownBy: 'service',
      when: 'A live FCC Open Data lookup exceeded its 30-second budget; the queries are point lookups, so a retry reaches the same result.',
      recovery:
        'FCC Open Data is not serving this lookup right now; try again later. Operators can enable the local Form 477 mirror (FCC_MIRROR_ENABLED=true) to serve June 2021 provider profiles locally.',
    },
  ],

  async handler(input, ctx) {
    ctx.log.info('fcc_get_provider', { hoconum: input.hoconum, asOfDate: input.as_of_date });
    const service = getOpenDataService();
    const summary = await service.getProviderSummary(input.hoconum, ctx, input.as_of_date);

    if (!summary) {
      const scope =
        input.as_of_date === LATEST_AREA_FILING_DATE ? '' : ` in the ${input.as_of_date} filing`;
      throw ctx.fail(
        'provider_not_found',
        `No provider found with hoconum "${input.hoconum}"${scope}. Use fcc_search_providers to find valid hoconum values.`,
      );
    }

    const speedTierPopulation = mapSpeedTiers(summary.speedTierPopulation, SPEED_TIER_LABELS);
    const uploadSpeedTierPopulation = mapSpeedTiers(
      summary.uploadSpeedTierPopulation,
      UPLOAD_SPEED_TIER_LABELS,
    );
    const technologyPopulation = summary.technologyPopulation.map((entry) => ({
      techCode: entry.techCode,
      techLabel: TECH_CODE_LABELS[entry.techCode] ?? `Technology ${entry.techCode}`,
      speedTierPopulation: mapSpeedTiers(entry.speedTierPopulation, SPEED_TIER_LABELS),
      uploadSpeedTierPopulation: mapSpeedTiers(
        entry.uploadSpeedTierPopulation,
        UPLOAD_SPEED_TIER_LABELS,
      ),
    }));
    const techLabels = summary.techCodes.map(
      (code) => TECH_CODE_LABELS[code] ?? `Technology ${code}`,
    );

    if (speedTierPopulation.length === 0 && uploadSpeedTierPopulation.length === 0) {
      ctx.enrich.notice(
        input.as_of_date === LATEST_AREA_FILING_DATE
          ? NO_POPULATION_NOTICE
          : HISTORICAL_NO_POPULATION_NOTICE,
      );
    }

    ctx.log.info('fcc_get_provider succeeded', {
      hoconum: summary.hoconum,
      asOfDate: input.as_of_date,
      techCount: summary.techCodes.length,
    });

    return {
      hoconum: summary.hoconum,
      holdingCompanyName: summary.holdingCompanyName,
      techCodes: summary.techCodes,
      techLabels,
      speedTierPopulation,
      uploadSpeedTierPopulation,
      technologyPopulation,
      ...providerVintage(input.as_of_date),
    };
  },

  format: (result) => {
    const lines = [
      `## Provider Profile — ${result.holdingCompanyName}`,
      `**Hoconum:** ${result.hoconum} | **Data Vintage:** ${result.dataVintage}`,
      ...(result.vintageNotice ? [`> ${result.vintageNotice}`] : []),
    ];

    if (result.techCodes.length > 0) {
      lines.push('', `### Technologies Deployed`);
      for (let i = 0; i < result.techCodes.length; i++) {
        lines.push(`- **${result.techLabels[i]}** (code: ${result.techCodes[i]})`);
      }
    }

    for (const [direction, tiers] of [
      ['Download', result.speedTierPopulation],
      ['Upload', result.uploadSpeedTierPopulation],
    ] as const) {
      if (tiers.length === 0) continue;
      lines.push('', `### ${direction} Speed Tier Coverage (National Population)`);
      lines.push('| Speed Tier | Population |');
      lines.push('|:-----------|:-----------|');
      for (const tier of tiers) {
        lines.push(`| ${tier.tier} | ${tier.population.toLocaleString()} |`);
      }
    }
    if (result.speedTierPopulation.length > 0 || result.uploadSpeedTierPopulation.length > 0) {
      lines.push(
        '',
        'Each direction reports a separate population count. Coverage at a paired download/upload speed cannot be inferred.',
      );
    }

    if (result.technologyPopulation.length > 0) {
      lines.push(
        '',
        '### Coverage by Technology',
        'Technologies overlap geographically and must not be summed across entries. Download and upload remain separate marginal counts.',
      );
      for (const tech of result.technologyPopulation) {
        lines.push('', `#### ${tech.techLabel} (code: ${tech.techCode})`);
        if (tech.speedTierPopulation.length === 0 && tech.uploadSpeedTierPopulation.length === 0) {
          lines.push('No covered population reported at any speed tier.');
          continue;
        }
        for (const [direction, tiers] of [
          ['Download', tech.speedTierPopulation],
          ['Upload', tech.uploadSpeedTierPopulation],
        ] as const) {
          if (tiers.length === 0) continue;
          lines.push(
            `**${direction}**`,
            '| Speed Tier | Population |',
            '|:-----------|:-----------|',
          );
          for (const tier of tiers) {
            lines.push(`| ${tier.tier} | ${tier.population.toLocaleString()} |`);
          }
        }
      }
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
