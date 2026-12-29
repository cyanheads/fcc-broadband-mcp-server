/**
 * @fileoverview FCC page limits in the default clamping and strict schema modes.
 */
import { z } from '@cyanheads/mcp-ts-core';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

const requests = [
  ['find-underserved', 'findUnderservedTool', {}, 1000],
  ['search-geographies', 'searchGeographiesTool', { name: 'county' }, 12_500],
  ['search-providers', 'searchProvidersTool', {}, 200],
  [
    'get-current-availability',
    'getCurrentAvailabilityTool',
    { geography_type: 'county', geography_id: '54103' },
    200,
  ],
  ['list-downloads', 'listDownloadsTool', { as_of_date: '2024-06-30' }, 2200],
] as const;

const { increment } = vi.hoisted(() => ({ increment: vi.fn() }));

vi.mock('@cyanheads/mcp-ts-core/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cyanheads/mcp-ts-core/utils')>()),
  createCounter: () => ({ add: increment }),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('FCC tool page-limit modes', () => {
  it.each(requests)('%s accepts an over-cap request in clamp mode', async (file, key, input) => {
    vi.stubEnv('FCC_CLAMP_LIMITS', 'true');
    const definitions = await import(`../../src/mcp-server/tools/definitions/${file}.tool.ts`);
    expect(definitions[key].input.safeParse({ ...input, limit: 100_000 }).success).toBe(true);
  });

  it.each(requests)('%s advertises and enforces the strict cap', async (file, key, input, cap) => {
    vi.stubEnv('FCC_CLAMP_LIMITS', 'false');
    const definitions = await import(`../../src/mcp-server/tools/definitions/${file}.tool.ts`);
    const { input: schema } = definitions[key];
    expect(z.toJSONSchema(schema)).toMatchObject({ properties: { limit: { maximum: cap } } });
    expect(schema.safeParse({ ...input, limit: cap }).success).toBe(true);
    expect(schema.safeParse({ ...input, limit: cap + 1 }).success).toBe(false);
  });

  it('logs and counts one clamp per application and ignores requests within the cap', async () => {
    vi.stubEnv('FCC_CLAMP_LIMITS', 'true');
    const { pageLimit } = await import('@/mcp-server/tools/page-limit.js');
    const log = vi.fn();
    const ctx = createMockContext();
    const context = { ...ctx, log: { ...ctx.log, info: log } };
    const page = pageLimit('fcc_test', 200, 50);

    expect(page.apply(200, context)).toEqual({ limit: 200 });
    expect(page.apply(201, context)).toEqual({
      limit: 200,
      notice: 'Requested limit 201 exceeds the page cap of 200; applied limit 200.',
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('Page limit clamped', {
      tool: 'fcc_test',
      requestedLimit: 201,
      pageLimit: 200,
    });
    expect(increment).toHaveBeenCalledTimes(1);
    expect(increment).toHaveBeenCalledWith(1, { tool: 'fcc_test' });
  });
});
