/**
 * @fileoverview One deadline for all FCC reads in a tool or resource call.
 * @module services/fcc-deadline
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import type { McpError } from '@cyanheads/mcp-ts-core/errors';

/** Dispose on every exit to stop outstanding sibling reads. Keep ctx.signal for caller cancellation. */
export function fccDeadline(ctx: Context, timeout: () => McpError): Context & Disposable {
  ctx.signal.throwIfAborted();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(timeout()), 48_000);
  return {
    ...ctx,
    signal: AbortSignal.any([ctx.signal, controller.signal]),
    [Symbol.dispose]() {
      clearTimeout(timer);
      controller.abort();
    },
  };
}
