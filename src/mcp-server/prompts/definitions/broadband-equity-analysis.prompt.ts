/**
 * @fileoverview Broadband equity analysis prompt — guides digital divide research.
 * @module mcp-server/prompts/definitions/broadband-equity-analysis.prompt
 */

import { prompt, z } from '@cyanheads/mcp-ts-core';

export const broadbandEquityAnalysisPrompt = prompt('broadband_equity_analysis', {
  description:
    'Compare historical FCC broadband coverage across demographic groups with Census and BLS data. Assess newer fixed BDC location counts separately when available.',
  args: z.object({
    region: z
      .string()
      .describe(
        'Geographic scope of the analysis — e.g., "Mississippi", "rural Appalachia", "King County WA", or "nationwide".',
      ),
    focus: z
      .enum(['underserved', 'rural', 'tribal', 'all'])
      .describe(
        '"underserved" = areas with no broadband. "rural" = rural-specific gap analysis. "tribal" = Native American connectivity. "all" = comprehensive analysis across all segments.',
      ),
  }),

  generate: (args) => {
    const focusInstructions: Record<typeof args.focus, string> = {
      underserved: `Focus on areas with zero broadband providers at 25/3 Mbps and 100/10 Mbps thresholds.
Cross-reference with Census income and poverty data to identify economic correlations.
Use fcc_find_underserved to rank areas by unserved population.`,
      rural: `Focus on rural vs. urban broadband disparities using the urban_rural_filter parameter.
Compare rural unserved percentages against national and state averages.
Use fcc_get_coverage_summary with urban_rural_filter="R" for each geography of interest.`,
      tribal: `Focus on tribal land connectivity using tribal_filter="T" (supported across fcc_get_coverage_summary, fcc_find_underserved, and fcc_compare_areas) or geography_type="tribal" (nationwide in fcc_find_underserved, or by GEOID in fcc_get_coverage_summary and fcc_compare_areas).
Compare tribal ("T") vs. non-tribal ("N") coverage rates at the same geography level.
Report each segment's population and flag empty segments before comparing rates.`,
      all: `Conduct a comprehensive analysis covering:
1. Urban vs. rural disparities (urban_rural_filter across fcc_get_coverage_summary, fcc_find_underserved, and fcc_compare_areas)
2. Tribal land connectivity gaps (tribal_filter="T" across all three area tools, or geography_type="tribal")
3. Speed tier analysis (compare 25/3 Mbps vs. 100/10 Mbps thresholds)
4. Competitive access (percentage with 2+ providers)`,
    };

    const focusText = focusInstructions[args.focus];

    return [
      {
        role: 'user',
        content: {
          type: 'text',
          text: `Conduct a broadband equity analysis for: **${args.region}**

## Analysis Framework

### Step 1 — Establish baseline coverage
Use \`fcc_get_coverage_summary\` or \`fcc_find_underserved\` to get broadband coverage data for the region.
- Choose a Form 477 filing with areaCoverageAvailable in fcc_list_filing_periods. Carry its as_of_date through geography lookup, ranking, comparison and summary calls. Match population segments explicitly because fcc_find_underserved defaults to rural.
- Technology filter: "acfow" (satellite-excluding historical terrestrial screening, including all fixed wireless). Explicit "acfosw" includes satellite.
- Compare at both 25/3 Mbps and 100/10 Mbps download/upload thresholds; the 100 key does not measure 100/20 service.
- These historical population aggregates cannot establish current BEAD eligibility or address service. The acfow combination is not an exact program-technology eligibility filter.

### Step 2 — Focus area
${focusText}

### Step 3 — Cross-reference with demographic data
Use Census or BLS MCP tools to correlate broadband access with:
- Median household income and poverty rates
- Educational attainment
- Remote work capability (BLS occupational data)
- Healthcare access patterns (CDC telehealth usage)

### Step 4 — Provider landscape
- Compare the population with zero or one provider using fcc_compare_areas at the chosen speed and date.
- For a county roster as of June 2021 only, resolve the county with fcc_search_geographies for that filing. Pass its GEOID as county_fips to fcc_search_providers with market: "consumer". Follow nextOffset and check totalCount. One matching filing qualifies a company. Its national footprints do not show which technologies it offered locally.
- For any of the ten Form 477 filings, use 2010 block IDs in fcc_search_availability with the same as_of_date as the area analysis. Compare by hoconum and pass it with that date to fcc_get_provider for a national profile. A block filing cannot establish service at every address.

### Step 5 — Check newer evidence separately
- If fcc_get_current_availability is listed, use a 2020 Census state, county, tract or block GEOID. For points, use blockFips2020 from fcc_geocode_block or query each entry in boundaryBlocks2020 separately. Record filingDate and releaseDate.
- Keep BDC locations with filed offers separate from Form 477 population. A qualifying low-latency offer must meet both speeds together (100/20 Mbps for served, at least 25/3 below that for underserved). Business-only offers count. Filtering provider technologies leaves location totals unchanged.
- If the tool is absent, report the historical findings with their dates and flag the gap in current evidence. Verify address service and program eligibility separately.
- Across December 2020 the population baseline can change. A difference in unserved counts alone cannot establish how many residents gained service.

Begin the analysis now.`,
        },
      },
    ];
  },
});
