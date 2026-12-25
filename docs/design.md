# fcc-broadband-mcp-server — Design

## MCP Surface

### Tools

| Name | Description | Key Inputs | Annotations |
|:-----|:------------|:-----------|:------------|
| `fcc_search_geographies` | Discover distinct state, county, congressional district, place, CBSA, and tribal GEOIDs by folded literal name substring for a Form 477 filing year (2016–2021, default 2021); stable offset paging with one-row lookahead. | `name`, `geography_type`, `as_of_date`, `limit`, `offset` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_search_availability` | Queries June 2021 broadband offerings for one census block or a batch of up to 100 distinct 2010 census blocks (`remainingBlocks` for overflow), filtered by technology and speed threshold. Returns per-block summaries, filing numbers, FCC Registration Numbers and DBA names when available, and advertised consumer bandwidth where reported, in deterministic order. Use `fcc_geocode_block` to obtain 15-digit 2010 census block FIPS codes from coordinates. | `block_fips`, `tech_filter`, `min_speed_down`, `consumer` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_get_coverage_summary` | Returns population with zero, one, two, or three-plus providers at a given speed threshold, split by urban/rural and tribal/non-tribal, for one geography and filing date, with optional ten-filing history. Supports state, county, congressional district, census place, CBSA, tribal area, and national level. | `geography_type`, `geography_id`, `as_of_date`, `tech_filter`, `speed_down`, `urban_rural_filter`, `tribal_filter`, `include_history` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_compare_areas` | Compares historical broadband coverage metrics across geographies of the same type in one filing, worst first, with optional urban/rural and tribal segment filters. | `geography_type`, `geography_ids`, `compare_all_states`, `as_of_date`, `tech_filter`, `speed_down`, `urban_rural_filter`, `tribal_filter`, `sort_by` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_search_providers` | Finds holding companies with matching deployment filings and returns their national footprints. A full mirror answers completely. The live path discloses when the scan reached its ceiling. | `name_search`, `state`, `county_fips`, `market`, `tech_filter`, `offset`, `limit` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_get_provider` | Returns a national-level coverage profile for a specific holding company (by `hoconum`) across ten Form 477 filings (December 2016–June 2021): technologies deployed, all-technology rollup download/upload tiers, and per-technology (`technologyPopulation`) breakdowns. | `hoconum`, `as_of_date` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_find_underserved` | Ranks historical broadband gaps by unserved population or share in one filing, statewide or nationwide (counties, CDs, places, CBSAs, and nationwide tribal areas). Defaults to rural areas and excludes satellite. | `state`, `geography_type`, `as_of_date`, `speed_down`, `tech_filter`, `min_unserved_pop`, `urban_rural_filter`, `tribal_filter`, `sort_by`, `limit`, `offset` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_geocode_block` | Converts a latitude/longitude coordinate to a 2010 census block FIPS code (15-digit), optional `boundaryBlocks` when on a block boundary (`showall=true`), county FIPS, county name, state FIPS, state code, and state name. Required prerequisite for `fcc_search_availability` since the broadband dataset is indexed by census block, not address. Uses FCC's public Geo API — no auth required. | `latitude`, `longitude` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_list_filing_periods` | Lists June 2015–June 2021 Form 477 filing periods and marks accepted Area Table and `fcc_get_provider` dates with `areaCoverageAvailable`. With credentials, it also lists June 2022 and later BDC dates for `fcc_list_downloads`. | `include_bdc` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |
| `fcc_list_downloads` | Lists downloadable BDC data files for a specific as-of date — fixed availability by state and provider, mobile coverage, and challenge data — with file metadata (provider, state, technology, record count). Download URLs are included for each file. Requires BDC API credentials. | `as_of_date`, `data_type`, `category`, `technology_type`, `state`, `provider_name`, `limit`, `offset` | `readOnlyHint: true, openWorldHint: false, idempotentHint: true` |

### Resources

