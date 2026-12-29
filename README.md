<div align="center">
  <h1>@cyanheads/fcc-broadband-mcp-server</h1>
  <p><b>Access FCC broadband availability, coverage analysis, and digital divide data for US geographies and census blocks via MCP. STDIO or Streamable HTTP.</b>
  <div>11 Tools • 2 Resources • 1 Prompt • 1 Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.6.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/fcc-broadband-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/fcc-broadband-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/fcc-broadband-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0%2B-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/fcc-broadband-mcp-server/releases/latest/download/fcc-broadband-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22fcc-broadband-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Ffcc-broadband-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://fcc-broadband.caseyjhand.com/mcp](https://fcc-broadband.caseyjhand.com/mcp)

</div>

---

## Overview

Look up broadband providers near a US address, compare historical coverage and rank gaps. Form 477 covers ten filings from December 2016 through June 2021. Its area statistics count people. The optional [fixed BDC index](#local-fixed-bdc-index) counts locations with reported offers in the newest locally indexed Broadband Data Collection release. Neither source confirms service at a specific address.

Nine tools work out of the box. A completed BDC index enables `fcc_get_current_availability`. Separately, FCC credentials enable `fcc_list_downloads` and BDC dates in `fcc_list_filing_periods`.

### Tools

| Tool | Description |
|:---|:---|
| `fcc_geocode_block` | Resolve a street address or coordinates to 2010 and, when available, 2020 census blocks |
| `fcc_get_current_availability` | Read fixed BDC location counts and provider offerings for a 2020 state, county, tract or block with the local index |
| `fcc_search_availability` | List offerings and advertised consumer speeds across up to 100 blocks in one Form 477 filing |
| `fcc_search_geographies` | Find state, county, congressional district, place, CBSA, and tribal GEOIDs by name for a Form 477 filing year |
| `fcc_get_coverage_summary` | Population by provider count for one geography, split by urban/rural and tribal/non-tribal, with optional ten-filing history |
| `fcc_compare_areas` | Rank coverage across several geographies of the same type, worst first, with optional urban/rural and tribal filters |
| `fcc_find_underserved` | Rank the most underserved areas in a state or nationwide by unserved population or share |
| `fcc_search_providers` | Search June 2021 holding companies by name, state, county, market, and technology; returns `hoconum` identifiers |
| `fcc_get_provider` | National coverage profile for one holding company across Form 477 filings: technologies, all-technology and per-technology population per speed tier |
| `fcc_list_filing_periods` | Find supported Form 477 filings and, with credentials, BDC bulk-file dates |
| `fcc_list_downloads` | List BDC bulk data files for one as-of date |

### Resources

| Resource | Description |
|:---|:---|
| `fcc-broadband://geography/{type}/{id}/summary` | June 2021 coverage at 25/3 Mbps including satellite |
| `fcc-broadband://providers/list/{offset}` | One page of the Form 477 holding-company directory, 25 entries per page |

For terrestrial coverage, use `fcc_get_coverage_summary`. For companies present only in deployment filings, use `fcc_search_providers`.

### Prompts

| Prompt | Description |
|:---|:---|
| `broadband_equity_analysis` | Structure a digital divide analysis that chains FCC coverage with Census and BLS data |

### Skill

[`fcc-broadband-guide`](./skills/fcc-broadband-guide/SKILL.md) covers block boundaries, provider identifiers and how to compare coverage across filings. It ships with plugin installs, npm, Docker, and the desktop bundle, and is available over MCP at `skill://fcc-broadband-guide/SKILL.md`.

## Capability reference

### `fcc_geocode_block` <sub>tool</sub>

- Supply either `latitude` and `longitude` in decimal degrees or a US street `address` (up to 100 UTF-16 code units after trimming). Addresses go to the [Census Geocoder](https://geocoding.geo.census.gov/) for a street-range estimate. Check the returned `matchedAddress`, `latitude` and `longitude`. Coordinates go directly to the FCC Geo API
- Pass `blockFips` or all `boundaryBlocks` (2010) to `fcc_search_availability`. County and state fields describe the primary 2010 block. For BDC, use `blockFips2020` or query each member of `boundaryBlocks2020` separately. A missing 2020 lookup leaves the 2010 result intact
- For `ambiguous_address`, resubmit one candidate's coordinates alone. For `address_not_found`, include city and state or ZIP and avoid PO boxes. Check coordinates for `block_not_found`. Retry `geo_timeout`, `geo_backend_unavailable` and transient `census_geocoder_unavailable` errors later

---

### `fcc_get_current_availability` <sub>tool</sub>

- Use a 2020 Census `geography_type` and `geography_id` with leading zeros. State, county, tract and block IDs take 2, 5, 11 and 15 digits respectively. For example, `{"geography_type":"county","geography_id":"54103"}` returns Wetzel County, WV. Check `filingDate` and `releaseDate` for freshness
- `locations.total` counts each location with any filed offer once. Its best single low-latency offer on technology 10, 40, 50, 71 or 72 determines its tier, including business-only offers. `served` requires 100/20 Mbps, `underserved` at least 25/3 below that tier. The rest are `unserved`
- `technology` filters only `providers`. Omit it for all technologies or pass one or more string codes from 0 (Other), 10, 40, 50, 60, 61, 70, 71 and 72. Follow `nextOffset` with unchanged filters (default 25 rows, cap 200). An empty page retains location counts. `geography_not_found` means there are no indexed records for the GEOID
- Each provider ID (`hoconum`), brand and technology row counts distinct locations. Rows can overlap. Speed maxima and the low-latency, residential and business flags can come from different offers. Try the ID in `fcc_get_provider` for historical context, though a Form 477 profile may be absent

---

### `fcc_search_availability` <sub>tool</sub>

- `as_of_date` selects one of ten Form 477 filings (default June 2021). For example, `{"block_fips":"541030307002015","as_of_date":"2018-12-31"}`. Use the same date and filters with `remainingBlocks`. Compare companies by `hoconum` as names can change
- `block_fips` accepts one 15-digit 2010-vintage census block FIPS code or a non-empty array of them (such as `boundaryBlocks` from `fcc_geocode_block`). Duplicates are collapsed preserving request order; up to 100 distinct blocks are read per call, with overflow returned in `remainingBlocks`. `tech_filter` (Form 477 technology codes), `min_speed_down` (Mbps), and `consumer` (`true` consumer, `false` business) narrow the rows
- Returns `blocks[]` (`{ blockFips, totalProviders, hasFiling }` in request order), optional top-level `blockFips` (present only when one distinct block was requested), and `providers[]` in deterministic order across live (`$order=:id`, `$limit=50000`) and mirror paths. Each offering carries `blockFips`, a Form 477 filing number (`providerId`), optional FCC Registration Number (`frn`) and doing-business-as name (`dbaName`), `hoconum`, `techCode` / `techLabel`, `maxDownloadMbps`, `maxUploadMbps`, `consumer`, and `business`. Filing numbers and FRNs are strings that preserve leading zeros
- `totalProviders` counts distinct holding-company numbers across all read blocks after filtering. Filed names and individual offerings are preserved. An unfiltered call with no filings fails as `block_not_found` unless `remainingBlocks` is present. Filtered queries with zero matches — and multi-block calls with unfiled blocks — return a `notice` distinguishing unfiled blocks from filtered-out offerings
- `speedBasis: "consumer"` identifies advertised consumer bandwidth, including on filings that also serve businesses. Business-only offerings return `"not_reported"`. The two numeric FCC columns and `min_speed_down` refer to consumer bandwidth

---

### `fcc_search_geographies` <sub>tool</sub>

- Required nonblank `name` matches a literal substring, folding case, accents, curly quotes, dash variants, and repeated whitespace while keeping `%` and `_` literal; abbreviations are not expanded (`Saint Louis` does not match `St. Louis`). Optional `geography_type` is `state`, `county`, `cd`, `place`, `cbsa`, or `tribal`. Optional `as_of_date` selects any of the ten Form 477 filings (`2016-12-31`–`2021-06-30`, default `2021-06-30`), filtering `v5vt-e7vw` by the 4-digit filing year (`dataVintage`) with no cross-year fallback. The default page is 20 matches and the cap is 12,500
- Returns distinct `{ geography_type, geography_id, name }` matches in stable name/type/GEOID order, plus `count`, `offset`, `dataVintage`, and `nextOffset` only when more matches remain. Empty and past-end pages carry guidance; no total count is computed
- Uses the live FCC lookup (`v5vt-e7vw`) even when the mirror is enabled. Include a location qualifier in `name` to narrow matches; CBSA codes do not establish state membership. Pass the selected type and GEOID (with the same `as_of_date`) to `fcc_get_coverage_summary` or `fcc_compare_areas`

---

### `fcc_get_coverage_summary` <sub>tool</sub>

- `geography_type` is one of `nation`, `state`, `county`, `cd`, `place`, `cbsa`, `tribal`; `geography_id` is required for every type but `nation`; `urban_rural_filter` (`all` / `R` / `U`) and `tribal_filter` (`all` / `T` / `N`) narrow the population using 2010 Census (SF-1) splits
- Omit `as_of_date` for June 2021, or select a supported Area Table date, for example `{"geography_type":"county","geography_id":"28115","as_of_date":"2016-12-31"}`. The result reports the filing in `dataVintage`
- Set `include_history: true` to also return oldest-first `history` across all ten Form 477 filings (`2016-12-31`–`2021-06-30`), with optional `historyMissingDates` (filings without Area Table rows for that ID) and `historyUnavailableDates` (filings whose read timed out or failed under the 30-second history deadline), a December 2020 series-discontinuity `vintageNotice` and table divider, and a boundary-change notice for `cd`, `place`, `cbsa`, and `tribal`
- Returns `population` by provider count (`noCoverage`, `oneProvider`, `twoProviders`, `threeOrMore`, `total`), `coveragePct`, `unservedPct`, `competitivePct`, and a per-segment `breakdown`. An empty demographic selection returns zero totals and a notice after confirming geography rows exist; a missing geography fails as `geography_not_found`, naming the filing date, noting that IDs can differ across filings, and pointing to `fcc_search_geographies` with `as_of_date` (some Area Table entries are absent from the lookup)
- Required reads share a 48-second deadline (`coverage_timeout`); invalid geography inputs fail as `invalid_geography_combo` or `invalid_geography_id_shape`
- National coverage is named `United States` locally and retains `geography.id: "0"`; it needs no geography-name lookup

---

### `fcc_compare_areas` <sub>tool</sub>

- `geography_ids` of one `geography_type` (every type but `nation`), or `compare_all_states: true` for the 50 states plus DC; the first 300 distinct IDs are compared, with duplicates and excluded IDs disclosed. `urban_rural_filter` (`all` / `R` / `U`) and `tribal_filter` (`all` / `T` / `N`) narrow the population using 2010 Census (SF-1) splits; `sort_by` is `unserved_pct` (default), `unserved_pop`, `coverage_pct`, or `competitive_pct`
- `as_of_date` selects one supported Area Table filing for the entire comparison. June 2021 is the default
- Every sort ranks worst first, so `rank` 1 is the area most in need; rows carry `id`, `name` when resolved, the provider-count populations, and all three percentages. Fails as `missing_geography_ids`, `invalid_all_states_combo`, `invalid_geography_id_shape`, or `no_data_found` (naming the filing date and pointing to `fcc_search_geographies` with `as_of_date`)
- `unmatchedIds` identifies queried IDs without Area Table rows in the selected filing, separately from `emptySegmentIds` (matched geographies omitted from ranking because the selected segment has zero population — when every matched ID is empty, the tool succeeds with `areas: []`) and `excludedIds` (IDs beyond the 300-ID cap). Reads run in batches of at most 50; ranking happens once across all populated statistics
- Percentages are ranked before display rounding. Exact ties use ascending GEOID

---

### `fcc_find_underserved` <sub>tool</sub>

- `state` (2-letter USPS state or territory code, case-insensitive) scopes the search, otherwise it runs nationwide; `geography_type` is `county` (default), `cd`, `place`, `cbsa`, or `tribal` (nationwide only — pairing `tribal` with `state` fails as `invalid_geography_combo`); `urban_rural_filter` defaults to `R`, `tribal_filter` defaults to `all` (2010 Census SF-1 splits), `sort_by` is `unserved_pop` (default) or `unserved_pct`, and `min_unserved_pop` defaults to 1. The default page is 20 areas and the cap is 1,000. Start `offset` at 0 and follow `nextOffset`
- `as_of_date` selects the filing to rank (default June 2021). Keep it fixed when following `nextOffset`. The filing and any comparability notice are included even when the page is empty
- For `geography_type: "cbsa"`, state membership comes from the filing-year metro title. A multistate metro's figures cover the whole metro
- Areas with zero population in the selected segment are omitted across all filters. Populated matches are ranked globally before paging — by `noCoverage` descending (GEOID tie-breaker) for `unserved_pop`, or by unserved share descending (`noCoverage` descending, then GEOID) for `unserved_pct`; rows carry `rank`, `id`, `name`, `noCoverage`, `oneProvider`, `twoProviders`, `threeOrMore`, `total`, `unservedPct`, `coveragePct`, and `competitivePct`. `totalFound` counts matches before paging. Nationwide Area Table scans read up to 50,000 rows in one `$order=:id` request. An unrecognized `state` fails as `unknown_state`; notices distinguish no matching areas from an exhausted page

---

### `fcc_search_providers` <sub>tool</sub>

- `name_search` (literal substring folding case, accents, curly quotes, dash variants, and repeated whitespace while keeping `%` and `_` literal; abbreviations are not expanded, so `Saint Louis` misses `St. Louis`), `state` (case-insensitive 2-letter USPS code), `county_fips`, `market` (`consumer` or `business`), and `tech_filter` are optional and must hold on the same filing. The default page is 50 providers and the cap is 200. Start `offset` at 0 and follow `nextOffset`. Unknown USPS state or territory codes fail as `unknown_state` before querying
- June 2021 only. Results include the matching filed name, `hoconum` and national `statesServed` and `techCodes`. One matching filing establishes county presence
- The full mirror or bundled index supplies complete results in `hoconum` order. `totalFound` counts this page and `totalCount` covers all matches. An empty page carries a notice

---

### `fcc_get_provider` <sub>tool</sub>

- `hoconum` (digits only) from `fcc_search_providers` or the providers directory resource; optional `as_of_date` selects any of the ten Form 477 filings (`2016-12-31`–`2021-06-30`, default `2021-06-30`), querying that filing's paired Provider and Deployment Tables. June 2021 uses the local mirror when enabled and covered; earlier filings query FCC Open Data live and carry a provider-scoped `vintageNotice` before December 2020
- `speedTierPopulation` gives national all-technology download-tier counts (`d_1` labeled `"0.2 Mbps or any"` through `d_8` `"1000 Mbps"`) and `uploadSpeedTierPopulation` gives upload-tier counts (`u_1` `"0.2 Mbps or any"` through `u_9` `"1000 Mbps"`). `technologyPopulation` adds per-technology download and upload tiers aligned 1:1 with `techCodes`, excluding FCC rollup rows (`all`, `adsl`, `cable`, `other`); per-technology rows overlap geographically and must not be summed across technologies. Each direction counts people separately, so the two counts cannot establish how many people meet a paired speed threshold. Profiles without reported population tiers carry block lookup guidance for `fcc_search_availability` at the same date. The response also includes `techCodes` and `techLabels`. Failures include `provider_not_found` and `live_provider_timeout` after the 30-second live query budget

---

### `fcc_list_filing_periods` <sub>tool</sub>

- Lists the Form 477 snapshots served here through June 2021. The FCC also collected later Form 477 filings. With credentials, `include_bdc: true` adds BDC dates and their published `dataType`
- `periods` newest first, each with `asOfDate` and `source` (`form477` or `bdc`), plus `form477Count`, `bdcCount`, and `hasBdcCredentials`. Form 477 entries with `areaCoverageAvailable: true` are the ten dates (`2016-12-31`–`2021-06-30`) supported across the three area tools, `fcc_search_geographies`, `fcc_search_availability` and `fcc_get_provider`. BDC entries omit that flag. Missing credentials leave `bdcCount` at 0

---

### `fcc_list_downloads` <sub>tool</sub>

- Choose an `as_of_date` and `data_type` pair from `fcc_list_filing_periods`. Availability supports the Summary, State, and Provider categories, technology, case-insensitive 2-letter `state`, and `provider_name` filters (folding case, accents, curly quotes, dash variants, and repeated whitespace without expanding abbreviations). Challenge supports its own categories and a `state` filter. The default page is 50 files and the cap is 2,200. Start `offset` at 0 and follow `nextOffset`
- Incompatible filters fail as `invalid_download_filters`. An unsupported date for the requested data type fails as `invalid_as_of_date`
- Each file has a string `fileId` and an authenticated `downloadUrl`. When provided, `recordCount` is numeric and `stateFips` preserves leading zeros. Challenge rows can lack a filename. `totalFiles` counts every match and `nextOffset` is omitted on the last page
- Available to MCP clients only when both BDC credentials are configured at startup. Otherwise the HTTP landing page retains its disabled card and setup guidance

---

### `fcc-broadband://geography/{type}/{id}/summary` <sub>resource</sub>

- `type` takes the seven `fcc_get_coverage_summary` geography types. Tribal IDs use four digits followed by `R` or `T`. Use `0` for the nation. A national URI with another ID returns the national result and identifies the ignored ID
- Fixed at June 2021, 25/3 Mbps, and satellite-inclusive `acfosw`. Returns `techFilter: "acfosw"`, `speedDownMbps: 25`, `population`, the three percentages, and `segments` as `application/json`. Missing rows name the `2021-06-30` (June 2021) filing, note IDs can differ across filings, and point to `fcc_search_geographies` with `as_of_date="2021-06-30"` or `fcc_get_coverage_summary` for earlier filings

---

### `fcc-broadband://providers/list/{offset}` <sub>resource</sub>

- `offset` pages the directory 25 entries at a time in `hoconum` order; start at `0` and follow `nextOffset`
- Entries carry `hoconum` and, when resolved, `holdingCompanyName`. The directory total counts companies with a national all-technology population row. To find companies that appear only in deployment filings, use `fcc_search_providers`

---

### `broadband_equity_analysis` <sub>prompt</sub>

- Arguments: `region` (free text) and `focus` (`underserved`, `rural`, `tribal`, or `all`), both required
- Returns one user message laying out a five-step analysis: baseline coverage, focus area, demographic cross-reference, provider landscape, and a separate check of newer BDC evidence

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

FCC-specific:

- Form 477 and geocoding require no credentials. The two resources and `fcc_search_providers` cover June 2021. The provider index ships with the server.
- The area tools accept every nonempty alphabetical combination of `a` DSL, `c` cable, `f` fiber, `o` other, `s` satellite, and `w` fixed wireless. The default `acfow` excludes satellite; explicit `acfosw` includes it. Deployment tools use numeric technology codes instead
- Area speed keys select download/upload pairs in Mbps: `0.2` → 0.2/0.2, `4` → 4/1, `10` → 10/1, `25` → 25/3 (default), `100` → 100/10, `250` → 250/25, and `1000` → 1000/100. Historical population aggregates cannot establish current BEAD eligibility or address service; the 100/10 tier does not establish 100/20 availability
- The three area tools query pre-aggregated Area Tables, and `fcc_get_provider` queries the paired Provider and Deployment Tables, across the ten June and December filing dates from `2016-12-31` through `2021-06-30` (with `fcc_search_geographies` resolving lookup names in the requested filing year). Unsupported dates fail as `invalid_arguments`. Results before `2020-12-31` (and multi-filing coverage histories) carry a `vintageNotice` about comparing across that boundary
- The optional local Form 477 mirror (`FCC_MIRROR_ENABLED=true`) serves covered June 2021 records from SQLite. Earlier block offerings, Area Tables and historical provider profiles use FCC Open Data directly

Agent-friendly output:

- `fcc_search_availability` echoes the selected filing in `appliedFilters.asOfDate`. `fcc_find_underserved` flags a capped upstream scan with `scanTruncated` and `scanRowCap`
- Required reads share a 48-second deadline for block and geography search, area tools, both resources and credentialed BDC requests. Retry `fcc_open_data_timeout`, `coverage_timeout` or `fcc_bdc_timeout` later. Optional area names can be missing even when coverage statistics succeed

## Getting started

### Public Hosted Instance

A public instance is available at `https://fcc-broadband.caseyjhand.com/mcp` — no installation required. Point any MCP client at it via Streamable HTTP:

```json
{
  "mcpServers": {
    "fcc-broadband-mcp-server": {
      "type": "streamable-http",
      "url": "https://fcc-broadband.caseyjhand.com/mcp"
    }
  }
}
```

### Self-Hosted / Local

Add the following to your MCP client configuration file.

```json
{
  "mcpServers": {
    "fcc-broadband-mcp-server": {
      "type": "stdio",
      "command": "bunx",
      "args": ["@cyanheads/fcc-broadband-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info"
      }
    }
  }
}
```

Or with npx (no Bun required):

```json
{
  "mcpServers": {
    "fcc-broadband-mcp-server": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@cyanheads/fcc-broadband-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info"
      }
    }
  }
}
```

For Streamable HTTP, set the transport and start the server:

```sh
MCP_TRANSPORT_TYPE=http MCP_HTTP_PORT=3010 bun run start:http
# Server listens at http://localhost:3010/mcp
```

### Prerequisites

- [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).
- Optional: FCC BDC credentials for `fcc_list_downloads` and BDC filing periods. Generate a token at [broadbandmap.fcc.gov](https://broadbandmap.fcc.gov) under "Manage API Access".
- Optional: a Socrata app token (`FCC_OPENDATA_APP_TOKEN`) for higher Form 477 rate limits.

### Installation

1. **Clone the repository:**

```sh
git clone https://github.com/cyanheads/fcc-broadband-mcp-server.git
```

2. **Navigate into the directory:**

```sh
cd fcc-broadband-mcp-server
```

3. **Install dependencies:**

```sh
bun install
```

4. **Configure environment:**

```sh
cp .env.example .env
# edit .env and set FCC_BDC_USERNAME, FCC_BDC_HASH_VALUE, and FCC_OPENDATA_APP_TOKEN as needed
```

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `FCC_BDC_USERNAME` | FCC account email for the BDC API. Needed by `fcc_list_downloads` and for BDC dates in `fcc_list_filing_periods`. | none |
| `FCC_BDC_HASH_VALUE` | API token hash from broadbandmap.fcc.gov "Manage API Access". Pairs with `FCC_BDC_USERNAME`. | none |
| `FCC_OPENDATA_APP_TOKEN` | Socrata app token; raises FCC Open Data rate limits. | none |
| `FCC_CLAMP_LIMITS` | Serve oversized page requests at the tool's cap and report the adjustment. Set `false` to advertise and enforce a strict maximum in the input schema. | `true` |
| `FCC_MIRROR_ENABLED` | Serve covered June 2021 Form 477 data from the local SQLite mirror. | `false` |
| `FCC_MIRROR_PATH` | Directory holding the Form 477 mirror and independent BDC SQLite index. | `data/fcc-mirror` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_JWT_EXPECTED_AUDIENCE` | Required `aud` claim in JWT mode. JWT mode warns at startup if unset. | Unset |
| `MCP_JWT_EXPECTED_ISSUER` | Required `iss` claim in JWT mode. | Unset |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). Relative paths resolve from the server's package root. | `<server-package-root>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1`. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

BDC credentials can come from the process environment or `.env`; process values take precedence. Empty, whitespace-only, and unsubstituted placeholder values count as absent. Restart after configuring both credentials to enable `fcc_list_downloads`; Form 477 filing periods remain available without them.

## Running the server

### Local development

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

### Docker

```sh
docker build -t fcc-broadband-mcp-server .
docker run --rm -p 3010:3010 fcc-broadband-mcp-server
```

The Dockerfile defaults to HTTP transport and stateless session mode, logging to `/var/log/fcc-broadband-mcp-server`. OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them. The image also ships the mirror scripts and a writable `data/` directory.

### Local fixed BDC index

Build outside the server process with Bun and the DuckDB CLI (tested with 1.3.2) on `PATH`. Install DuckDB's SQLite extension first. Run the build from a checkout with dependencies installed or from the installed npm package root.

```sh
duckdb -c 'INSTALL sqlite'
export FCC_MIRROR_PATH="$PWD/data/fcc-mirror"
bun run bdc:index
```

The script chooses the newest FCC fixed BDC snapshot in [Virginia Tech's National Broadband Map Archive](https://broadband.cs.vt.edu/), verifies the Parquet file's size and SHA-256 against the [manifest](https://broadband.cs.vt.edu/metadata/manifests/manifest.json), and builds `bdc-YYYYMMDD_YYYYMMDD.sqlite` (filing date, revision date). Allow space for the cached download (8.46 GB for the June 2026 filing revised December 22), temporary files and the index.

Set the same absolute `FCC_MIRROR_PATH` for the server and restart. Repeat the build and restart for newer releases. The server reads the newest complete local snapshot without FCC credentials or `FCC_MIRROR_ENABLED`. Bun and Node.js read the index with built-in SQLite.

Docker ships without DuckDB. Build on the host and mount the directory containing the completed SQLite file so the container user can read it.

```sh
docker run --rm -p 127.0.0.1:3010:3010 \
  -v "$FCC_MIRROR_PATH:/usr/src/app/data/fcc-mirror" fcc-broadband-mcp-server
```

### Local Form 477 mirror

The local SQLite mirror indexes the June 2021 Form 477 snapshot. The mirror is off by default. A full ingest pulls about 9 GB of source data and takes hours, so you can bootstrap just the states you query.

```sh
bun run mirror:init -- --states 11,53   # specific states by 2-digit FIPS (11 = DC, 53 = WA)
bun run mirror:init -- --full           # the whole corpus
bun run mirror:verify                   # coverage, row counts, SQLite integrity
```

Then set `FCC_MIRROR_ENABLED=true`. In Docker, run the same scripts with `docker exec <container> bun run mirror:init -- --states 11,53`. Run them from a source checkout or the image: the scripts import through the `@/` path alias, which an npm install does not map.

- June 2021 block and state-scoped area queries use the mirror once the queried state is fully ingested. Provider summaries and area queries for `cbsa`, `tribal`, and `nation` require full coverage to serve locally. Provider search uses the bundled index whenever a full mirror cannot answer.
- Earlier block offerings, Area Tables, historical provider profiles, and geography names use FCC Open Data. Geography discovery and area-tool name resolution query the requested filing year (default 2021). Coverage statistics remain available when a name lookup fails.
- Existing mirror files gain `frn` and `dbaName` metadata as legacy offerings are read. Confirmed values and source blanks are saved locally. If FCC Open Data is temporarily unavailable, local offerings still return with a notice and the missing metadata can be retried on a later read.
- `mirror:verify` reports the provider dimension as derived, alongside its row count and integrity check. Use the state roster and full-corpus marker to check coverage.
- Provider names use a literal substring that folds case, accents, curly quotes, dash variants, and repeated whitespace while keeping `%` and `_` literal, including punctuation and interior fragments such as `mcast` in Comcast (abbreviations are not expanded). On an existing mirror, run `mirror:init` to rebuild filed aliases from local deployment rows and refresh the provider summary for upload tiers.
- The ingest is idempotent and resumes an interrupted run from its saved cursor. Set `FCC_OPENDATA_APP_TOKEN` first for a full ingest. Bun uses the built-in `bun:sqlite`; Node.js needs the optional `better-sqlite3` peer dependency.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point — registers tools, resources, and prompts and inits services. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`) and shared input and pagination helpers. |
| `src/mcp-server/resources` | Resource definitions (`*.resource.ts`). Geography summary and provider directory. |
| `src/mcp-server/prompts` | Prompt definitions (`*.prompt.ts`). Broadband equity analysis prompt. |
| `src/services/open-data` | FCC Open Data (Socrata) service for Form 477 deployment, area, and provider tables; `mirror/` holds the local SQLite mirror. |
| `src/services/bdc-api` | BDC Public Data API service — authenticated filing periods and download manifests. |
| `src/services/geo-api` | Census address estimates and FCC Geo API block lookups. |
| `src/services/current-availability.ts` | Local BDC snapshot discovery and queries. |
| `assets/` | Bundled June 2021 provider index. |
| `scripts/` | Build, checks, packaging, mirror management and index generation. |
| `skills/` | Published broadband-analysis guide, also served as an MCP skill resource. |
| `tests/` | Unit and integration tests mirroring `src/`. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- Register new tools and resources via the barrels in `src/mcp-server/*/definitions/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields
- Socrata returns every field as a string, so parse counts and speeds (`has_0`–`has_3more`, `maxaddown`, `maxadup`) explicitly

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](LICENSE) for details.
