/**
 * @fileoverview FCC ISP search by filed name, geography, technology and market.
 * @module mcp-server/tools/definitions/search-providers.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { FORM477_SNAPSHOT_LABEL } from '@/services/open-data/area-filing-periods.js';
import { STATE_ABBR_TO_FIPS } from '@/services/open-data/mirror/state-fips.js';
import { getOpenDataService } from '@/services/open-data/open-data-service.js';
import { TECH_CODES } from '@/services/open-data/types.js';
import { blankAsUnset } from '../blank-as-unset.js';
import { pageLimit } from '../page-limit.js';

const TOOL_NAME = 'fcc_search_providers';
// Live pages resolve one national footprint per returned company within a shared 30 s deadline.
const page = pageLimit(TOOL_NAME, 200, 50);

export const searchProvidersTool = tool(TOOL_NAME, {
  title: 'Search Broadband Providers',
  description:
    'Searches for ISPs by holding company name, state, county, technology and consumer or business market. ' +
    'Returns a deduplicated list of matching providers with hoconum identifiers for follow-up calls to fcc_get_provider. ' +
    'Answers "which ISPs serve Washington with fiber?" and "find all Comcast entities." ' +
    'A county match means the provider filed at least one matching block in the county. ' +
    'Against the live FCC API the search reads a bounded window of deployment rows to find which holding companies match, so when scanTruncated comes back true the providers are a sample of the matches rather than every one of them and no true match count is available; a narrower filter raises the share of matches the sample surfaces but cannot make it complete, and only a deployment running the local Form 477 mirror returns every match. ' +
    'The sample is of which companies come back — every company that does carries its complete national footprint, since statesServed and techCodes are resolved per company rather than read off the window, at the cost of one lookup per provider returned. ' +
    'Data is from FCC Form 477 (as of June 2021). Follow nextOffset with the same filters until it is absent.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    name_search: z
      .string()
      .optional()
      .describe(
        'Literal fragment of a filed holding company name (e.g., "mcast", "AT&T", or "_"). Matching ignores case, accents, curly quotes, dash variants, and repeated whitespace; percent signs and underscores are literal characters, and abbreviations are not expanded ("Saint Louis" does not match "St. Louis"). Blank or omitted searches every name.',
      ),
    state: blankAsUnset(
      z
        .string()
        .regex(/^[A-Za-z]{2}$/)
        .optional(),
      '2-letter state abbreviation (e.g., "WA") to limit results to providers serving that state. Matches individual deployment filings, so every filter given must hold on one filing together — a provider is returned for state="WA" with tech_filter=["50"] only if it filed fiber in Washington, not if it filed fiber elsewhere and something else in Washington.',
    ),
    county_fips: blankAsUnset(
      z
        .string()
        .regex(/^\d{5}$/)
        .optional(),
      'Five-digit county FIPS GEOID from fcc_search_geographies, including leading zeros. When state is also set, its code must match the county prefix.',
    ),
    market: blankAsUnset(
      z.enum(['consumer', 'business']).optional(),
      'Require a filing offering consumer or business service. Omit to include both markets.',
    ),
    tech_filter: z
      .array(z.enum(TECH_CODES))
      .optional()
      .describe(
        'Technology codes to filter, from the complete Form 477 taxonomy: 0=All other, 10=Asymmetric xDSL, 11=ADSL2, 12=VDSL, 20=Symmetric xDSL, 30=Other copper wireline, 40=Cable modem, 41=Cable modem DOCSIS 1/1.1/2.0, 42=Cable modem DOCSIS 3.0, 43=Cable modem DOCSIS 3.1, 50=Fiber to the end user, 60=Satellite, 70=Terrestrial fixed wireless, 90=Electric power line. Omit for all technologies. Matches individual deployment filings like state does, so pairing this with name_search narrows to filings made under the matched name — a holding company that files some technologies under an acquired brand name can come back empty here while its techCodes list the technology. To ask what one company deploys, search the name alone and read techCodes off the result.',
      ),
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe(
        'Number of sorted distinct providers to skip. Live continuation covers the sampled set only; samples may differ between calls.',
      ),
    limit: page.input,
  }),

  output: z.object({
    offset: z.number().describe('Number of sorted providers skipped.'),
    nextOffset: z
      .number()
      .optional()
      .describe('Next offset when another page remains in the computed match set.'),
    providers: z
      .array(
        z
          .object({
            hoconum: z
              .string()
              .describe(
                'Holding company number — use with fcc_get_provider for a national profile.',
              ),
            holdingCompanyName: z
              .string()
              .describe(
                'Holding company name as filed on the deployment rows this search matched. One holding company number can carry more than one name in Form 477 — an acquired brand still filing under the parent number — and this is the name the matched rows carry, not necessarily every name filed under the number.',
              ),
            statesServed: z
              .array(z.string().describe('State abbreviation (e.g., "WA").'))
              .describe(
                'Every state, district, and territory this holding company filed deployments in nationally — its complete footprint, resolved per company. Not narrowed by the state filter, and complete even when the provider list is a sample.',
              ),
            techCodes: z
              .array(z.string().describe('FCC technology code (e.g., "50" = fiber).'))
              .describe(
                'Every technology code this holding company deployed nationally — its complete set, resolved per company. Not narrowed by tech_filter, and complete even when the provider list is a sample. Drawn from block-level deployment filings, so it can exceed the technologies fcc_get_provider reports, which counts only those with reported covered population.',
              ),
          })
          .describe('A deduplicated ISP holding company entry.'),
      )
      .describe('Matching providers, deduplicated by holding company.'),
    totalFound: z
      .number()
      .describe(
        'Providers in this response. Not the number matching the query — that is totalCount, and it is only knowable when the scan read every matching row.',
      ),
    dataVintage: z.string().describe('Data vintage — Form 477 data as of June 2021.'),
  }),

  // Agent-facing success-path context: sample and truncation disclosure, applied filter echo, and empty-result notice.
  enrichment: {
    totalCount: z
      .number()
      .optional()
      .describe(
        'Distinct providers matching the query, before the limit. Present only when the scan read every matching row — absent when scanTruncated is true, because the true match count is then unknown.',
      ),
    truncated: z
      .boolean()
      .optional()
      .describe(
        'True when results were capped at the limit and more providers may exist. Absent when not capped.',
      ),
    shown: z.number().optional().describe('Number of providers returned. Present when capped.'),
    cap: z.number().optional().describe('The limit that was applied. Present when capped.'),
    scanTruncated: z
      .boolean()
      .optional()
      .describe(
        'True when the upstream row scan stopped at its ceiling before reaching the end of the matching data, so the providers returned are a sample of the matches rather than the complete set. Bounds which companies came back, not what each one reports — statesServed and techCodes are resolved per company and stay complete. Absent when the scan read every matching row.',
      ),
    scanRowCap: z
      .number()
      .optional()
      .describe(
        'Raw upstream row ceiling that bound the scan. Present only when scanTruncated is true.',
      ),
    appliedFilters: z
      .object({
        nameSearch: z
          .string()
          .optional()
          .describe('Name fragment searched. Absent when no name search was used.'),
        state: z
          .string()
          .optional()
          .describe('State filter applied. Absent for nationwide searches.'),
        countyFips: z.string().optional().describe('County FIPS GEOID filter applied.'),
        market: z
          .enum(['consumer', 'business'])
          .optional()
          .describe('Filing market filter applied.'),
        techFilter: z
          .array(z.string())
          .optional()
          .describe('Technology code filter applied. Absent when no tech filter was used.'),
      })
      .describe('Filters applied to this query.'),
    notice: z
      .string()
      .optional()
      .describe(
        'Page-size adjustment, continuation guidance, live sample disclosure, or guidance when nothing matched. Absent when none applies.',
      ),
  },

  /*
   * `format()` renders the domain output only — the framework mirrors this
   * block's fields into `content[]` afterwards, and that trailer is the sole
   * path by which a `content[]`-only client learns the provider list was capped
   * or that the upstream scan returned a sample. Left unconfigured each field
   * renders under its raw declared key (`**scanRowCap:** 1000`), which reads
   * as debug output next to the prose notice.
   */
  enrichmentTrailer: {
    truncated: { label: 'List truncated' },
    shown: { label: 'Providers shown' },
    cap: { label: 'Limit applied' },
    scanTruncated: { label: 'Upstream scan truncated' },
    scanRowCap: {
      // Only rendered when populated, which happens only alongside scanTruncated.
      render: (rowCap) => `**Scan row ceiling:** ${Number(rowCap).toLocaleString()}`,
    },
    appliedFilters: {
      render: (filters) => {
        const lines: string[] = [];
        if (filters.nameSearch) lines.push(`- **Name search:** "${filters.nameSearch}"`);
        if (filters.state) lines.push(`- **State:** ${filters.state}`);
        if (filters.countyFips) lines.push(`- **County FIPS:** ${filters.countyFips}`);
        if (filters.market) lines.push(`- **Market:** ${filters.market}`);
        if (filters.techFilter?.length)
          lines.push(`- **Tech filter:** ${filters.techFilter.join(', ')}`);
        return lines.length > 0
          ? `**Applied Filters:**\n${lines.join('\n')}`
          : '**Applied Filters:** none';
      },
    },
  },

  /*
   * A search matching nothing is a successful empty result carrying a notice,
   * not a failure, so no not-found reason is declared.
   */
  errors: [
    {
      reason: 'unknown_state',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The state input is not a USPS state or territory abbreviation.',
      recovery:
        'Use a USPS state or territory abbreviation such as WA or PR, or omit state to search nationwide.',
    },
    {
      reason: 'county_state_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The county FIPS prefix does not match the given state.',
      recovery: 'Omit state or select the state matching the county FIPS prefix.',
    },
    {
      reason: 'live_search_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: false,
      thrownBy: 'service',
      when: 'A live FCC Open Data provider search exceeded its 30-second budget, on either the bounded windowed read or one of the per-provider footprint lookups; both are shapes that answer in seconds or not at all, so a retry reaches the same result.',
      recovery:
        'FCC Open Data is not serving this search right now; try again later. Operators can enable the local Form 477 mirror (FCC_MIRROR_ENABLED=true) to search holding-company names locally.',
    },
  ],

  async handler(input, ctx) {
    const state = input.state?.toUpperCase();
    const stateFips = state && STATE_ABBR_TO_FIPS.get(state);
    if (state !== undefined && !stateFips) {
      throw ctx.fail('unknown_state', `"${state}" is not a USPS state or territory abbreviation.`);
    }
    if (stateFips && input.county_fips && !input.county_fips.startsWith(stateFips)) {
      throw ctx.fail(
        'county_state_mismatch',
        `County FIPS "${input.county_fips}" is outside state "${state}".`,
      );
    }
    const nameSearch = input.name_search?.trim() ? input.name_search : undefined;
    const { limit, notice: clampNotice } = page.apply(input.limit, ctx);
    ctx.log.info('fcc_search_providers', {
      nameSearch,
      state,
      countyFips: input.county_fips,
      market: input.market,
      techFilter: input.tech_filter,
    });

    const service = getOpenDataService();
    const search = await service.searchProviders(
      {
        ...(nameSearch && { nameSearch }),
        ...(state !== undefined && { state }),
        ...(input.county_fips && { countyFips: input.county_fips }),
        ...(input.market && { market: input.market }),
        ...(input.tech_filter?.length && { techCodes: input.tech_filter }),
        limit,
        offset: input.offset,
      },
      ctx,
    );
    const { providers } = search;

    ctx.log.info('fcc_search_providers succeeded', {
      count: providers.length,
      matched: search.matched,
      scanTruncated: search.scanTruncated,
    });

    const appliedFilters = {
      ...(nameSearch && { nameSearch }),
      ...(state !== undefined && { state }),
      ...(input.county_fips && { countyFips: input.county_fips }),
      ...(input.market && { market: input.market }),
      ...(input.tech_filter?.length && { techFilter: input.tech_filter }),
    };
    ctx.enrich({
      appliedFilters,
      ...(search.scanTruncated && { scanTruncated: true, scanRowCap: search.scanRowCap }),
    });
    // A count taken from a partial scan is not the match count, so only a scan
    // that reached the end of the match reports one.
    if (!search.scanTruncated) {
      ctx.enrich.total(search.matched);
    }

    /*
     * Every notice source lands in the single `notice` field (ctx.enrich.truncated
     * routes through it too, last-wins), so compose one string and emit it once.
     */
    const notices = clampNotice ? [clampNotice] : [];
    if (input.county_fips) {
      notices.push(
        'County results show providers that filed at least one matching block in the county. Countywide or address-level coverage requires separate evidence.',
      );
    }
    const nextOffset =
      providers.length > 0 && input.offset + providers.length < search.matched
        ? input.offset + providers.length
        : undefined;
    const listTruncated = nextOffset !== undefined;
    if (listTruncated) {
      notices.push(
        `Showing ${providers.length} of the ${search.matched} providers this search found. Continue with offset=${nextOffset} and the same filters.`,
      );
    }
    if (search.scanTruncated) {
      notices.push(
        'Continuation covers only this sampled match set; the upstream sample may differ between calls.',
      );
      notices.push(
        `This list of providers is a sample, not the complete set: the search read the first ${search.scanRowCap.toLocaleString()} matching FCC deployment rows to see which holding companies matched, so companies whose rows fall outside that window are missing and the true match count is unknown. FCC deployment data is per census block, so a match of almost any size fills that window and no filter combination makes this result complete — a narrower name, state, or technology filter draws the window from a smaller pool and so surfaces a larger share of the matches, but only the local Form 477 mirror (FCC_MIRROR_ENABLED=true) searches every holding-company name and returns every match. What is missing is companies, not detail: each provider listed above carries its complete national states and technologies, looked up per company rather than read off that window.`,
      );
    }
    if (providers.length === 0 && search.matched > 0) {
      notices.push(
        `This page is exhausted at offset=${input.offset}; ${search.matched} providers were found in the computed match set.`,
      );
    } else if (providers.length === 0) {
      const criteria = [
        nameSearch && `name="${nameSearch}"`,
        state && `state="${state}"`,
        input.county_fips && `county FIPS="${input.county_fips}"`,
        input.market && `market="${input.market}"`,
        input.tech_filter?.length && `tech codes=[${input.tech_filter.join(', ')}]`,
      ]
        .filter(Boolean)
        .join(', ');
      /*
       * A name paired with a state or technology filter is the combination that
       * comes back empty while each part matches on its own, because the filters
       * meet on a single deployment filing and a holding company number can file
       * under more than one name. Naming that beats a generic "remove filters".
       */
      const nameWithFiling =
        nameSearch &&
        (state !== undefined || input.county_fips || input.market || input.tech_filter?.length);
      notices.push(
        criteria
          ? `No providers matched ${criteria}. ${
              nameWithFiling
                ? `Every filter has to hold on one deployment filing together, and a holding company can file some technologies or states under an acquired brand name rather than the one searched — so search name="${nameSearch}" alone and read statesServed and techCodes off the result, which cover the whole company.`
                : 'Try a shorter name fragment or remove filters.'
            }`
          : 'No providers matched. FCC Open Data returned no deployment rows for an unfiltered search.',
      );
    }
    const notice = notices.join(' ');
    if (listTruncated) {
      ctx.enrich.truncated({ shown: providers.length, cap: limit, guidance: notice });
    } else if (notice) {
      ctx.enrich.notice(notice);
    }

    return {
      offset: input.offset,
      ...(nextOffset !== undefined && { nextOffset }),
      providers,
      totalFound: providers.length,
      dataVintage: FORM477_SNAPSHOT_LABEL,
    };
  },

  format: (result) => {
    const lines = [
      `## Broadband Providers`,
      `**Data Vintage:** ${result.dataVintage} | **Returned:** ${result.totalFound}`,
      `**Offset:** ${result.offset}`,
      ...(result.nextOffset !== undefined ? [`**Next offset:** ${result.nextOffset}`] : []),
    ];

    if (result.providers.length === 0) {
      lines.push(
        result.offset > 0
          ? '\nThis page is exhausted.'
          : '\nNo providers matched the search criteria.',
      );
    } else {
      lines.push('');
      for (const p of result.providers) {
        lines.push(`### ${p.holdingCompanyName}`);
        lines.push(`**Hoconum:** ${p.hoconum}`);
        lines.push(`**States:** ${p.statesServed.join(', ') || 'N/A'}`);
        lines.push(`**Technologies:** ${p.techCodes.join(', ') || 'N/A'}`);
        lines.push('');
      }
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