| URI Template | Description | Pagination |
|:-------------|:------------|:-----------|
| `fcc-broadband://geography/{type}/{id}/summary` | Broadband coverage summary for a specific geography: provider counts by speed tier, urban/rural split, tribal breakdown. Addressable by type and GEOID. | No — single-geography summary |
| `fcc-broadband://providers/list/{offset}` | One page of holding companies with a national all-technology population row: `hoconum` identifiers from the provider summary table, each resolved to a company name, plus the directory total. Reference for picking a `hoconum` before calling `fcc_get_provider`. | Yes — 25 per page, offset cursor, `nextOffset` in the response |

### Prompts

| Name | Description | Args |
|:-----|:------------|:-----|
| `broadband_equity_analysis` | Structures a digital divide analysis comparing broadband access across demographic groups — guides chaining with Census and BLS data. | `region`, `focus` (`underserved`, `rural`, `tribal`, `all`) |

### Published skill

`skills/fcc-broadband-guide/SKILL.md` carries identifier chains and gates for comparing populations, interpreting empty segments, and distinguishing sampled providers from national footprints. `createApp({ skills: 'skills' })` serves it at `skill://fcc-broadband-guide/SKILL.md`; the same tree ships through plugins, npm, Docker, and MCPB. The guide explains what historical population aggregates can establish for broadband screening and where current address service or funding analysis needs other evidence.

---

## Overview

`fcc-broadband-mcp-server` wraps three FCC data sources:

1. **Form 477 public data via FCC Open Data (Socrata)** — June 2021 block deployments and provider search, plus pre-aggregated Area Tables and paired Provider/Deployment Tables for ten filings from December 2016 through June 2021. Public and credential-free.

2. **BDC Public Data API (`bdc.fcc.gov/api/public/map/`)** — post-2022 Broadband Data Collection filing periods and bulk download manifests. Requires account-based auth (email + hash token from broadbandmap.fcc.gov "Manage API Access"). Powers `fcc_list_filing_periods` and `fcc_list_downloads`. Note: BDC data is only accessible as bulk CSV downloads, not row-queryable via API.

3. **FCC Geo API (`geo.fcc.gov/api/census`)** — converts lat/lon to census block FIPS codes, county, and state. No auth required. Powers `fcc_geocode_block`.

The digital divide and broadband equity angle is the dominant use case: an agent can compare broadband coverage against Census demographic data, BLS remote-work statistics, or CDC telehealth access patterns in a few tool calls. The BEAD (Broadband Equity, Access, and Deployment) program makes this a live policy topic.

---

## Requirements

- All Form 477 data tools (`fcc_search_availability`, `fcc_search_geographies`, `fcc_get_coverage_summary`, `fcc_compare_areas`, `fcc_search_providers`, `fcc_get_provider`, `fcc_find_underserved`, `fcc_geocode_block`) work without any credentials
- BDC download tools (`fcc_list_filing_periods` with `include_bdc=true`, `fcc_list_downloads`) require a free FCC user account at broadbandmap.fcc.gov; credentials provided via env vars
- No write operations — all data is ISP-reported and read-only
- Geographic queries use FIPS codes; `fcc_geocode_block` bridges from coordinates and `fcc_search_geographies` resolves names for every non-national geography type
- Filing discovery lists Form 477 dates from June 2015. Area Table and provider-profile queries accept December 2016–June 2021 filings. BDC file manifests start in June 2022
- Data is US federal government public domain (17 USC §105) — safe to distribute and cache
- Rate limits: Socrata is generous for reasonable use; FCC Geo API has no documented limit; BDC API is 10 calls/min per account

---

## Services

| Service | Wraps | Used By |
|:--------|:------|:--------|
| `OpenDataService` | FCC Open Data Socrata API (`opendata.fcc.gov/resource/`) | `fcc_search_availability`, `fcc_search_geographies`, `fcc_get_coverage_summary`, `fcc_compare_areas`, `fcc_search_providers`, `fcc_get_provider`, `fcc_find_underserved` |
| `BdcApiService` | BDC Public Data API (`bdc.fcc.gov/api/public/map/`) | `fcc_list_filing_periods`, `fcc_list_downloads` |
| `GeoApiService` | FCC Geo API (`geo.fcc.gov/api/census`) | `fcc_geocode_block` |

