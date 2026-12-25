/**
 * @fileoverview Unit tests for blankAsUnset / blankOrEmptyArrayAsUnset and JSON Schema preservation.
 * @module tests/tools/blank-as-unset.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { validateDefinitions } from '@cyanheads/mcp-ts-core/linter';
import { describe, expect, it } from 'vitest';
import { blankAsUnset, blankOrEmptyArrayAsUnset } from '@/mcp-server/tools/blank-as-unset.js';
import { compareAreasTool } from '@/mcp-server/tools/definitions/compare-areas.tool.js';
import { findUnderservedTool } from '@/mcp-server/tools/definitions/find-underserved.tool.js';
import { getCoverageSummaryTool } from '@/mcp-server/tools/definitions/get-coverage-summary.tool.js';
import { getProviderTool } from '@/mcp-server/tools/definitions/get-provider.tool.js';
import { listDownloadsTool } from '@/mcp-server/tools/definitions/list-downloads.tool.js';
import { searchGeographiesTool } from '@/mcp-server/tools/definitions/search-geographies.tool.js';
import { searchProvidersTool } from '@/mcp-server/tools/definitions/search-providers.tool.js';

describe('blankAsUnset', () => {
  it('maps empty string to undefined on optional schemas while rejecting whitespace-only', () => {
    const schema = z.object({
      state: blankAsUnset(
        z
          .string()
          .regex(/^[A-Za-z]{2}$/)
          .optional(),
        'Two-letter state code.',
      ),
    });

    expect(schema.parse({ state: '' })).toEqual({ state: undefined });
    expect(schema.parse({})).toEqual({});
    expect(schema.parse({ state: 'mt' })).toEqual({ state: 'mt' });
    expect(schema.safeParse({ state: '   ' }).success).toBe(false);
    expect(schema.safeParse({ state: 'USA' }).success).toBe(false);
  });

  it('resolves empty string to inner .default() and preserves default in input JSON Schema', () => {
    const schema = z.object({
      speed_down: blankAsUnset(z.enum(['25', '100']).default('25'), 'Download speed threshold.'),
    });

    expect(schema.parse({ speed_down: '' })).toEqual({ speed_down: '25' });
    expect(schema.parse({})).toEqual({ speed_down: '25' });
    expect(schema.parse({ speed_down: '100' })).toEqual({ speed_down: '100' });
    expect(schema.safeParse({ speed_down: '   ' }).success).toBe(false);

    const jsonSchema = z.toJSONSchema(schema, { io: 'input' }) as {
      properties: Record<string, Record<string, unknown>>;
      required?: string[];
    };
    expect(jsonSchema.required).toBeUndefined();
    expect(jsonSchema.properties.speed_down).toEqual({
      description: 'Download speed threshold.',
      default: '25',
      type: 'string',
      enum: ['25', '100'],
    });
  });

  it('omits "" union branches from advertised JSON Schema', () => {
    const wrapped = z.object({
      market: blankAsUnset(z.enum(['consumer', 'business']).optional(), 'Market filter.'),
    });
    const plain = z.object({
      market: z.enum(['consumer', 'business']).optional().describe('Market filter.'),
    });

    expect(z.toJSONSchema(wrapped, { io: 'input' })).toEqual(
      z.toJSONSchema(plain, { io: 'input' }),
    );
  });
});

describe('blankOrEmptyArrayAsUnset', () => {
  it('maps "" and [] to undefined while still rejecting single-element arrays', () => {
    const schema = z.object({
      geography_ids: blankOrEmptyArrayAsUnset(
        z.array(z.string()).min(2).optional(),
        'GEOIDs to compare.',
      ),
    });

    expect(schema.parse({ geography_ids: '' })).toEqual({ geography_ids: undefined });
    expect(schema.parse({ geography_ids: [] })).toEqual({ geography_ids: undefined });
    expect(schema.parse({ geography_ids: ['53', '06'] })).toEqual({ geography_ids: ['53', '06'] });
    expect(schema.safeParse({ geography_ids: ['53'] }).success).toBe(false);
    expect(schema.safeParse({ geography_ids: '   ' }).success).toBe(false);

    const plain = z.object({
      geography_ids: z.array(z.string()).min(2).optional().describe('GEOIDs to compare.'),
    });
    expect(z.toJSONSchema(schema, { io: 'input' })).toEqual(z.toJSONSchema(plain, { io: 'input' }));
  });
});

describe('touched tool definitions lint cleanly', () => {
  it('passes validateDefinitions with zero errors or warnings for all touched tools', () => {
    const report = validateDefinitions({
      tools: [
        findUnderservedTool,
        searchProvidersTool,
        getCoverageSummaryTool,
        getProviderTool,
        compareAreasTool,
        listDownloadsTool,
        searchGeographiesTool,
      ],
    });
    expect(report.passed).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
  });
});
