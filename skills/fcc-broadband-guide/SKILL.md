---
name: fcc-broadband-guide
description: Use fcc_* tools for broadband gap research, rural or tribal comparisons and provider investigations. Choose the right census blocks for an address, match Form 477 filings and interpret BDC location counts separately.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.4"
---

## Scope

Use Form 477 for historical fixed broadband offerings and population comparisons. When fcc_get_current_availability is listed, use the newest locally indexed FCC Broadband Data Collection (BDC) filing for location counts and providers. Both work without credentials. Neither can establish service at an address or eligibility for funding.

## Identifiers

Keep every identifier as a string and carry its geography type or source alongside it.

| Identifier | Provenance and next use |
| --- | --- |
| Geography type and GEOID | Take the pair from fcc_search_geographies (passing the target filing date when looking up earlier filings, as lookup rows are filtered strictly by filing year with no cross-year fallback) into fcc_get_coverage_summary or fcc_compare_areas. County and state IDs also come from fcc_geocode_block. Identical digit lengths do not make county and CBSA codes interchangeable. |
| Tribal area ID | Resolve the name with fcc_search_geographies. Preserve suffixes: a reservation and its off-reservation trust land can be distinct matches. Do not derive these IDs from a state prefix, and do not pair tribal geography rankings with a state filter. |
| Form 477 holding company | Pass hoconum from fcc_search_providers or a block offering to fcc_get_provider. On an offering, providerId identifies a filing, frn a registration and dbaName a trading name. Preserve leading zeros. |
| Form 477 filing | Choose one of the ten dates with areaCoverageAvailable in fcc_list_filing_periods (December 2016 through June 2021). Carry as_of_date into block, geography, area and profile calls. Provider search and the two resources cover June 2021 only. |
| BDC geography | Use a 2020 Census GEOID for a state, county, tract or block. For a point, use the 2020 block from fcc_geocode_block. Never substitute the 2010 block or assume a Form 477 geography still has the same boundaries. |
| BDC provider | The hoconum field carries a BDC provider ID. Try it in fcc_get_provider for historical context. A missing profile says nothing about the current offer. |

## Gates

1. Resolve ambiguous geography names before comparing them. Name search folds case, accents, curly quotes, dash variants, and repeated whitespace while keeping `%` and `_` literal, but does not expand abbreviations (`Saint Louis` misses `St. Louis` — try the abbreviated form if a full name misses). Include a location qualifier, inspect every candidate's type and name, and follow discovery continuation before treating a list as complete. Pass the target filing date to fcc_search_geographies because IDs can differ across filings; if an Area Table call reports no rows for a filing, re-check the ID in that filing year. Names alone do not establish exhaustive state membership, especially for CBSAs and tribal areas.
2. Carry the filing date, geography type, technology view, speed tier, and population segment from a ranking into its drill-down, or enable history on fcc_get_coverage_summary for a single-geography ten-filing trend. For trends or comparisons crossing December 2020, compare population totals alongside unserved counts because of the series discontinuity; differences alone cannot tell you how many residents gained service. For congressional district, place, CBSA, and tribal histories, account for boundary changes across filings and check missing or unavailable filing dates.
3. Check the technology view and tier. The geography resource returns satellite-inclusive `techFilter: "acfosw"` and `speedDownMbps: 25` (25/3 Mbps). Area tools default to terrestrial `acfow`. Their 100 tier means 100/10 Mbps. Technology combinations overlap, so never sum separate area views.
4. Inspect population totals and notices before interpreting a zero percentage. An empty requested segment has no population to assess; it does not establish that residents are fully served or unserved. Keep a missing geography distinct from an empty segment: fcc_compare_areas omits matched empty-segment areas into `emptySegmentIds` (and can return an empty `areas` list without failing), and fcc_find_underserved omits zero-population areas across every filter.
5. Follow nextOffset and check unmatched IDs, block overflow and any scan notices. For fcc_search_availability, pass remainingBlocks back with the same date and filters, even if the first 100 blocks had no filings. Check hasFiling before interpreting an empty block. For a retryable fcc_open_data_timeout or fcc_bdc_timeout, retry later and leave the result unknown.
6. For a June 2021 county roster, pass its five-digit GEOID as county_fips to fcc_search_providers and select the market when needed. One matching filing anywhere in the county qualifies a company. Check totalCount across pages. State and technology footprints and fcc_get_provider populations are national.