---

## Config

| Env Var | Required | Description |
|:--------|:---------|:------------|
| `FCC_BDC_USERNAME` | Optional | FCC account email for BDC API. Without both parsed credentials, `fcc_list_downloads` is hidden from MCP discovery and filing periods returns Form 477 dates only. |
| `FCC_BDC_HASH_VALUE` | Optional | API token hash from broadbandmap.fcc.gov "Manage API Access" page. Paired with `FCC_BDC_USERNAME`. |
| `FCC_OPENDATA_APP_TOKEN` | Optional | Socrata app token. Increases rate limits; not required for functionality. |
| `FCC_MIRROR_ENABLED` | Optional | Serve covered June 2021 Form 477 data from local SQLite. Defaults to `false`. |
| `FCC_MIRROR_PATH` | Optional | Directory for the SQLite mirror. Defaults to `data/fcc-mirror`. |

---

## Implementation Order

1. Config and server setup
2. `GeoApiService` — single endpoint, no auth, validates the service pattern
3. `fcc_geocode_block` — validates the geo service
4. `OpenDataService` — Socrata client with dataset ID constants and retry logic
5. `fcc_get_coverage_summary` — single-geography area table query
6. `fcc_search_availability` — block-level deployment data query
7. `fcc_search_providers` and `fcc_get_provider` — provider table queries
8. `fcc_compare_areas` — multi-geography summary comparison
9. `fcc_find_underserved` — filtered area table with sorting
10. `BdcApiService` — authenticated BDC client
11. `fcc_list_filing_periods` and `fcc_list_downloads`
12. Resources and prompt

Each step is independently testable.

---

## Tool Detail

`fcc_get_coverage_summary`, `fcc_compare_areas`, `fcc_find_underserved`, `fcc_search_geographies`, and `fcc_get_provider` share `areaFilingDateInput`. The enum accepts the ten Form 477 dates (`2016-12-31`–`2021-06-30`) and defaults to `2021-06-30`. Unsupported dates fail as `invalid_arguments` before any read. For older filings, `dataVintage` is the selected ISO date (or the 4-digit filing year in `fcc_search_geographies`). The latest filing retains `June 2021 (latest Form 477 snapshot served here)`. A `vintageNotice` accompanies filings before December 2020 (and multi-filing coverage histories) in both response surfaces, including empty rankings; `fcc_get_provider` emits a provider-scoped `vintageNotice`.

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

### `fcc_search_availability`

