# fcc-broadband-mcp-server — Design

## MCP Surface

### Tools

| Name | Description | Key Inputs | Annotations |
|:-----|:------------|:-----------|:------------|
| `fcc_search_geographies` | Discover distinct state, county, congressional district, place, CBSA, and tribal GEOIDs by folded literal name substring for a Form 477 filing year (2016–2021, default 2021); stable offset paging with one-row lookahead. | `name`, `geography_type`, `as_of_date`, `limit`, `offset` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_search_availability` | List offerings in one of ten Form 477 filings for up to 100 distinct 2010 blocks. Return per-block summaries, filing numbers, optional registration and DBA details, advertised consumer bandwidth and any `remainingBlocks`. | `block_fips`, `as_of_date`, `tech_filter`, `min_speed_down`, `consumer` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_get_current_availability` | Read fixed BDC location counts and provider groups for one 2020 geography from the latest indexed release. | `geography_type`, `geography_id`, `technology`, `offset`, `limit` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_get_coverage_summary` | Returns population with zero, one, two, or three-plus providers at a given speed threshold, split by urban/rural and tribal/non-tribal, for one geography and filing date, with optional ten-filing history. Supports state, county, congressional district, census place, CBSA, tribal area, and national level. | `geography_type`, `geography_id`, `as_of_date`, `tech_filter`, `speed_down`, `urban_rural_filter`, `tribal_filter`, `include_history` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_compare_areas` | Compares historical broadband coverage metrics across geographies of the same type in one filing, worst first, with optional urban/rural and tribal segment filters. | `geography_type`, `geography_ids`, `compare_all_states`, `as_of_date`, `tech_filter`, `speed_down`, `urban_rural_filter`, `tribal_filter`, `sort_by` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_search_providers` | Find June 2021 holding companies and national footprints using the full mirror or bundled deployment index. | `name_search`, `state`, `county_fips`, `market`, `tech_filter`, `offset`, `limit` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_get_provider` | Returns a national-level coverage profile for a specific holding company (by `hoconum`) across ten Form 477 filings (December 2016–June 2021): technologies deployed, all-technology rollup download/upload tiers, and per-technology (`technologyPopulation`) breakdowns. | `hoconum`, `as_of_date` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_find_underserved` | Ranks historical broadband gaps by unserved population or share in one filing, statewide or nationwide (counties, CDs, places, CBSAs, and nationwide tribal areas). Defaults to rural areas and excludes satellite. | `state`, `geography_type`, `as_of_date`, `speed_down`, `tech_filter`, `min_unserved_pop`, `urban_rural_filter`, `tribal_filter`, `sort_by`, `limit`, `offset` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_geocode_block` | Resolve an address or coordinates to a required 2010 block and optional 2020 block, with independent intersection lists. | `address` or `latitude` and `longitude` | `readOnlyHint: true, openWorldHint: true, idempotentHint: true` |
| `fcc_list_filing_periods` | Lists June 2015–June 2021 Form 477 filing periods and marks accepted area, geography, block and provider profile dates with `areaCoverageAvailable`. With credentials, it also lists June 2022 and later BDC dates for `fcc_list_downloads`. | `include_bdc` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_list_downloads` | Lists downloadable BDC data files for a specific as-of date — fixed availability by state and provider, mobile coverage, and challenge data — with file metadata (provider, state, technology, record count). Download URLs are included for each file. Requires BDC API credentials. | `as_of_date`, `data_type`, `category`, `technology_type`, `state`, `provider_name`, `limit`, `offset` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |

### Resources

| URI Template | Description | Pagination |
|:-------------|:------------|:-----------|
| `fcc-broadband://geography/{type}/{id}/summary` | June 2021 coverage by population segment, with `techFilter: "acfosw"` (satellite included) and `speedDownMbps: 25` (25/3 Mbps). | No — single-geography summary |
| `fcc-broadband://providers/list/{offset}` | One page of holding companies with a national all-technology population row: `hoconum` identifiers from the provider summary table, each resolved to a company name, plus the directory total. Reference for picking a `hoconum` before calling `fcc_get_provider`. | Yes — 25 per page, offset cursor, `nextOffset` in the response |

### Prompts

| Name | Description | Args |
|:-----|:------------|:-----|
| `broadband_equity_analysis` | Structures a digital divide analysis comparing broadband access across demographic groups — guides chaining with Census and BLS data. | `region`, `focus` (`underserved`, `rural`, `tribal`, `all`) |

### Published skill

`skills/fcc-broadband-guide/SKILL.md` carries identifier chains and gates for comparing populations, interpreting empty segments, and distinguishing local filings from national footprints. `createApp({ skills: 'skills' })` serves it at `skill://fcc-broadband-guide/SKILL.md`; the same tree ships through plugins, npm, Docker, and MCPB. The guide explains what historical population aggregates can establish for broadband screening and where current address service or funding analysis needs other evidence.

---

## Overview

Form 477 provides historical deployment rows, national provider profiles and area population statistics through FCC Open Data. The server accepts ten June and December filings from December 2016 through June 2021. Provider search and both resources cover June 2021. Filing discovery lists dates back to June 2015.

