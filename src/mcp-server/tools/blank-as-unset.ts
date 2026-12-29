/**
 * @fileoverview Zod input preprocessors that map blank optional strings (and empty arrays where appropriate) to unset.
 * @module mcp-server/tools/blank-as-unset
 */

import { z } from '@cyanheads/mcp-ts-core';

/** Only fields wrapped below accept blanks. A blank numeric limit must still fail. */
export const toolInputOptions = { blankAsUnset: false } as const;

/**
 * Maps `""` to `undefined` before parsing so optional string/enum inputs from
 * form clients resolve to `undefined` or their inner `.default()` without
 * altering the advertised JSON Schema.
 *
 * Chain `.default(...)` inside `schema` (never outside this wrapper) so
 * `z.toJSONSchema(..., { io: 'input' })` preserves `"default"`. The description
 * is attached to the outer wrapper so `lint:mcp` sees it.
 */
export function blankAsUnset<T extends z.ZodType>(schema: T, description: string) {
  return z.preprocess((value) => (value === '' ? undefined : value), schema).describe(description);
}

/**
 * Like {@link blankAsUnset}, also mapping an empty array `[]` to `undefined`
 * for optional array inputs that enforce a minimum length when present.
 */
export function blankOrEmptyArrayAsUnset<T extends z.ZodType>(schema: T, description: string) {
  return z
    .preprocess(
      (value) => (value === '' || (Array.isArray(value) && value.length === 0) ? undefined : value),
      schema,
    )
    .describe(description);
}