**Input schema:**
```ts
{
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
- `block_not_found` (`NotFound`): No providers in the dataset for any queried census block when unfiltered. Filtered zero-match queries and multi-block calls where some blocks have no filings return a `notice` distinguishing unfiled blocks from filtered-out offerings.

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

**Paging:** the full mirror drains matching provider dimension rows in bounded, stable `combo` order before deduplicating, sorting companies by `hoconum`, and slicing the requested page. Only returned companies need footprint resolution. Live search retains its unordered 1,000-row identity window; continuation covers that sample only, with no cross-request stability guarantee. `nextOffset` is absent on the last page, and exhausted-page guidance differs from a filter set matching no companies. Unknown USPS state/territory codes fail as `unknown_state` before querying; state membership comes from the shared state/FIPS source.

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

Each Form 477 row carries `areaCoverageAvailable`, derived from `AREA_TABLE_BY_DATE` — the same ten filing dates (`2016-12-31`–`2021-06-30`) supported across both the three area tools and `fcc_get_provider`. BDC rows carry the FCC's date and data type together. A single date can appear under both availability and challenge.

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
| Fixed Broadband Deployment | `jdr4-3q4p` (Jun 2021) + `DEPLOYMENT_TABLE_BY_DATE` in `src/services/open-data/area-filing-periods.ts` | Block-level: provider × block × technology × speed. June 2021 powers `fcc_search_availability` and `fcc_search_providers`; all ten filing tables supply `hoconum` → name lookups for `fcc_get_provider`. | Jun 2021 (10 filings for provider names) |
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

### "What broadband is available at this address?"

| # | Tool | Purpose |
|:--|:-----|:--------|
| 1 | `fcc_geocode_block` | Convert address coordinates → 15-digit 2010 census block FIPS (and `boundaryBlocks` when on a block boundary) |
| 2 | `fcc_search_availability` | Query providers for that census block (or all `boundaryBlocks` in one call) |
| 3 | `fcc_get_coverage_summary` | Get county-level context (how does this area compare to its peers?) |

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
| 3 | `fcc_search_providers` | Which ISPs operate in those counties? |

---

## Design Decisions

**Geography discovery and names stay live and vintage-bound.** `fcc_search_geographies` queries all six non-national types in `v5vt-e7vw` with text `year='<filing year>'` (derived from `as_of_date`, default `'2021'`, with no cross-year fallback) and `contains(unaccent(upper(name)), ...)` using `foldSearchName` (folding case, accents, curly quotes, dash variants, and repeated whitespace while escaping `\`, `%`, `_`, and `'`, and never expanding abbreviations), grouping by type/GEOID/name and ordering by name/type/GEOID. `fcc_search_providers` (live + mirror) and `fcc_list_downloads` share `foldSearchName`. Area-tool single and batch name reads use the selected filing year and keep best-effort results when a name is unavailable. The mirror lacks the year column, so even locally served June 2021 statistics use live names. One extra discovery row determines continuation without a count query. Distinct named matches survive; no state filter is exposed because CBSA codes and name suffixes cannot establish exhaustive state membership.

**National identity is local.** `getGeographyName('nation', ...)` returns `United States` before any mirror or network read because the lookup has no nation row. Coverage and the geography resource retain the Area Table's required `id='0'`; non-national names remain optional and fail-soft.

**Tool prefix: `fcc_` not `fcc_broadband_`.** The server name `fcc-broadband-mcp-server` implies the prefix is `fcc_broadband_`, but that makes every tool name 17+ characters before the verb-noun pair. The server's context makes "broadband" implicit — `fcc_get_coverage_summary` is clearer than `fcc_broadband_get_coverage_summary`. Short, clear prefixes reduce cognitive load in tool-selection contexts.

**Auth-optional design.** Startup loads configuration before deciding whether to advertise `fcc_list_downloads`. Both parsed BDC credentials enable it; otherwise a disabled landing card explains setup while MCP clients receive the usable tools. Filing periods still returns Form 477 dates, and its guidance reflects the same parsed configuration. Most analysis uses public Socrata data; the credentialed BDC API serves bulk-download discovery.

**Form 477 vs. BDC.** The Form 477 datasets (2015–2021) are queryable row-by-row via Socrata. The post-2022 BDC data is only accessible via bulk CSV downloads from the authenticated API — not row-level queries. The server wraps what's queryable at the row level. A future enhancement could pre-load and index BDC CSVs into a local DuckDB instance; this design scopes to the API-accessible layer and notes the data ceiling clearly.

**Area Table aggregation for equity analysis.** Each filing has a geography-level table with population-by-provider-count breakdowns. Selecting a single table per request preserves a consistent filing and avoids aggregating deployment rows across millions of blocks. The published series has a discontinuity at December 2020, so earlier results carry a caveat about interpreting changes across that boundary.

**The SQLite mirror covers the June 2021 snapshot.** Block reads and state-scoped area reads use local data for covered states. Provider search, June 2021 provider profiles, and June 2021 area reads for CBSA, tribal areas, and the nation require the full-corpus marker. Earlier Area Tables and historical provider profiles use FCC Open Data. Ingest derives the provider dimension from deployment pages. `mirror:verify` labels it derived and checks its row count and integrity, with the state roster and full-corpus marker reported separately.

