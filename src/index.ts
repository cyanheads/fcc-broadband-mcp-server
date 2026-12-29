#!/usr/bin/env node
/**
 * @fileoverview fcc-broadband-mcp-server MCP server entry point.
 * Provides access to FCC broadband availability, coverage analysis, and digital divide data
 * for US geographies and census blocks.
 * @module index
 */

import { createApp, disabledTool } from '@cyanheads/mcp-ts-core';
import { getServerConfig } from './config/server-config.js';
import { allPromptDefinitions } from './mcp-server/prompts/definitions/index.js';
import { allResourceDefinitions } from './mcp-server/resources/definitions/index.js';
import { toolInputOptions } from './mcp-server/tools/blank-as-unset.js';
import { allToolDefinitions } from './mcp-server/tools/definitions/index.js';
import { initBdcApiService } from './services/bdc-api/bdc-api-service.js';
import { closeAvailabilityIndex, openAvailabilityIndex } from './services/current-availability.js';
import { initGeoApiService } from './services/geo-api/geo-api-service.js';
import {
  closeOpenDataService,
  initOpenDataService,
} from './services/open-data/open-data-service.js';

const serverConfig = getServerConfig();
const hasAvailability = await openAvailabilityIndex(serverConfig.mirrorPath);
const hasBdcCredentials = !!(serverConfig.bdcUsername && serverConfig.bdcHashValue);

await createApp({
  name: 'fcc-broadband-mcp-server',
  title: 'fcc-broadband-mcp-server',
  input: toolInputOptions,
  tools: allToolDefinitions.map((definition) => {
    if (definition.name === 'fcc_list_downloads' && !hasBdcCredentials) {
      return disabledTool(definition, {
        reason: 'BDC credentials are not configured in this deployment.',
        hint: 'Set FCC_BDC_USERNAME and FCC_BDC_HASH_VALUE to enable BDC downloads.',
      });
    }
    if (definition.name === 'fcc_get_current_availability' && !hasAvailability) {
      return disabledTool(definition, {
        reason: 'No completed fixed BDC index in this deployment.',
        hint: 'Run bun run bdc:index with DuckDB installed and restart the server.',
      });
    }
    return definition;
  }),
  resources: [...allResourceDefinitions],
  prompts: [...allPromptDefinitions],
  skills: 'skills',
  landing: { requireAuth: false },
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  /*
   * No tool or resource handler calls `ctx.requestInput`, so nothing here needs
   * a session to answer a mid-handler prompt. Declared in source rather than
   * left to a deployment's `MCP_SESSION_MODE`, which still wins when it carries
   * a meaningful value.
   */
  sessionMode: 'stateless',
  /*
   * Cache hints for protocol revision 2026-07-28. The definition arrays are
   * static and nothing mutates them at runtime, and no definition declares an
   * auth scope, so every caller is served the same listing — hence `public`.
   * The domain resources read the closed June 2021 Form 477 dataset, and
   * the skill resources are static, so reads outlive listing cache entries.
   * 2025-era responses are unaffected.
   */
  cacheHints: {
    'tools/list': { ttlMs: 3_600_000, cacheScope: 'public' },
    'prompts/list': { ttlMs: 3_600_000, cacheScope: 'public' },
    'resources/list': { ttlMs: 3_600_000, cacheScope: 'public' },
    'resources/templates/list': { ttlMs: 3_600_000, cacheScope: 'public' },
    'server/discover': { ttlMs: 3_600_000, cacheScope: 'public' },
    'resources/read': { ttlMs: 86_400_000, cacheScope: 'public' },
  },
  instructions: `The three area tools, fcc_search_geographies, fcc_search_availability and fcc_get_provider accept Form 477 filings from December 2016 through June 2021 via as_of_date (default June 2021). Use fcc_list_filing_periods to choose a date and carry it through geography lookups, comparisons, rankings, block searches and provider profiles. Pass include_history=true to fcc_get_coverage_summary for a ten-filing trend. fcc_search_providers covers June 2021 only. For a location, give fcc_geocode_block coordinates or a street address (sent to the Census Bureau). Pass its 2010 blockFips or boundaryBlocks to fcc_search_availability, up to 100 blocks per call. Compare by hoconum and use it for a national fcc_get_provider profile. Area tools default to terrestrial coverage and their 100 Mbps tier means 100/10. ${hasAvailability ? 'Use fcc_get_current_availability for fixed BDC location counts and providers. Query each 2020 block in boundaryBlocks2020 separately or use blockFips2020. Check filingDate and releaseDate. BDC locations and Form 477 population cannot form one trend.' : 'This deployment has no indexed BDC location counts.'} Neither source establishes service at a specific address or funding eligibility. ${hasBdcCredentials ? 'For BDC bulk-file manifests, call fcc_list_filing_periods with include_bdc=true before fcc_list_downloads. The credentialed API allows 10 calls per minute.' : 'BDC bulk-file manifests are unavailable in this deployment.'}`,
  setup(core) {
    initGeoApiService(core.config, core.storage);
    initOpenDataService(core.config, core.storage, serverConfig);
    initBdcApiService(core.config, core.storage, serverConfig);
  },
  teardown() {
    closeAvailabilityIndex();
    return closeOpenDataService();
  },
});
