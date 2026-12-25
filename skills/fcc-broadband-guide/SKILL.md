---
name: fcc-broadband-guide
description: Use fcc_* tools for multi-step broadband gap research, rural or tribal comparisons, and provider investigations. Resolve geographic and holding-company identifiers, align coverage populations, and check sampling and completeness before drawing conclusions.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.3"
---

## Scope

Use this guide to compare historical fixed broadband gaps, investigate reported providers near a location, or select newer BDC bulk files for separate analysis. The area statistics measure people in coverage brackets (using 2010 Census SF-1 urban/rural and tribal splits), not serviceable addresses or households. Form 477 reporting can overstate coverage within a block; current purchasing decisions and location eligibility require newer location evidence.

## Identifiers

Keep every identifier as a string and carry its geography type or source alongside it.

| Identifier | Provenance and next use |
| --- | --- |
| Geography type and GEOID | Take the pair from fcc_search_geographies (passing the target filing date when looking up earlier filings, as lookup rows are filtered strictly by filing year with no cross-year fallback) into fcc_get_coverage_summary or fcc_compare_areas. County and state IDs also come from fcc_geocode_block. Identical digit lengths do not make county and CBSA codes interchangeable. |
| Tribal area ID | Resolve the name with fcc_search_geographies. Preserve suffixes: a reservation and its off-reservation trust land can be distinct matches. Do not derive these IDs from a state prefix, and do not pair tribal geography rankings with a state filter. |
| Holding-company number, hoconum | Take it from fcc_search_providers or a block offering into fcc_get_provider for the national profile (which accepts Form 477 filings back to December 2016, while fcc_search_providers and fcc_search_availability serve June 2021 only). On the offering, providerId identifies the Form 477 filing. Use frn for a registration lookup, keeping any leading zeros, and dbaName for the reported trading name. |
| Filing date | Use fcc_list_filing_periods to find the ten Form 477 dates supported across the Area Table tools and fcc_get_provider (December 2016 through June 2021). To find newer bulk files, request BDC dates with `include_bdc: true` and pass a BDC date and data type together to fcc_list_downloads. |

## Gates

1. Resolve ambiguous geography names before comparing them. Name search folds case, accents, curly quotes, dash variants, and repeated whitespace while keeping `%` and `_` literal, but does not expand abbreviations (`Saint Louis` misses `St. Louis` — try the abbreviated form if a full name misses). Include a location qualifier, inspect every candidate's type and name, and follow discovery continuation before treating a list as complete. Pass the target filing date to fcc_search_geographies because IDs can differ across filings; if an Area Table call reports no rows for a filing, re-check the ID in that filing year. Names alone do not establish exhaustive state membership, especially for CBSAs and tribal areas.
2. Carry the filing date, geography type, technology view, speed tier, and population segment from a ranking into its drill-down, or enable history on fcc_get_coverage_summary for a single-geography ten-filing trend. For trends or comparisons crossing December 2020, compare population totals alongside unserved counts because of the series discontinuity; differences alone cannot tell you how many residents gained service. For congressional district, place, CBSA, and tribal histories, account for boundary changes across filings and check missing or unavailable filing dates.
3. Check the requested and returned technology views before reusing a baseline across tools or the geography summary resource. Establish whether satellite is included in each view. Technology combinations overlap, so do not sum separate area views or fcc_get_provider per-technology population rows into a total; use the top-level all-technology tiers for deduplicated national provider totals.
4. Inspect population totals and notices before interpreting a zero percentage. An empty requested segment has no population to assess; it does not establish that residents are fully served or unserved. Keep a missing geography distinct from an empty segment: fcc_compare_areas omits matched empty-segment areas into `emptySegmentIds` (and can return an empty `areas` list without failing), and fcc_find_underserved omits zero-population areas across every filter.
5. Check pagination, unmatched-ID guidance, block overflow, and truncation notices before claiming a complete ranking, block batch, or exhaustive provider roster. Follow `remainingBlocks` when querying more than 100 distinct blocks in fcc_search_availability, and inspect per-block `hasFiling` to separate unfiled blocks from filtered-out offerings. A sampled provider search remains incomplete even after its returned pages are exhausted; a company absent from that sample is not proven absent from the region.
6. Keep company-wide evidence separate from local evidence. Provider-search filters select matching companies, while their returned state and technology footprints and fcc_get_provider population figures are national. One sampled census block cannot establish every provider serving a county. For a county roster, use its five-digit GEOID as `county_fips` in fcc_search_providers and set `market` when needed; presence in one block qualifies a company for the county result. Historical fcc_get_provider profiles before June 2021 cannot be verified at the block level with fcc_search_availability, which serves June 2021 blocks only.

## Core chain

For a location investigation, obtain coordinates, resolve the block with fcc_geocode_block, and inspect offerings with fcc_search_availability. When fcc_geocode_block reports `boundaryBlocks` for a coordinate on a block boundary, pass the full `boundaryBlocks` array to fcc_search_availability in one call so neighboring-block providers are not missed. Use the returned county ID to obtain area context, and an offering's hoconum for the company's national profile. Report each finding at its actual scope: block offering, county population, or national holding company.

## Workflows

### Rank gaps across a region

For a gap shortlist, start with fcc_find_underserved and retain its applied filters when drilling into fcc_get_coverage_summary. Ranking by unserved population prioritizes headcount; ranking by unserved share prioritizes concentration (raise the minimum unserved population threshold when sorting by share so tiny areas do not dominate top ranks). Tribal areas can be ranked nationwide without a state filter, or filtered within other geographies via the tribal segment filter. For an explicit peer comparison, discover the named geographies in the target filing year, resolve the intended IDs, and pass the set to fcc_compare_areas with matching urban/rural and tribal filters. Review unmatched, empty-segment, duplicate, and excluded-ID notices before calling a comparison complete. Every comparison metric ranks the worst coverage first.

For urban/rural or tribal/non-tribal analysis, compare segments within the same geography and baseline. Retain each segment's population beside its percentage. Cross-reference demographic data only after aligning geography and vintage; a county correlation cannot identify individual eligible addresses.

### Investigate a provider

Find the holding company by name with fcc_search_providers, then inspect its profile with fcc_get_provider (passing a Form 477 filing date when tracking earlier snapshots, and noting the December 2020 discontinuity caveat before that date). If a name-plus-technology search is empty, search the name alone before concluding the company lacks that technology: acquired brands can file under different names within one holding company. Read the company's complete returned technology footprint, and use block availability for June 2021 local offerings. Deployment technology lists can exceed profile technology lists because profiles count technologies with reported covered population. Read download and upload tiers separately (the lowest tier is `"0.2 Mbps or any"`), and never sum per-technology population rows across technologies. A count at 100 Mbps down and another at 10 Mbps up do not identify the population meeting both.

### Move to newer evidence

Call fcc_list_filing_periods with `include_bdc: true` and check `hasBdcCredentials`. If credentials are unavailable, stop the BDC chain. Select a BDC row for the desired availability or challenge release and pass its date and data type together to fcc_list_downloads. Follow manifest continuation. Use the FCC's required authentication headers when retrieving a file from its download URL.
