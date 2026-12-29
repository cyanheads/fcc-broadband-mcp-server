/**
 * @fileoverview Server-specific environment variable configuration for fcc-broadband-mcp-server.
 * @module config/server-config
 */

import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z.object({
  bdcUsername: z
    .string()
    .optional()
    .describe(
      'FCC account email for BDC API. Required for fcc_list_downloads and BDC filing periods.',
    ),
  bdcHashValue: z
    .string()
    .optional()
    .describe('API token hash from broadbandmap.fcc.gov "Manage API Access" page.'),
  opendataAppToken: z
    .string()
    .optional()
    .describe('Socrata app token for FCC Open Data. Increases rate limits; not required.'),
  // Opt-in local SQLite mirror of the frozen Form 477 corpus. Off by default —
  // the packaged provider index and the BDC snapshot are independent of this flag.
  mirrorEnabled: z
    .string()
    .trim()
    .pipe(z.stringbool())
    .default(false)
    .describe(
      'Serve Form 477 queries from a local SQLite mirror when its coverage allows (bootstrap with `bun run mirror:init`). Default: false.',
    ),
  mirrorPath: z
    .string()
    .min(1)
    .default('data/fcc-mirror')
    .describe(
      'Directory for the Form 477 mirror and independent fixed BDC SQLite index. Default: data/fcc-mirror.',
    ),
});

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

/** Page schema policy, read during tool definition construction so tools/list advertises it. */
export function getClampLimits(): boolean {
  return parseEnvConfig(
    z.object({ clampLimits: z.string().trim().pipe(z.stringbool()).default(true) }),
    { clampLimits: 'FCC_CLAMP_LIMITS' },
  ).clampLimits;
}

let _config: ServerConfig | undefined;

export function getServerConfig(): ServerConfig {
  _config ??= parseEnvConfig(ServerConfigSchema, {
    bdcUsername: 'FCC_BDC_USERNAME',
    bdcHashValue: 'FCC_BDC_HASH_VALUE',
    opendataAppToken: 'FCC_OPENDATA_APP_TOKEN',
    mirrorEnabled: 'FCC_MIRROR_ENABLED',
    mirrorPath: 'FCC_MIRROR_PATH',
  });
  return _config;
}