Fixed BDC availability comes from FCC records in [Virginia Tech's National Broadband Map Archive](https://broadband.cs.vt.edu/). A local index lets callers query one geography without reading a nationwide file per request. The credentialed BDC API separately supplies bulk-file dates and manifests from June 2022 onward.

All MCP operations are read-only. Address queries send the street address to the Census Geocoder. Coordinates, including estimated points, go to the FCC Geo API. Form 477, geocoding and indexed BDC queries require no credentials.

---

## Services

| Service | Wraps | Used By |
|:--------|:------|:--------|
| `OpenDataService` | Socrata, June 2021 SQLite mirror and bundled deployment index | `fcc_search_availability`, `fcc_search_geographies`, `fcc_get_coverage_summary`, `fcc_compare_areas`, `fcc_search_providers`, `fcc_get_provider`, `fcc_find_underserved` |
| `BdcApiService` | BDC Public Data API (`bdc.fcc.gov/api/public/map/`) | `fcc_list_filing_periods`, `fcc_list_downloads` |
| `GeoApiService` | FCC Geo API (`geo.fcc.gov/api/census`) | `fcc_geocode_block` |
| `geocodeAddress` | Census Geocoder, street addresses only | `fcc_geocode_block` |
| `readAvailability` | Fixed BDC SQLite index | `fcc_get_current_availability` |

---

## Config

| Env Var | Required | Description |
|:--------|:---------|:------------|
| `FCC_BDC_USERNAME` | Optional | FCC account email for BDC API. Without both parsed credentials, `fcc_list_downloads` is hidden from MCP discovery and filing periods returns Form 477 dates only. |
| `FCC_BDC_HASH_VALUE` | Optional | API token hash from broadbandmap.fcc.gov "Manage API Access" page. Paired with `FCC_BDC_USERNAME`. |
| `FCC_OPENDATA_APP_TOKEN` | Optional | Socrata app token. Increases rate limits; not required for functionality. |
| `FCC_MIRROR_ENABLED` | Optional | Serve covered June 2021 Form 477 data from local SQLite. Defaults to `false`. |
| `FCC_CLAMP_LIMITS` | Optional | Serve oversized page requests at the cap with a notice (default). Set `false` to reject them. |
| `FCC_MIRROR_PATH` | Optional | Directory shared by the Form 477 mirror and independent BDC index. Defaults to `data/fcc-mirror`. |

---

## Request deadlines

Required reads for geography and block search, area comparisons and rankings, and both resources share 48 seconds per call (`fcc_open_data_timeout`). BDC filing discovery and manifest retrieval use the same limit (`fcc_bdc_timeout`), including date validation. The deadline covers retries, backoff, bodies, pages and batches. Retry these failures later. Optional name failures retain the primary data and any resolved names. Caller cancellation propagates.

Coverage uses `coverage_timeout` for required reads and preserves partial history. Live provider profiles keep their own 30-second budget (`live_provider_timeout`).

---

## Tool Detail

`fcc_get_coverage_summary`, `fcc_compare_areas`, `fcc_find_underserved`, `fcc_search_geographies`, `fcc_search_availability` and `fcc_get_provider` share `areaFilingDateInput`. The enum accepts the ten Form 477 dates (`2016-12-31`–`2021-06-30`) and defaults to `2021-06-30`. Unsupported dates fail as `invalid_arguments` before any read. For older filings, `dataVintage` is the selected ISO date (or the 4-digit filing year in `fcc_search_geographies`). The latest filing retains `June 2021 (latest Form 477 snapshot served here)`. For area statistics, a `vintageNotice` accompanies filings before December 2020 (and multi-filing coverage histories) in both response surfaces, including empty rankings; `fcc_get_provider` emits a provider-scoped `vintageNotice`.

Optional string and enum inputs use `blankAsUnset` (and `geography_ids` uses `blankOrEmptyArrayAsUnset`) so form clients sending `""` or `[]` resolve them as unset without changing the advertised JSON Schema. Two-letter `state` inputs accept uppercase or lowercase USPS codes (`^[A-Za-z]{2}$`) and normalize to uppercase before validation and echo.

### `fcc_get_coverage_summary`

**Input schema:**
```ts
{
  geography_type: z.enum(['nation', 'state', 'county', 'cd', 'place', 'cbsa', 'tribal'])
    .describe('Geographic aggregation level. "nation" = US-wide totals (geography_id not needed). "cd" = congressional district. "place" = census-designated place. "cbsa" = core-based statistical area (metro area). "tribal" = tribal land area.'),
  geography_id: blankAsUnset(z.string().optional(), /* GEOID per type; omit for nation */),
  as_of_date: areaFilingDateInput,
  tech_filter: blankAsUnset(z.enum(AREA_TECH_FILTERS).default('acfow'), AREA_TECH_DESCRIPTION),
  speed_down: blankAsUnset(z.enum(['0.2', '4', '10', '25', '100', '250', '1000']).default('25'), AREA_SPEED_DESCRIPTION),
  urban_rural_filter: blankAsUnset(z.enum(['all', 'R', 'U']).default('all'), AREA_URBAN_RURAL_DESCRIPTION), // 2010 Census (SF-1) splits
  tribal_filter: blankAsUnset(z.enum(['all', 'T', 'N']).default('all'), AREA_TRIBAL_DESCRIPTION), // 2010 Census (SF-1) splits
  include_history: z.boolean().default(false)
    .describe('When true, also returns chronological (oldest-first) coverage totals across all ten Form 477 filings (December 2016 to June 2021). as_of_date still selects the main summary.'),
}
```

**Output schema:**
```ts
{
  geography: z.object({ type: z.string(), id: z.string(), name: z.string().optional() }),
  techFilter: z.string(),
  speedDownMbps: z.number(),
  population: z.object({
    noCoverage: z.number().describe('Population living where zero providers offer service at the given speed.'),
    oneProvider: z.number().describe('Population with exactly one provider — no competitive choice.'),
    twoProviders: z.number(),
    threeOrMore: z.number(),
    total: z.number(),
  }),
  coveragePct: z.number().describe('Percentage of population with at least one provider at the given speed.'),
  unservedPct: z.number().describe('Percentage with zero providers in the selected historical technology and speed view.'),
  competitivePct: z.number().describe('Percentage with two or more providers.'),
  breakdown: z.array(z.object({
    urbanRural: z.enum(['R', 'U']),
    tribal: z.enum(['T', 'N']),
    population: z.object({ noCoverage: z.number(), oneProvider: z.number(), twoProviders: z.number(), threeOrMore: z.number(), total: z.number() }),
    coveragePct: z.number(),
    unservedPct: z.number(),
  })).describe('Per-segment breakdown by urban/rural and tribal/non-tribal.'),
  dataVintage: z.string(),
  vintageNotice: vintageNoticeOutput,
  history: z.array(z.object({
    asOfDate: z.string(),
    total: z.number(),
    noCoverage: z.number(),
    oneProvider: z.number(),
    twoProviders: z.number(),
    threeOrMore: z.number(),
    unservedPct: z.number().optional(),
    coveragePct: z.number().optional(),
  })).optional(),
  historyMissingDates: z.array(z.string()).optional(),
  historyUnavailableDates: z.array(z.string()).optional(),
}
```

When `include_history` is `true`, the other nine filings are fetched under a 30-second history deadline alongside the main read: filings without Area Table rows for the geography land in `historyMissingDates`, timed-out or failed history reads land in `historyUnavailableDates`, `vintageNotice` and a Markdown table divider mark the December 2020 series discontinuity, and `cd`, `place`, `cbsa`, and `tribal` histories emit a boundary-change notice.

**Error contract:**
- `coverage_timeout` (`Timeout`, retryable): Required coverage reads exceeded the shared 48-second deadline.
- `geography_not_found` (`NotFound`): No Area Table rows for the selected geography in `as_of_date`. Names the filing date, notes that geography IDs can differ across filings, and points to `fcc_search_geographies` with `as_of_date` (noting some Area Table entries are absent from the lookup). A requested demographic segment with no rows returns zero totals and a notice only after an unfiltered demographic query confirms the geography exists.
- `invalid_geography_combo` (`ValidationError`): `geography_id` omitted for a non-nation type, or `geography_type` is `nation` but `geography_id` provided.
- `invalid_geography_id_shape` (`ValidationError`): `geography_id` does not match the shape required by `geography_type`.

---

### `fcc_get_current_availability`

Pass one 2020 `geography_id` as a string with leading zeros, using 2 digits for state, 5 for county, 11 for tract or 15 for block. A length mismatch yields `invalid_geography_id`. Missing data yields `geography_not_found`. A provider filter miss or an exhausted page returns `providers: []` with a notice and unchanged `locations`.

Each location with any offer counts once. A single low-latency offer on technology 10, 40, 50, 71 or 72 must meet both speed thresholds. Include business-only offers. Classify the best offer as served at 100/20 Mbps, underserved at 25/3 below that tier, otherwise unserved. These are location counts. Do not combine them with Form 477 population figures as a trend.

Provider rows group by BDC provider ID (`hoconum`), brand and technology, ordered by those keys. Count distinct locations per group, take the two speed maxima independently and set each flag if any offer qualifies. Groups overlap. A BDC ID may lack a historical profile in `fcc_get_provider`. Filter only these rows with a nonempty `technology` array of string codes (0 Other, 10, 40, 50, 60, 61, 70, 71, 72). Omit for all. Start at offset 0 and follow `nextOffset` with unchanged filters (default 25, cap 200). Report both `filingDate` and `releaseDate`.

---

### `fcc_search_availability`

Select one Deployment Table via `DEPLOYMENT_TABLE_BY_DATE`. Keep the same `appliedFilters.asOfDate` and filters when resubmitting `remainingBlocks`. Compare companies by `hoconum` because the filed name can change. Only June 2021 can use the mirror.

**Input schema:**
```ts
{
  as_of_date: areaFilingDateInput,
  block_fips: z.union([
    z.string().regex(/^\d{15}$/),
    z.array(z.string().regex(/^\d{15}$/)).min(1),
  ]).describe('One 15-digit 2010 census block FIPS code or a non-empty array of them (e.g., boundaryBlocks from fcc_geocode_block). Duplicates are collapsed preserving request order; up to 100 distinct blocks are read per call and overflow is returned in remainingBlocks.'),
  tech_filter: z.array(z.enum(TECH_CODES))
    .optional()
    .describe('Technology codes to filter, from the complete Form 477 taxonomy: 0=All other, 10=Asymmetric xDSL, 11=ADSL2, 12=VDSL, 20=Symmetric xDSL, 30=Other copper wireline, 40=Cable modem, 41=Cable modem DOCSIS 1/1.1/2.0, 42=Cable modem DOCSIS 3.0, 43=Cable modem DOCSIS 3.1, 50=Fiber to the end user, 60=Satellite, 70=Terrestrial fixed wireless, 90=Electric power line. Omit to return all technologies.'),
  min_speed_down: z.number().min(0).optional()
    .describe('Minimum advertised consumer download bandwidth in Mbps.'),
  consumer: z.boolean().optional()
    .describe('Filter to consumer service (true) or business service (false). Omit for both.'),
}
```

**Output:** Optional top-level `blockFips` (present only when one distinct block was requested), `blocks` (`{ blockFips, totalProviders, hasFiling }` in request order), `totalProviders` counted by distinct `hoconum` across all read blocks, optional `remainingBlocks` for overflow past 100 distinct blocks, `dataVintage`, and deterministically ordered `providers` (`sortDeploymentRecords` across live `$order=:id` / `$limit=50000` and mirror paths) with per-offering `blockFips`, `providerId` (the Form 477 filing number), `providerName`, optional `frn` (FCC Registration Number), optional `dbaName` (doing-business-as name), `holdingCompanyName`, `hoconum`, `stateAbbr`, `techCode`, `techLabel`, `maxDownloadMbps`, `maxUploadMbps`, `speedBasis`, `consumer`, and `business`. The filing number and FRN remain strings to preserve leading zeros. Blank or unresolved optional fields are omitted from both response surfaces.

**Error contract:**
- `block_not_found` (`NotFound`): No providers in the dataset for any queried census block when unfiltered and no overflow remains. Filtered zero-match queries and multi-block calls where some blocks have no filings return a `notice` distinguishing unfiled blocks from filtered-out offerings.

---

### `fcc_search_providers`

**Input schema:**
```ts
{
  name_search: z.string().optional()
    .describe('Literal holding company name fragment. Matching ignores case, accents, curly quotes, dash variants, and repeated whitespace while keeping % and _ literal; abbreviations are not expanded ("Saint Louis" does not match "St. Louis").'),
  state: blankAsUnset(z.string().regex(/^[A-Za-z]{2}$/).optional(), '2-letter state abbreviation (uppercased before checks/echo) to limit results to providers serving that state.'),
  tech_filter: z.array(z.enum(TECH_CODES)).optional()
    .describe('Technology codes to filter, from the complete Form 477 taxonomy (0, 10–12, 20, 30, 40–43, 50, 60, 70, 90). Omit for all technologies.'),
  county_fips: blankAsUnset(z.string().regex(/^\d{5}$/).optional(), 'Five-digit county FIPS GEOID.'),
  market: blankAsUnset(z.enum(['consumer', 'business']).optional(), 'Filing market filter.'),
  limit: page.input, // Default 50, effective cap 200.
  offset: z.number().int().min(0).default(0)
    .describe('Zero-based start within matching companies.'),
}
```

**Output:** Deduplicated `providers` with `hoconum`, `holdingCompanyName`, `statesServed` (state abbreviations), and `techCodes` (unique national filing codes), plus page `offset`, optional `nextOffset`, `totalFound` (returned count), and `dataVintage`. The complete-match count is the optional enrichment field `totalCount`.

**Paging.** Match on one filing, deduplicate by `hoconum`, sort by that number and slice the page. Both sources supply the complete count. An empty page distinguishes no matching companies from an exhausted offset. Unknown USPS codes fail as `unknown_state`.

---

### `fcc_get_provider`

**Input schema:**
```ts
{
  hoconum: z.string().regex(/^\d+$/)
    .describe('Holding company number from fcc_search_providers — digits only.'),
  as_of_date: areaFilingDateInput,
}
```

**Output:** `hoconum`, `holdingCompanyName`, `techCodes`, `techLabels`, all-technology rollup `speedTierPopulation` (`d_1` labeled `"0.2 Mbps or any"` through `d_8` `"1000 Mbps"`) and `uploadSpeedTierPopulation` (`u_1` `"0.2 Mbps or any"` through `u_9` `"1000 Mbps"`), per-technology `technologyPopulation` (aligned 1:1 with `techCodes`, excluding FCC rollup rows `all`, `adsl`, `cable`, and `other`; overlapping and non-additive across technologies), `dataVintage`, and provider-scoped `vintageNotice` for dates before `2020-12-31`. June 2021 reads from the local mirror when enabled and covered; earlier filings query the paired Provider and Deployment Tables (`PROVIDER_TABLE_BY_DATE` and `DEPLOYMENT_TABLE_BY_DATE`) live in parallel.

---

### `fcc_compare_areas`

**Input schema:**
```ts
{
  geography_type: z.enum(['state', 'county', 'cd', 'place', 'cbsa', 'tribal']),
  geography_ids: blankOrEmptyArrayAsUnset(
    z.array(z.string()).min(2).optional(),
    'FIPS GEOIDs to compare. The first 300 distinct IDs are queried; duplicates and excluded IDs are disclosed. For all 50 states plus DC, omit and set compare_all_states=true.',
  ),
  compare_all_states: z.boolean().default(false)
    .describe('When true, compares all 50 states + DC. Overrides geography_ids. Useful for national ranking.'),
  as_of_date: areaFilingDateInput,
  tech_filter: blankAsUnset(z.enum(AREA_TECH_FILTERS).default('acfow'), AREA_TECH_DESCRIPTION),
  speed_down: blankAsUnset(z.enum(['0.2', '4', '10', '25', '100', '250', '1000']).default('25'), AREA_SPEED_DESCRIPTION),
  urban_rural_filter: blankAsUnset(z.enum(['all', 'R', 'U']).default('all'), AREA_URBAN_RURAL_DESCRIPTION), // 2010 Census (SF-1) splits
  tribal_filter: blankAsUnset(z.enum(['all', 'T', 'N']).default('all'), AREA_TRIBAL_DESCRIPTION), // 2010 Census (SF-1) splits
  sort_by: blankAsUnset(
    z.enum(['unserved_pct', 'unserved_pop', 'coverage_pct', 'competitive_pct']).default('unserved_pct'),
    'Ranking field. "unserved_pct" = share of population without coverage. "unserved_pop" = raw headcount. "coverage_pct" = share with any coverage. "competitive_pct" = share with 2+ providers. Every option ranks worst-first, so rank 1 is the highest unserved share or headcount, or the lowest coverage or competitive share.',
  ),
}
```

Batch reads fetch unfiltered segment rows per batch and apply `urban_rural_filter` and `tribal_filter` in memory so matched geographies with zero population in the selected segment are reported in `emptySegmentIds` and omitted from ranking rather than misreported as `unmatchedIds` (when all matched IDs have empty segments, the tool succeeds with `areas: []`). `unmatchedIds` disclosures and `no_data_found` errors name the filing date and point to `fcc_search_geographies` with `as_of_date`.

---

### `fcc_find_underserved`

**Input schema:**
```ts
{
  state: blankAsUnset(
    z.string().regex(/^[A-Za-z]{2}$/).optional(),
    '2-letter USPS state or territory code (uppercased before checks/echo) to limit scope. Cannot be combined with geography_type="tribal". An unrecognized code is rejected, not ignored. Omit for nationwide search.',
  ),
  geography_type: blankAsUnset(
    z.enum(['county', 'cd', 'place', 'cbsa', 'tribal']).default('county'),
    'Geographic granularity for historical coverage screening. "tribal" is nationwide only.',
  ),
  as_of_date: areaFilingDateInput,
  speed_down: blankAsUnset(z.enum(['0.2', '4', '10', '25', '100', '250', '1000']).default('25'), AREA_SPEED_DESCRIPTION),
  tech_filter: blankAsUnset(z.enum(AREA_TECH_FILTERS).default('acfow'), AREA_TECH_DESCRIPTION),
  min_unserved_pop: z.number().int().min(0).default(1)
    .describe('Minimum population with no coverage to include in results. Defaults to 1, which keeps fully covered areas out of a ranking of underserved ones. Set to 0 to rank every populated area regardless of unserved population, or higher to drop small gaps (e.g., 500 keeps only areas with at least 500 unserved residents). Zero-population areas are always omitted.'),
  urban_rural_filter: blankAsUnset(z.enum(['all', 'R', 'U']).default('R'), AREA_URBAN_RURAL_DESCRIPTION), // 2010 Census (SF-1) splits
  tribal_filter: blankAsUnset(z.enum(['all', 'T', 'N']).default('all'), AREA_TRIBAL_DESCRIPTION), // 2010 Census (SF-1) splits
  sort_by: blankAsUnset(
    z.enum(['unserved_pop', 'unserved_pct']).default('unserved_pop'),
    '"unserved_pop" = rank by raw unserved population descending (default). "unserved_pct" = rank by unserved share descending (ties by unserved headcount descending, then GEOID ascending).',
  ),
  limit: page.input, // Default 20, effective cap 1,000.
  offset: z.number().int().min(0).default(0),
}
```

Pairing `geography_type="tribal"` with `state` fails as `invalid_geography_combo`. Areas with zero population in the selected segment are omitted across all filters (including `min_unserved_pop: 0`). Output rows include `twoProviders`, `threeOrMore`, and `competitivePct`. Rank the complete computed match set before slicing — by `noCoverage` descending then GEOID ascending for `unserved_pop`, or by unserved share descending, `noCoverage` descending, then GEOID ascending for `unserved_pct` — with ranks continuing from `offset + 1`. Nationwide Area Table scans read up to 50,000 rows in one `$order=:id` request (`$limit: 50000`). `totalFound` counts matching areas before paging; follow `nextOffset` while present. Existing raw-scan truncation remains disclosed, and an exhausted page is distinct from no matching areas.

---

### `fcc_list_filing_periods`

Each Form 477 row carries `areaCoverageAvailable`, derived from `AREA_TABLE_BY_DATE` — the same ten filing dates (`2016-12-31`–`2021-06-30`) supported across the three area tools, `fcc_search_geographies`, `fcc_search_availability` and `fcc_get_provider`. BDC rows carry the FCC's date and data type together. A single date can appear under both availability and challenge.

---

### `fcc_list_downloads`

**Input schema:**
```ts
{
  as_of_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
    .describe('BDC as-of date in YYYY-MM-DD format (e.g., "2024-06-30"). Get valid dates from fcc_list_filing_periods.'),
  data_type: blankAsUnset(z.enum(['availability', 'challenge']).default('availability'), /* availability or challenge */),
  category: blankAsUnset(z.enum([...AVAILABILITY_CATEGORIES, ...CHALLENGE_CATEGORIES]).optional(), /* category per data_type */),
  technology_type: blankAsUnset(z.enum(['Fixed Broadband', 'Mobile Broadband', 'Mobile Voice']).optional(), /* availability only */),
  state: blankAsUnset(z.string().regex(/^[A-Za-z]{2}$/).optional(), 'Filter to one state\'s files (uppercased before filtering/echo).'),
  provider_name: blankAsUnset(z.string().optional(), 'Partial provider holding company name (folded case/accents/curly quotes/dashes/whitespace; abbreviations not expanded).'),
  limit: page.input, // Default 50, effective cap 2,200.
  offset: z.number().int().min(0).default(0)
    .describe('Zero-based index of the first file to return, within the files matching the filters.'),
}
```

**Paging:** one as-of date can carry thousands of per-provider files, so the manifest comes back a page at a time. `output.totalFiles` counts every file matching the filters; the `offset`, `pageSize`, `count`, `nextOffset`, and `truncated` enrichment fields describe the page. `nextOffset` is present only while another page exists, and the notice separates an offset past the end from a filter set that matched nothing. The FCC returns a date-specific manifest. Local filtering precedes the page slice.

**As-of date validation** runs in two stages, split by what each one needs. A date that is not on the calendar, or that falls before `BDC_FIRST_AS_OF_DATE` (2022-06-30), is answerable from the string alone and is rejected ahead of the credentials check. Membership in the published set is only knowable from the credentialed `/listAsOfDates` endpoint, so it runs after that check; the answer is memoized for an hour so the check does not double every call against the API's 10-calls-per-minute budget.

**Error contract:**
- `credentials_required` (`Unauthorized`): service-level guard when either BDC credential is absent. Startup hides the download tool from MCP discovery in that configuration; its landing card explains setup.
- `invalid_as_of_date` (`ValidationError`) identifies an impossible date, a pre-BDC date, or a date unavailable for the requested manifest type. Recovery names dates for that type.
- `invalid_download_filters` (`ValidationError`) identifies a category from the other manifest type or an availability-only provider or technology filter on a challenge request.

---

## Domain Mapping

### Dataset IDs (Form 477, FCC Open Data — `opendata.fcc.gov`)

| Dataset | Socrata ID | Content | Latest Served Filing Period |
|:--------|:-----------|:--------|:-------------------|
| Fixed Broadband Deployment | `jdr4-3q4p` (Jun 2021) + `DEPLOYMENT_TABLE_BY_DATE` in `src/services/open-data/area-filing-periods.ts` | Block-level: provider × block × technology × speed. All ten tables supply block offerings and provider profile names. June 2021 also powers provider search. | Jun 2021 |
| Area Tables | `AREA_TABLE_BY_DATE` in `src/services/open-data/area-filing-periods.ts` | Geography-level population by provider-count bracket, speed tier, urban/rural and tribal segment (2010 Census SF-1 splits). The June 2020 entry uses Status V2. | Jun 2021 |
| Provider Summary Tables | `PROVIDER_TABLE_BY_DATE` in `src/services/open-data/area-filing-periods.ts` (`yd9y-6jqe` for Jun 2021) | Provider × tech covered population (national totals only, no state breakdown; no holding-company name column). `d_1`–`d_8` = download speed tiers (0.2 or any / 4 / 10 / 25 / 100 / 250 / 500 / 1000 Mbps). `u_1`–`u_9` = upload tiers (0.2 or any / 1 / 3 / 10 / 25 / 100 / 250 / 500 / 1000 Mbps). `tech` carries both individual Form 477 codes (returned as overlapping `technologyPopulation`) and the roll-ups `all`, `adsl`, `cable`, `other` — `all` is the non-overlapping national total, so rows must never be summed. The June 2020 entry uses Status V2. | Jun 2021 |
| Provider Geographic Footprint | `awrw-t4m8` | `hoconum` → bounding box only. Not a name crosswalk — names must come from the filing's deployment table. | Updated |
| Geography Lookup | `v5vt-e7vw` | GEOID → name, centroid lat/lng, bounding box. Both `fcc_search_geographies` and area-tool name resolution filter by the requested filing year (`2016`–`2021`, default `2021`) with no cross-year fallback. | 2021 (default) |

### Area Table Schema

| Field | Values | Notes |
|:------|:-------|:------|
| `type` | `nation`, `state`, `county`, `cd`, `place`, `cbsa`, `tribal` | Geography level — `nation` uses `id='0'` |
| `id` | FIPS GEOID string | `'0'` for nation, `'06'` for state, `'06037'` for county |
| `tech` | Letter combinations: `a`=ADSL, `c`=cable, `f`=fiber, `o`=other, `s`=satellite, `w`=wireless | Combined letters = any of those technologies |
| `urban_rural` | `R` (rural), `U` (urban) | Single letter — not the full word; 2010 Census (SF-1) split |
| `tribal_non` | `T` (tribal), `N` (non-tribal) | Single letter; 2010 Census (SF-1) split |
| `speed` | `'0.2'`, `'4'`, `'10'`, `'25'`, `'100'`, `'250'`, `'1000'` | Download keys for 0.2/0.2, 4/1, 10/1, 25/3, 100/10, 250/25, 1000/100 Mbps pairs |
| `has_0` | integer (as string) | Population with zero providers at this speed |
| `has_1` | integer (as string) | Population with exactly one provider |
| `has_2` | integer (as string) | Population with exactly two providers |
| `has_3more` | integer (as string) | Population with three or more providers |

Multiple rows per geography — one per `urban_rural` × `tribal_non` combination (4 combos max). Aggregate by summing across the relevant rows.

`src/services/open-data/area-filters.ts` defines all 63 nonempty alphabetical technology combinations and the shared speed-pair descriptions. Area tools default to `acfow`, excluding satellite; explicit `acfosw` retains the all-technology view. The geography summary resource remains fixed at satellite-inclusive `acfosw` and 25/3 Mbps. These historical population aggregates do not establish current address service or BEAD eligibility, and the 100/10 tier cannot establish 100/20 availability.

### Deployment Table Schema (`jdr4-3q4p`)

Key fields include `blockcode` (15-digit FIPS), `provider_id` (Form 477 filing number), `frn` (FCC Registration Number), `dbaname` (doing-business-as name), `providername`, `holdingcompanyname`, `hoconum`, `stateabbr`, `techcode`, `maxaddown`, `maxadup`, `consumer`, and `business`. The mirror retains the Socrata row identifier (`:id`) for ingest and exact lookups of legacy offerings.

Tech codes: 0 = All other, 10–12 = DSL (ADSL, ADSL2, VDSL), 20 = DSL (symmetric xDSL), 30 = Other copper wireline, 40–43 = Cable modem (unqualified, DOCSIS 1/1.1/2.0, DOCSIS 3.0, DOCSIS 3.1), 50 = Fiber to premises, 60 = Satellite, 70 = Fixed wireless, 90 = Electric power line. `TECH_CODES` and `TECH_CODE_LABELS` in `src/services/open-data/types.ts` are the single source — the dataset's own `techcode` column definition is quoted there.

---

## Workflow Analysis

### "Which providers reported service near this address?"

| # | Tool | Purpose |
|:--|:-----|:--------|
| 1 | `fcc_geocode_block` | Check the Census address match and estimated point, or start with coordinates |
| 2 | `fcc_get_current_availability` when listed | Query each 2020 boundary block separately, or use `blockFips2020` |
| 3 | `fcc_search_availability` | Query `blockFips` or all 2010 `boundaryBlocks` in one batch for the historical filing |
| 4 | `fcc_get_coverage_summary` | Get population context for the primary 2010 block's county at the same filing date |

### "Find rural counties with historical broadband gaps" (digital divide chain)

| # | Tool / Chain | Purpose |
|:--|:-------------|:--------|
| 1 | `fcc_find_underserved` | Ranked list of most-underserved rural counties |
| 2 | Census `census_compare_geographies` | Cross-reference income, demographics, remote work rates |
| 3 | Congress `congressgov_bill_summaries` | Find BEAD program appropriations for the region |
| 4 | BLS labor data | Remote work capability by county |

### "Compare broadband across a state"

| # | Tool | Purpose |
|:--|:-----|:--------|
| 1 | `fcc_compare_areas` | Ranked table of all counties in state by unserved population |
| 2 | `fcc_get_coverage_summary` | Drill into worst-performing counties |
| 3 | `fcc_search_providers` | Which companies filed in each county in June 2021? |

---

## Design Decisions

**Geography discovery and names stay live and vintage-bound.** `fcc_search_geographies` queries all six non-national types in `v5vt-e7vw` with text `year='<filing year>'` (derived from `as_of_date`, default `'2021'`, with no cross-year fallback) and `contains(unaccent(upper(name)), ...)` using `foldSearchName` (folding case, accents, curly quotes, dash variants, and repeated whitespace while escaping `\`, `%`, `_`, and `'`, and never expanding abbreviations), grouping by type/GEOID/name and ordering by name/type/GEOID. `fcc_search_providers` (bundled index and mirror) and `fcc_list_downloads` share `foldSearchName`. Area-tool single and batch name reads use the selected filing year and keep best-effort results when a name is unavailable. The mirror lacks the year column, so even locally served June 2021 statistics use live names. One extra discovery row determines continuation without a count query. Distinct named matches survive; no state filter is exposed because CBSA codes and name suffixes cannot establish exhaustive state membership.

**National identity is local.** `getGeographyName('nation', ...)` returns `United States` before any mirror or network read because the lookup has no nation row. Coverage and the geography resource retain the Area Table's required `id='0'`; non-national names remain optional and fail-soft.

**Tool prefix: `fcc_` not `fcc_broadband_`.** The server name `fcc-broadband-mcp-server` implies the prefix is `fcc_broadband_`, but that makes every tool name 17+ characters before the verb-noun pair. The server's context makes "broadband" implicit — `fcc_get_coverage_summary` is clearer than `fcc_broadband_get_coverage_summary`. Short, clear prefixes reduce cognitive load in tool-selection contexts.

**Auth-optional design.** Startup loads configuration before deciding whether to advertise `fcc_list_downloads`. Both parsed BDC credentials enable it; otherwise a disabled landing card explains setup while MCP clients receive the usable tools. Filing periods still returns Form 477 dates, and its guidance reflects the same parsed configuration. Most analysis uses public Socrata data; the credentialed BDC API serves bulk-download discovery.

**Build BDC separately.** [`bun run bdc:index`](../README.md#local-fixed-bdc-index) selects the newest filing and revision from the [archive manifest](https://broadband.cs.vt.edu/metadata/manifests/manifest.json), verifies the Parquet size and SHA-256, and uses DuckDB with its SQLite extension to aggregate each state. Only after all states succeed does the builder record the release and rename the staged database to `bdc-YYYYMMDD_YYYYMMDD.sqlite`. Startup tries snapshots newest first, checking each filename against its release record and reading one geography and provider before accepting it. A damaged or incomplete copy leaves an older usable snapshot available. A complete index enables `fcc_get_current_availability` regardless of credentials or `FCC_MIRROR_ENABLED`. Rebuild for a newer release and restart to load it.

**Area Table aggregation for equity analysis.** Each filing has a geography-level table with population-by-provider-count breakdowns. Selecting a single table per request preserves a consistent filing and avoids aggregating deployment rows across millions of blocks. The published series has a discontinuity at December 2020, so earlier results carry a caveat about interpreting changes across that boundary.

**The SQLite mirror covers the June 2021 snapshot.** Block reads and state-scoped area reads use local data for covered states. Provider profiles and area reads for CBSA, tribal areas, and the nation require the full-corpus marker. Earlier block, area and provider profile queries use FCC Open Data. Ingest derives the provider dimension from deployment pages. A missing or unfinished dimension routes provider search to the bundled index and provider profiles to FCC Open Data. `mirror:verify` labels it derived and checks its row count and integrity, with the state roster and full-corpus marker reported separately.

**Legacy provider metadata fills on read.** Live deployment reads and new ingests preserve `frn` and `dbaname`. An additive migration keeps existing rows. When an availability query reads legacy offerings with missing metadata, it looks up their stored Socrata row IDs and persists confirmed values or source blanks. A transient lookup failure leaves the local offerings available with a notice and the missing metadata retryable. Caller cancellation interrupts the lookup.

**Keep geocoding separate from coverage.** A Census street-range estimate can intersect multiple blocks. Preserve the independent 2010 and 2020 results so the caller can query the correct geography for each data source.

**County provider rosters use census blocks.** The first five digits of a 2010 block GEOID identify its county. County and market selectors constrain the same deployment row as the name, state and technology selectors. A match establishes that the company filed service somewhere in that county. National state and technology footprints retain their original scope.

**Ship a complete June 2021 deployment index.** Live name scans and per-company footprint queries can exceed the request deadline. `bun run provider-index:generate` derives `assets/providers-2021-06.json.gz` from a verified full deployment mirror. Preserve county, state, company number, filed name, technology and market flags together. When a full mirror cannot answer, use the index for search and national footprints. A company can have multiple filed names, so display a name that matched the search. Filtering by a name and a technology reported under a different name can return no rows.

**Keep directory membership independent.** The June 2021 Provider Table determines which companies have national all-technology population rows and supplies the directory total. The bundled index supplies names. Distinguish an unmatched name from an unavailable lookup. Live `fcc_get_provider` still resolves one name from the selected filing's Deployment Table.

**Bulk files.** `fcc_list_downloads` returns an authenticated download URL for each file so callers can retrieve large datasets outside MCP.

---

## Known Limitations

- **Snapshot dates differ.** Form 477 ends here in June 2021. The newest locally indexed BDC snapshot can lag published revisions.
- **Census block granularity in Form 477.** Coverage is reported at the census block level. A provider reporting a block as "served" may not serve every address within it — over-reporting is a known Form 477 methodology limitation that BDC's location-level Fabric was designed to address.
- **No mobile broadband in Form 477 Open Data.** The FCC Open Data portal has only fixed broadband deployment from Form 477. Mobile coverage (4G/5G by H3 hexagon) is BDC-only and requires auth.
- **Address service and funding eligibility need separate verification.** Even BDC block totals do not identify the service available to one household.
- **BDC auth requires manual token generation.** Users must log in at broadbandmap.fcc.gov and manually generate a token via "Manage API Access". There is no OAuth or machine-to-machine flow.

---

## API Reference

### FCC Open Data (Socrata)

Base URL: `https://opendata.fcc.gov/resource/{dataset_id}.json`

SoQL query parameters:
- `$limit`, `$offset` — pagination (default 1000, max 50000)
- `$where` — SQL-like filter (double apostrophes inside string literals before URL encoding; URL encoding alone does not escape SoQL literals)
- `$select`, `$group` — projection and aggregation
- Field equality: `?stateabbr=WA` or `?type=county`

Socrata returns numeric fields as strings. Parse `has_0`, `has_1`, `has_2` and `has_3more` as integers. Preserve fractional Mbps in `maxaddown` and `maxadup`.

### Census Geocoder

For a single trimmed street address of up to 100 UTF-16 code units, query `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress` with `benchmark=Public_AR_Current` and `format=json`. Keep addresses and query URLs out of logs. Return `matchedAddress`, latitude (`y`) and longitude (`x`) for a single match. Coordinate pairs bypass Census. Reject mixed modes and incomplete pairs before I/O.

For `address_not_found`, include city and state or ZIP and avoid PO boxes. For `ambiguous_address`, resubmit one candidate's coordinates alone. Neither result triggers FCC calls. Census retries share 18 seconds. Transient failures and malformed matches yield retryable `census_geocoder_unavailable`.

### FCC Geo API

`GET https://geo.fcc.gov/api/census/block/find?latitude={lat}&longitude={lon}&censusYear={year}&showall=true&format=json`

Returns: `Block.FIPS` (15-digit census block), optional `Block.intersection` (`FIPF`/`FIPS`, exposed as `boundaryBlocks` when two or more distinct blocks intersect the coordinate, with `blockFips` first), `County.FIPS`, `County.name`, `State.FIPS`, `State.code`, `State.name`

HTTP 400 bodies with `statusMessage.severity` of `FATAL` or `ERROR` and nonblank string `code` and `routine` fields are backend faults: retry them, then report `geo_backend_unavailable` (`ServiceUnavailable`) with retry-later guidance. Other HTTP 400 responses remain `InvalidParams`, so genuine parameter errors do not retry. Retries share a 35-second deadline covering headers and body reads (`geo_timeout`, retryable); HTML responses fail as `ServiceUnavailable`, and invalid JSON fails as non-retryable `SerializationError`.

No auth required. No documented rate limit.

Request `censusYear=2010` and `censusYear=2020` in parallel. County and state refer to the primary 2010 block. An unavailable 2020 result leaves the 2010 fields intact with a notice. Report `blockFips2020` and, for multiple intersections, `boundaryBlocks2020` independently.

### BDC Public Data API

Base URL: `https://bdc.fcc.gov/api/public/map/`

Auth headers (required on every request):
- `username: {FCC_BDC_USERNAME}`
- `hash_value: {FCC_BDC_HASH_VALUE}`

Rate limit: 10 calls/min per account.

| Endpoint | Method | Description |
|:---------|:-------|:------------|
| `/listAsOfDates` | GET | Returns available filing dates (e.g., `"2022-06-30"`, `"2024-06-30"`) |
| `/downloads/listAvailabilityData/{as_of_date}` | GET | Lists downloadable availability files; filter by `category`, `subcategory`, `technology_type`, `speed_tier` |
| `/downloads/listChallengeData/{as_of_date}` | GET | Lists challenge data files by state |
| `/downloads/downloadFile/{data_type}/{file_id}/{file_type}` | GET | Downloads a file by ID; `file_type` 1=Shapefile, 2=GeoPackage |

Response envelope: `{ data: [...], result_count: N, status_code: 200, status: "successful" }`
Error envelope: `{ status: "fail", status_code: 401, message: "Unauthorized" }`
