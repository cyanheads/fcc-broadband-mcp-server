/**
 * @fileoverview Defines and applies the configured policy for FCC page-size requests.
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import { createCounter } from '@cyanheads/mcp-ts-core/utils';
import { getClampLimits } from '@/config/server-config.js';

const clampLimits = getClampLimits();
const clamps = createCounter(
  'fcc.page_limit.clamps',
  'Page requests served at the tool limit',
  '{request}',
);

/** Advertises the limit and records each over-cap request exactly once when applied. */
export function pageLimit(toolName: string, cap: number, defaultLimit: number) {
  const positiveInteger = z.int().min(1);
  const input = (clampLimits ? positiveInteger : positiveInteger.max(cap))
    .default(defaultLimit)
    .describe(
      `Requested results per page, default ${defaultLimit}. ${clampLimits ? `Requests above ${cap} are served at ${cap}.` : `Maximum ${cap}.`}`,
    );

  return {
    input,
    apply(requested: number, ctx: Context) {
      if (requested <= cap) return { limit: requested };

      ctx.log.info('Page limit clamped', {
        tool: toolName,
        requestedLimit: requested,
        pageLimit: cap,
      });
      clamps.add(1, { tool: toolName });
      return {
        limit: cap,
        notice: `Requested limit ${requested} exceeds the page cap of ${cap}; applied limit ${cap}.`,
      };
    },
  };
}
