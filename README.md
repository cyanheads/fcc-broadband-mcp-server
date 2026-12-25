<div align="center">
  <h1>@cyanheads/fcc-broadband-mcp-server</h1>
  <p><b>Access FCC broadband availability, coverage analysis, and digital divide data for US geographies and census blocks via MCP. STDIO or Streamable HTTP.</b>
  <div>10 Tools • 2 Resources • 1 Prompt • 1 Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.5.1-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/fcc-broadband-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.5.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/fcc-broadband-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/fcc-broadband-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4-blueviolet.svg?style=flat-square)](https://bun.sh/)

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

FCC broadband data from Form 477 and the Broadband Data Collection (June 2022 onward). Geocode coordinates to census blocks, look up June 2021 ISP offerings and advertised speeds across one or up to 100 blocks, and summarize, compare, rank geographies, or inspect national provider profiles across Form 477 filings from December 2016 through June 2021.

### Tools

| Tool | Description |
|:---|:---|
| `fcc_geocode_block` | Convert a lat/lon coordinate to a 2010-vintage census block FIPS code (plus intersecting boundary blocks when on a boundary), with county and state identifiers |
| `fcc_search_availability` | List the providers and advertised speeds for one census block or up to 100 blocks, filtered by technology and speed |
| `fcc_search_geographies` | Find state, county, congressional district, place, CBSA, and tribal GEOIDs by name for a Form 477 filing year |
| `fcc_get_coverage_summary` | Population by provider count for one geography, split by urban/rural and tribal/non-tribal, with optional ten-filing history |
| `fcc_compare_areas` | Rank coverage across several geographies of the same type, worst first, with optional urban/rural and tribal filters |
| `fcc_find_underserved` | Rank the most underserved areas in a state or nationwide by unserved population or share |
| `fcc_search_providers` | Search holding companies by name, state, county, market, and technology; returns `hoconum` identifiers |
| `fcc_get_provider` | National coverage profile for one holding company across Form 477 filings: technologies, all-technology and per-technology population per speed tier |
| `fcc_list_filing_periods` | List Form 477 filing periods, which ones support Area Table and provider-profile queries, and BDC as-of dates |
| `fcc_list_downloads` | List BDC bulk data files for one as-of date |

### Resources

| Resource | Description |
|:---|:---|
| `fcc-broadband://geography/{type}/{id}/summary` | Coverage summary for one geography at 25 Mbps |
| `fcc-broadband://providers/list/{offset}` | One page of the Form 477 holding-company directory, 25 entries per page |

Resource data is also reachable through tools: `fcc_get_coverage_summary` for geographies, `fcc_search_providers` for holding companies.

### Prompts

| Prompt | Description |
|:---|:---|
| `broadband_equity_analysis` | Structure a digital divide analysis that chains FCC coverage with Census and BLS data |

### Skill

[`fcc-broadband-guide`](./skills/fcc-broadband-guide/SKILL.md) covers geography and holding-company identifier chains, comparable population scopes, and sampling limits. It ships with plugin installs, npm, Docker, and the desktop bundle, and is available over MCP at `skill://fcc-broadband-guide/SKILL.md`.

## Capability reference

### `fcc_geocode_block` <sub>tool</sub>

- `latitude` and `longitude` in decimal degrees, resolved against 2010 census boundaries (`showall=true`) through the FCC Geo API
- Returns `blockFips` (15 digits, ready for `fcc_search_availability`), optional `boundaryBlocks` when the coordinate lies on a boundary shared by two or more blocks (with `blockFips` first, plus a `notice` advising callers to pass `boundaryBlocks` as `block_fips` to `fcc_search_availability`; boundary blocks may span counties or states while county and state fields describe `blockFips`), `censusVintage`, `countyFips`, `countyName`, `stateFips`, `stateCode`, and `stateName`
- Coordinates over water or outside US coverage fail as `block_not_found`. Timeouts across headers and body reads within the shared 35-second retry deadline fail as `geo_timeout` (retryable); structured FCC backend faults fail as `geo_backend_unavailable` with guidance to retry later; HTML responses fail as service unavailable and invalid JSON fails as a non-retryable serialization error

---

### `fcc_search_availability` <sub>tool</sub>

- `block_fips` accepts one 15-digit 2010-vintage census block FIPS code or a non-empty array of them (such as `boundaryBlocks` from `fcc_geocode_block`). Duplicates are collapsed preserving request order; up to 100 distinct blocks are read per call, with overflow returned in `remainingBlocks`. `tech_filter` (Form 477 technology codes), `min_speed_down` (Mbps), and `consumer` (`true` consumer, `false` business) narrow the rows
- Returns `blocks[]` (`{ blockFips, totalProviders, hasFiling }` in request order), optional top-level `blockFips` (present only when one distinct block was requested), and `providers[]` in deterministic order across live (`$order=:id`, `$limit=50000`) and mirror paths. Each offering carries `blockFips`, a Form 477 filing number (`providerId`), optional FCC Registration Number (`frn`) and doing-business-as name (`dbaName`), `hoconum`, `techCode` / `techLabel`, `maxDownloadMbps`, `maxUploadMbps`, `consumer`, and `business`. Filing numbers and FRNs are strings that preserve leading zeros
- `totalProviders` counts distinct holding-company numbers across all read blocks after filtering. Filed names and individual offerings are preserved. An unfiltered call where no queried block has any FCC filing fails as `block_not_found`. Filtered queries with zero matches — and multi-block calls with unfiled blocks — return a `notice` distinguishing unfiled blocks from filtered-out offerings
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
- Deduplicated holding companies with `hoconum`, `holdingCompanyName`, and national `statesServed` / `techCodes` that the filters never narrow. No match returns an empty list with a `notice`; a live search over its 30-second budget fails as `live_search_timeout`
- A full-corpus mirror (`FCC_MIRROR_ENABLED=true`) pages the complete matching company set in `hoconum` order and reports `totalCount`. Against the live API, `scanTruncated: true` marks a sample and withholds `totalCount`; continuation covers only the sampled set, which can change between calls

---

### `fcc_get_provider` <sub>tool</sub>

- `hoconum` (digits only) from `fcc_search_providers` or the providers directory resource; optional `as_of_date` selects any of the ten Form 477 filings (`2016-12-31`–`2021-06-30`, default `2021-06-30`), querying that filing's paired Provider and Deployment Tables. June 2021 uses the local mirror when enabled and covered; earlier filings query FCC Open Data live and carry a provider-scoped `vintageNotice` before December 2020
- `speedTierPopulation` gives national all-technology download-tier counts (`d_1` labeled `"0.2 Mbps or any"` through `d_8` `"1000 Mbps"`) and `uploadSpeedTierPopulation` gives upload-tier counts (`u_1` `"0.2 Mbps or any"` through `u_9` `"1000 Mbps"`). `technologyPopulation` adds per-technology download and upload tiers aligned 1:1 with `techCodes`, excluding FCC rollup rows (`all`, `adsl`, `cable`, `other`); per-technology rows overlap geographically and must not be summed across technologies. Each direction counts people separately, so the two counts cannot establish how many people meet a paired speed threshold. Profiles without reported population tiers carry block lookup guidance (noting June 2021 scope for `fcc_search_availability` on historical filings). The response also includes `techCodes` and `techLabels`. Failures include `provider_not_found` and `live_provider_timeout` after the 30-second live query budget

---

### `fcc_list_filing_periods` <sub>tool</sub>

- Lists the Form 477 snapshots served here through June 2021. The FCC also collected later Form 477 filings. With credentials, `include_bdc: true` adds BDC dates and their published `dataType`
- `periods` newest first, each with `asOfDate` and `source` (`form477` or `bdc`), plus `form477Count`, `bdcCount`, and `hasBdcCredentials`. Form 477 entries with `areaCoverageAvailable: true` are the ten dates (`2016-12-31`–`2021-06-30`) supported across both the three Area Table tools and `fcc_get_provider`. BDC entries omit that flag. Missing credentials leave `bdcCount` at 0

---

### `fcc_list_downloads` <sub>tool</sub>

- Choose an `as_of_date` and `data_type` pair from `fcc_list_filing_periods`. Availability supports the Summary, State, and Provider categories, technology, case-insensitive 2-letter `state`, and `provider_name` filters (folding case, accents, curly quotes, dash variants, and repeated whitespace without expanding abbreviations). Challenge supports its own categories and a `state` filter. The default page is 50 files and the cap is 2,200. Start `offset` at 0 and follow `nextOffset`
- Incompatible filters fail as `invalid_download_filters`. An unsupported date for the requested data type fails as `invalid_as_of_date`
- Each file has a string `fileId` and an authenticated `downloadUrl`. When provided, `recordCount` is numeric and `stateFips` preserves leading zeros. Challenge rows can lack a filename. `totalFiles` counts every match and `nextOffset` is omitted on the last page
- Available to MCP clients only when both BDC credentials are configured at startup. Otherwise the HTTP landing page retains its disabled card and setup guidance

---

### `fcc-broadband://geography/{type}/{id}/summary` <sub>resource</sub>

- `type` takes the seven `fcc_get_coverage_summary` geography types. Tribal IDs use four digits followed by `R` or `T`. Use `0` for the nation. A national URI with another ID returns the national result and identifies the ignored ID
- Fixed at June 2021, 25/3 Mbps, and satellite-inclusive `acfosw`. Returns `population`, the three percentages, and `segments` as `application/json`. Missing rows name the `2021-06-30` (June 2021) filing, note IDs can differ across filings, and point to `fcc_search_geographies` with `as_of_date="2021-06-30"` or `fcc_get_coverage_summary` for earlier filings

---

### `fcc-broadband://providers/list/{offset}` <sub>resource</sub>

- `offset` pages the directory 25 entries at a time in `hoconum` order; start at `0` and follow `nextOffset`
- Entries carry `hoconum` and, when resolved, `holdingCompanyName`. The directory total counts companies with a national all-technology population row. To find companies that appear only in deployment filings, use `fcc_search_providers` with a full mirror

---

### `broadband_equity_analysis` <sub>prompt</sub>

- Arguments: `region` (free text) and `focus` (`underserved`, `rural`, `tribal`, or `all`), both required
- Returns one user message laying out a five-step analysis: baseline coverage, focus area, demographic cross-reference, provider landscape, and historical screening context

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

FCC-specific:

- Three FCC sources, all US government public-domain data: Form 477 on FCC Open Data (Socrata), the BDC Public Data API, and the FCC Geo API
- Form 477 tools and resources work without credentials. Block availability, provider search, and resources use the June 2021 snapshot; the three area tools, geography search, and provider profiles accept the ten filings from December 2016 through June 2021. BDC data is available as bulk-file manifests. `fcc_list_downloads` is advertised to MCP clients when both `FCC_BDC_USERNAME` and `FCC_BDC_HASH_VALUE` are configured
- The area tools accept every nonempty alphabetical combination of `a` DSL, `c` cable, `f` fiber, `o` other, `s` satellite, and `w` fixed wireless. The default `acfow` excludes satellite; explicit `acfosw` includes it. Deployment tools use numeric technology codes instead
- Area speed keys select download/upload pairs in Mbps: `0.2` → 0.2/0.2, `4` → 4/1, `10` → 10/1, `25` → 25/3 (default), `100` → 100/10, `250` → 250/25, and `1000` → 1000/100. Historical population aggregates cannot establish current BEAD eligibility or address service; the 100/10 tier does not establish 100/20 availability
- The three area tools query pre-aggregated Area Tables, and `fcc_get_provider` queries the paired Provider and Deployment Tables, across the ten June and December filing dates from `2016-12-31` through `2021-06-30` (with `fcc_search_geographies` resolving lookup names in the requested filing year). Unsupported dates fail as `invalid_arguments`. Results before `2020-12-31` (and multi-filing coverage histories) carry a `vintageNotice` about comparing across that boundary
- The optional local Form 477 mirror (`FCC_MIRROR_ENABLED=true`) serves covered June 2021 records from SQLite. Earlier Area Tables and historical provider profiles use FCC Open Data directly

Agent-friendly output:

- Filter echo: search, summary, and ranking tools return `appliedFilters`, and every Form 477 result carries `dataVintage`
- Partial results say so: `scanTruncated` and `scanRowCap` flag a result drawn from a capped upstream scan (`fcc_search_providers`, `fcc_find_underserved`), and an empty match returns a `notice` instead of an error
- Typed failures: reasons such as `block_not_found`, `invalid_geography_id_shape`, and `credentials_required`, each with a recovery hint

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

- [Bun v1.4.4](https://bun.sh/) or higher (or Node.js v24+).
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
| `FCC_MIRROR_PATH` | Directory holding the mirror SQLite files. | `data/fcc-mirror` |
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

### Local Form 477 mirror

The local SQLite mirror indexes the June 2021 Form 477 snapshot. The mirror is off by default. A full ingest pulls about 9 GB of source data and takes hours, so you can bootstrap just the states you query.

```sh
bun run mirror:init -- --states 11,53   # specific states by 2-digit FIPS (11 = DC, 53 = WA)
bun run mirror:init -- --full           # the whole corpus
bun run mirror:verify                   # coverage, row counts, SQLite integrity
```

Then set `FCC_MIRROR_ENABLED=true`. In Docker, run the same scripts with `docker exec <container> bun run mirror:init -- --states 11,53`. Run them from a source checkout or the image: the scripts import through the `@/` path alias, which an npm install does not map.

- June 2021 block and state-scoped area queries use the mirror once the queried state is fully ingested. Provider search, provider summaries, and June 2021 area queries for `cbsa`, `tribal`, and `nation` require full coverage to serve locally.
- Earlier Area Tables, historical provider profiles, and geography names use FCC Open Data. Geography discovery and area-tool name resolution query the requested filing year (default 2021). Coverage statistics remain available when a name lookup fails.
- Existing mirror files gain `frn` and `dbaName` metadata as legacy offerings are read. Confirmed values and source blanks are saved locally. If FCC Open Data is temporarily unavailable, local offerings still return with a notice and the missing metadata can be retried on a later read.
- `mirror:verify` reports the provider dimension as derived, alongside its row count and integrity check. Use the state roster and full-corpus marker to check coverage.
- Provider names use a literal substring that folds case, accents, curly quotes, dash variants, and repeated whitespace while keeping `%` and `_` literal, including punctuation and interior fragments such as `mcast` in Comcast (abbreviations are not expanded). On an existing mirror, run `mirror:init` to rebuild filed aliases from local deployment rows and refresh the provider summary for upload tiers.
- The ingest is idempotent and resumes an interrupted run from its saved cursor. Set `FCC_OPENDATA_APP_TOKEN` first for a full ingest. Bun uses the built-in `bun:sqlite`; Node.js needs the optional `better-sqlite3` peer dependency.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point — registers tools, resources, and prompts and inits services. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`). Ten tools across FCC Open Data, the BDC API, and the Geo API. |
| `src/mcp-server/resources` | Resource definitions (`*.resource.ts`). Geography summary and provider directory. |
| `src/mcp-server/prompts` | Prompt definitions (`*.prompt.ts`). Broadband equity analysis prompt. |
| `src/services/open-data` | FCC Open Data (Socrata) service for Form 477 deployment, area, and provider tables; `mirror/` holds the local SQLite mirror. |
| `src/services/bdc-api` | BDC Public Data API service — authenticated filing periods and download manifests. |
| `src/services/geo-api` | FCC Geo API service — lat/lon to census block FIPS. |
| `scripts/` | Build, devcheck, and packaging scripts, plus `fcc-mirror-init.ts` / `fcc-mirror-verify.ts`. |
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