## Core chain

Give fcc_geocode_block either a street address (sent to the Census Geocoder) or coordinates. Check matchedAddress before using the estimated point. For ambiguous_address, identify the intended candidate and resubmit just its coordinates. For address_not_found, include city and state or ZIP and avoid PO boxes.

- For Form 477, pass blockFips or all boundaryBlocks to fcc_search_availability in one batch. County and state describe the primary 2010 block only. Compare offerings by hoconum across filings because names can change. Business-only rows lack advertised consumer speeds.
- For BDC, use blockFips2020 or query each member of boundaryBlocks2020 separately in fcc_get_current_availability. If the FCC returned only 2010 blocks, retry later for 2020. If the tool is absent, disclose the lack of indexed data even when bulk manifests are available.

## Workflows

### Rank gaps across a region

For a gap shortlist, start with fcc_find_underserved and retain its applied filters when drilling into fcc_get_coverage_summary. Ranking by unserved population prioritizes headcount; ranking by unserved share prioritizes concentration (raise the minimum unserved population threshold when sorting by share so tiny areas do not dominate top ranks). Tribal areas can be ranked nationwide without a state filter, or filtered within other geographies via the tribal segment filter. For an explicit peer comparison, discover the named geographies in the target filing year, resolve the intended IDs, and pass the set to fcc_compare_areas with matching urban/rural and tribal filters. Review unmatched, empty-segment, duplicate, and excluded-ID notices before calling a comparison complete. Every comparison metric ranks the worst coverage first.

For urban/rural or tribal/non-tribal analysis, compare segments within the same geography and baseline. Retain each segment's population beside its percentage. Cross-reference demographic data only after aligning geography and vintage; a county correlation cannot identify individual eligible addresses.

### Investigate a provider

Find the holding company by name with fcc_search_providers, then inspect its profile with fcc_get_provider (passing a Form 477 filing date when tracking earlier snapshots, and noting the December 2020 discontinuity caveat before that date). If a name-plus-technology search is empty, search the name alone before concluding the company lacks that technology: acquired brands can file under different names within one holding company. Read the company's complete returned technology footprint, and use block availability with the same as_of_date for local offerings. Deployment technology lists can exceed profile technology lists because profiles count technologies with reported covered population. Read download and upload tiers separately (the lowest tier is `"0.2 Mbps or any"`), and never sum per-technology population rows across technologies. A count at 100 Mbps down and another at 10 Mbps up do not identify the population meeting both.

### Interpret BDC locations

Report filingDate and releaseDate with the FCC data from the Virginia Tech National Broadband Map Archive. Count locations with offers separately from Form 477 population. Never splice them into one trend. Each location counts once. Its best single low-latency offer on technology 10, 40, 50, 71 or 72 determines the tier, including business-only offers. Served requires 100/20 Mbps, underserved at least 25/3 below that tier. The rest are unserved.

A technology filter changes only the provider page. Code 0 means Other. Omit the filter for all technologies. For an empty page, check offset and filters. For geography_not_found, check the 2020 ID and try a parent geography. Neither means zero service. Provider rows overlap, and their speed maxima and market flags can come from different offers.

### Find bulk files

Call fcc_list_filing_periods with `include_bdc: true` and check `hasBdcCredentials`. If credentials are unavailable, stop only the bulk-file lookup. Select a BDC row for the desired availability or challenge release and pass its date and data type together to fcc_list_downloads. Follow manifest continuation. Use the FCC's required authentication headers when retrieving a file from its download URL.
