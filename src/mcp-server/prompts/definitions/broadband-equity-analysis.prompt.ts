/**
 * @fileoverview Broadband equity analysis prompt — guides digital divide research.
 * @module mcp-server/prompts/definitions/broadband-equity-analysis.prompt
 */

import { prompt, z } from '@cyanheads/mcp-ts-core';

export const broadbandEquityAnalysisPrompt = prompt('broadband_equity_analysis', {
  description:
    'Structures a digital divide analysis comparing broadband access across demographic groups. ' +
    'Guides chaining FCC broadband data with Census demographics and BLS labor statistics.',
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
    const focusInstructions: Record<string, string> = {
      underserved: `Focus on areas with zero broadband providers at 25/3 Mbps and 100/10 Mbps thresholds.
Cross-reference with Census income and poverty data to identify economic correlations.
Use fcc_find_underserved to rank areas by unserved population.`,
      rural: `Focus on rural vs. urban broadband disparities using the urban_rural_filter parameter.
Compare rural unserved percentages against national and state averages.
Use fcc_get_coverage_summary with urban_rural_filter="R" for each geography of interest.`,
      tribal: `Focus on tribal land connectivity using tribal_filter="T" (supported across fcc_get_coverage_summary, fcc_find_underserved, and fcc_compare_areas) or geography_type="tribal" (nationwide in fcc_find_underserved, or by GEOID in fcc_get_coverage_summary and fcc_compare_areas).
Compare tribal ("T") vs. non-tribal ("N") coverage rates at the same geography level.
Note that tribal areas often show the highest unserved rates in FCC data.`,
      all: `Conduct a comprehensive analysis covering:
1. Urban vs. rural disparities (urban_rural_filter across fcc_get_coverage_summary, fcc_find_underserved, and fcc_compare_areas)
2. Tribal land connectivity gaps (tribal_filter="T" across all three area tools, or geography_type="tribal")
3. Speed tier analysis (compare 25/3 Mbps vs. 100/10 Mbps thresholds)
4. Competitive access (percentage with 2+ providers)`,
    };

    const focusText = focusInstructions[args.focus] ?? focusInstructions.all;

    return [
      {
        role: 'user',
        content: {
          type: 'text',
          text: `Conduct a broadband equity analysis for: **${args.region}**

## Analysis Framework

### Step 1 — Establish baseline coverage
Use \`fcc_get_coverage_summary\` or \`fcc_find_underserved\` to get broadband coverage data for the region.
- Choose an Area Table using fcc_list_filing_periods. Carry its as_of_date through the ranking, comparisons, and summary calls.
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
Use \`fcc_search_providers\` and \`fcc_compare_areas\` to:
- For each county, resolve its GEOID with \`fcc_search_geographies\`, then pass it as \`county_fips\` to \`fcc_search_providers\`. Select \`market: "consumer"\` for residential service. Report presence in at least one filing and disclose any truncated live search.
- Use provider national footprints to describe technologies reported by each company
- Compare counties or areas within the region by coverage metrics
- Highlight areas with single-provider or no-provider coverage (monopoly/gap zones)

### Step 5 — Historical screening context
For rural and underserved areas:
- Rank historical population gaps for further research
- Verify current location-level service and applicable program rules separately before drawing eligibility conclusions
- Report the filing date for each result. In comparisons spanning December 2020, the population baseline can change. A difference in unserved counts alone cannot establish how many residents gained service.

### Data limitations to acknowledge
- Block offerings (fcc_search_availability) and provider search (fcc_search_providers) describe the network as of June 2021, while fcc_get_provider accepts as_of_date across the ten Form 477 filings (December 2016–June 2021). Keep those dates visible when comparing across filings.
- Census block-level reporting means some addresses within a "covered" block may lack service
- BDC data (2022+) is available via bulk download only — not queryable row-by-row via this server

Begin the analysis now.`,
        },
      },
    ];
  },
});