**Legacy provider metadata fills on read.** Live deployment reads and new ingests preserve `frn` and `dbaname`. An additive migration keeps existing rows. When an availability query reads legacy offerings with missing metadata, it looks up their stored Socrata row IDs and persists confirmed values or source blanks. A transient lookup failure leaves the local offerings available with a notice and the missing metadata retryable. Caller cancellation interrupts the lookup.

**No address → availability in one call.** The FCC broadband map web UI offers address lookup, but that endpoint requires session auth (confirmed: 401 with credentials, 405 without for all tested paths). The correct programmatic path is: geocode coordinates → census block FIPS → query deployment table. The `fcc_geocode_block` tool handles step one.

**County provider rosters use census blocks.** The first five digits of a 2010 block GEOID identify its county. County and market selectors constrain the same deployment row as the name, state and technology selectors. A match establishes that the company filed service somewhere in that county. National state and technology footprints retain their original scope.

**Provider names come from the deployment table, one hoconum at a time.** The provider lookup dataset (`awrw-t4m8`) contains only bounding box coordinates, and the provider summary table (`yd9y-6jqe`) has no name column at all — `jdr4-3q4p` is the only source. It offers no shape that returns many names in one pass: `$group` over it is bounded by how many rows match before grouping rather than by the key list (measured 2026-08-13 — 5.2s for a 25-key `hoconum IN (…)`, 44s for one large carrier), and an ungrouped `hoconum IN (…)` window fills with whichever company has the most block rows. So `hoconum` → name resolution is a `$where=hoconum='<id>'&$limit=1` point query per company, indexed and sub-second, run a few at a time. The `fcc-broadband://providers/list/{offset}` resource enumerates from `yd9y-6jqe` and decorates each page this way; `fcc_get_provider` uses the same point query for its one name.

**Provider search reads a window, not an aggregate.** `fcc_search_providers` cannot group the deployment table either — the same bound applies, and an interior substring search on `holdingcompanyname` cannot use an index, so no filter combination keeps a grouped search inside the 30s budget. It instead reads a bounded window of raw matching rows (unordered, since `$order` sorts the whole match before the window is taken and collapses the page onto one company) and deduplicates by `hoconum` server-side. Window size is the whole design: cost tracks how far Socrata scans to collect `$limit` matching rows, so a wide window buys sample breadth on common names and pays for it on the rare ones — measured 2026-08-13, 20,000 rows answered `'%Tele%'` in 1.5s but took 44s for one small carrier's full name and 42s for a name matching nothing, both of which are exactly what a caller resolving a name to a `hoconum` types. At 1,000 rows every measured shape lands in 0.2–7s. The result is a sample: `scanTruncated` says so, and no match total is reported while it is true, because computing one needs the grouping that does not work. Deployment rows are per census block, so a match of almost any size fills the window — narrowing the filters raises the share of matches the sample surfaces but never makes it complete. The local Form 477 mirror's FTS5 index over the holding-company name is the only complete path.

**The window decides which companies match; nothing else about them.** Block-level rows sample a large carrier's blocks far more thinly than its states or technologies, so aggregating a window into a per-provider footprint understates it: measured 2026-08-13, a 1,000-row window shows Comcast (`hoconum` 130317) in 3 of the 5 technology codes and 37 of the 49 states it actually filed. `fcc_search_providers` therefore takes only `hoconum` and a name off the window and resolves each returned company's footprint separately, with `$select=stateabbr,techcode&$where=hoconum='<id>'&$group=stateabbr,techcode`. That group is indexed on the point filter and stays near a second even on the largest carriers, where the same group under an `IN (…)` key list is not — 32s for two large carriers against 3.4s for the same two one at a time, the same asymmetry the name lookups hit — so the resolution fans point queries out twelve at a time rather than batching them. Cost is one lookup per provider returned: measured over fresh companies at that concurrency, 4.4s for 50 and 8.4s for 200 on a typical mix, 13.9s for a page of 50 drawn entirely from the largest carriers. What comes back is each company's whole national footprint, never narrowed to the search's own `state` or `tech_filter` — the filters choose which companies come back, not what is true of them. So the sample is of *which* companies appear, and every company that appears is complete; the `scanTruncated` notice says both. The one field still read off the window is `holdingCompanyName`, because a `hoconum` can carry more than one filed name (130317 files as both Comcast Corporation and Midcontinent Communications) and the name on the matched rows is the one that answers a name search; its description says so.

**Filters select filings; the footprint describes the company.** `name_search`, `state`, `county_fips`, `market`, and `tech_filter` all go into one `$where` against the deployment table, so they are evaluated together against the full corpus — not against the window, which is drawn from rows that already satisfy them. That conjunction is the right semantic for the pair that matters: `state=WA` with `tech_filter=[50]` returns companies that filed fiber *in Washington*, where a company-level AND would also return one with fiber in Texas and DSL in Washington. It is surprising in one combination, though, and the multi-name `hoconum` is why: every techcode-40 row under 130317 is filed as Midcontinent Communications, so `name_search=Comcast` with `tech_filter=[40]` matches no row and returns nothing, while the same company's resolved `techCodes` list 40 (verified live 2026-08-13). Filtering was left row-level — moving `state` and `tech_filter` onto the resolved footprint would make an unnamed state search draw its window from the whole unfiltered table, trading a real sampling loss for a narrow gain — and the gap is closed by disclosure instead: the two filter descriptions say the filters meet on a single filing, and an empty result from a name paired with either one says so again and points the caller at searching the name alone and reading the footprint off the result.

**`fcc_list_downloads` returns file manifests, not file contents.** BDC availability files are large zipped CSVs — not suitable for inline API response. The tool returns download URLs so callers can retrieve files with their preferred tooling. This is consistent with the BDC API's design: it's a bulk data distribution system, not a query API.

---

## Known Limitations

- **June 2021 is the latest directly queryable filing.** Historical Area Table and provider-profile queries reach back to December 2016. The authenticated BDC API provides bulk file manifests from June 2022 onward. Use historical coverage aggregates for screening and seek current location-level data for service or eligibility decisions.
- **Census block granularity in Form 477.** Coverage is reported at the census block level. A provider reporting a block as "served" may not serve every address within it — over-reporting is a known Form 477 methodology limitation that BDC's location-level Fabric was designed to address.
- **No mobile broadband in Form 477 Open Data.** The FCC Open Data portal has only fixed broadband deployment from Form 477. Mobile coverage (4G/5G by H3 hexagon) is BDC-only and requires auth.
- **No address-level queries via public API.** Programmatic address → provider lookup requires geocode → census block → deployment table. The FCC's direct address lookup endpoint requires session auth not supported by the public API token system.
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

**Important:** Socrata returns all numeric fields as strings. Parse `has_0`, `has_1`, `has_2`, `has_3more`, `maxaddown`, `maxadup` as integers.

### FCC Geo API

`GET https://geo.fcc.gov/api/census/block/find?latitude={lat}&longitude={lon}&censusYear=2010&showall=true&format=json`

Returns: `Block.FIPS` (15-digit census block), optional `Block.intersection` (`FIPF`/`FIPS`, exposed as `boundaryBlocks` when two or more distinct blocks intersect the coordinate, with `blockFips` first), `County.FIPS`, `County.name`, `State.FIPS`, `State.code`, `State.name`

HTTP 400 bodies with `statusMessage.severity` of `FATAL` or `ERROR` and nonblank string `code` and `routine` fields are backend faults: retry them, then report `geo_backend_unavailable` (`ServiceUnavailable`) with retry-later guidance. Other HTTP 400 responses remain `InvalidParams`, so genuine parameter errors do not retry. Retries share a 35-second deadline covering headers and body reads (`geo_timeout`, retryable); HTML responses fail as `ServiceUnavailable`, and invalid JSON fails as non-retryable `SerializationError`.

No auth required. No documented rate limit.

`censusYear` is pinned to 2010. The API defaults to 2020, but the deployment table (`jdr4-3q4p`) is keyed by 2010 blocks — an unpinned request returns a well-formed block ID that matches no deployment row, so the geocode → availability chain fails with `block_not_found`.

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
