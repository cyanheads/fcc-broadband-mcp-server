/**
 * @fileoverview Pipeline-seam coverage of the argument path a `tools/call`
 * takes on either side of the `input` schema: the ordered pre-validation stages
 * that run before the parse, and the envelope a rejection comes back in.
 *
 * `strict-inputs.test.ts` asserts the same surface one level down, against the
 * Zod schema alone. That level cannot see a key the pre-validation step drops
 * or rewrites before the parse ever runs, nor the code and text a caller
 * receives — so a stage silently turning off, or a rejection losing its reason,
 * would leave that suite green. Every case here goes through
 * `runToolContract`, which calls the same `parseToolArguments` the production
 * handler factory does.
 * @module tests/tools/input-pipeline.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compareAreasTool } from '@/mcp-server/tools/definitions/compare-areas.tool.js';
import { findUnderservedTool } from '@/mcp-server/tools/definitions/find-underserved.tool.js';
import { getCoverageSummaryTool } from '@/mcp-server/tools/definitions/get-coverage-summary.tool.js';
import { getProviderTool } from '@/mcp-server/tools/definitions/get-provider.tool.js';
import { listDownloadsTool } from '@/mcp-server/tools/definitions/list-downloads.tool.js';
import { searchGeographiesTool } from '@/mcp-server/tools/definitions/search-geographies.tool.js';
import { searchProvidersTool } from '@/mcp-server/tools/definitions/search-providers.tool.js';

const mockGetAreaStatsBatch = vi.fn();
const mockGetAreaStatsByType = vi.fn();
const mockGetAreaSegments = vi.fn();
const mockGetGeographyName = vi.fn();
const mockGetGeographyNames = vi.fn();
const mockGetProviderSummary = vi.fn();
const mockSearchProviders = vi.fn();
const mockSearchGeographies = vi.fn();
const mockListDownloads = vi.fn();

vi.mock('@/services/open-data/open-data-service.js', () => ({
  getOpenDataService: () => ({
    getAreaStatsBatch: mockGetAreaStatsBatch,
    getAreaStatsByType: mockGetAreaStatsByType,
    getAreaSegments: mockGetAreaSegments,
    getGeographyName: mockGetGeographyName,
    getGeographyNames: mockGetGeographyNames,
    getProviderSummary: mockGetProviderSummary,
    searchProviders: mockSearchProviders,
    searchGeographies: mockSearchGeographies,
  }),
}));

vi.mock('@/services/bdc-api/bdc-api-service.js', () => ({
  getBdcApiService: () => ({
    listDownloads: mockListDownloads,
  }),
}));

const MOCK_STATS = [
  {
    id: '53',
    type: 'state',
    tech: 'acfosw',
    speed: '25',
    noCoverage: 100_000,
    oneProvider: 200_000,
    twoProviders: 300_000,
    threeOrMore: 400_000,
    total: 1_000_000,
  },
  {
    id: '06',
    type: 'state',
    tech: 'acfosw',
    speed: '25',
    noCoverage: 50_000,
    oneProvider: 150_000,
    twoProviders: 250_000,
    threeOrMore: 550_000,
    total: 1_000_000,
  },
];

/** The comparison's `geography_ids`, as the caller's canonical spelling. */
const IDS = ['53', '06'];

type ToolResult = {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
};

/** The concatenated text blocks of a result — the `content[]` surface. */
function text(result: ToolResult): string {
  return (result.content ?? [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('');
}

/** The `structuredContent.error` envelope of a failed result. */
function errorEnvelope(result: ToolResult): {
  code?: number;
  message?: string;
  data?: { reason?: string; recovery?: { hint?: string }; retryable?: boolean };
} {
  return (result.structuredContent?.error ?? {}) as ReturnType<typeof errorEnvelope>;
}

/** The compared GEOIDs a successful result ranked, in rank order. */
function rankedIds(result: ToolResult): string[] {
  const areas = (result.structuredContent?.areas ?? []) as Array<{ id: string }>;
  return areas.map((a) => a.id);
}

describe('tool argument pipeline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAreaStatsBatch.mockResolvedValue(MOCK_STATS);
    mockGetAreaStatsByType.mockResolvedValue({
      stats: MOCK_STATS,
      scanTruncated: false,
      scanRowCap: 50_000,
    });
    mockGetAreaSegments.mockResolvedValue([
      {
        urbanRural: 'R',
        tribal: 'N',
        population: {
          noCoverage: 100,
          oneProvider: 200,
          twoProviders: 300,
          threeOrMore: 400,
          total: 1000,
        },
        coveragePct: 90,
        unservedPct: 10,
        competitivePct: 70,
      },
    ]);
    mockGetGeographyName.mockResolvedValue('Washington');
    mockGetGeographyNames.mockResolvedValue(new Map<string, string>());
    mockSearchProviders.mockResolvedValue({
      matched: 1,
      providers: [
        {
          hoconum: '130317',
          holdingCompanyName: 'Comcast Corporation',
          statesServed: ['WA'],
          techCodes: ['50'],
        },
      ],
      scanRowCap: 1_000,
      scanTruncated: false,
    });
    mockSearchGeographies.mockResolvedValue({ geographies: [] });
    mockListDownloads.mockResolvedValue({ files: [], total: 0 });
  });

  describe('pre-validation stages', () => {
    /*
     * The three stages exist because a strict root rejects an unrecognized key
     * by name, which is right for a misspelling the caller can fix and wrong
     * when the arguments the model wrote were correct and something between the
     * model and the schema was not. A stage that stopped running would surface
     * here as a rejection where the assertion expects a ranked result.
     */

    it('drops a client-added _meta key instead of rejecting the call', async () => {
      const result = (await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: IDS,
        _meta: { progressToken: 'abc' },
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(rankedIds(result)).toEqual(IDS);
    });

    it('rewrites a camelCase spelling of a declared key to the canonical one', async () => {
      const result = (await runToolContract(compareAreasTool, {
        geographyType: 'state',
        geographyIds: IDS,
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(rankedIds(result)).toEqual(IDS);
      expect(mockGetAreaStatsBatch).toHaveBeenCalledWith(
        expect.objectContaining({ geographyType: 'state', geographyIds: IDS }),
        expect.anything(),
      );
    });

    it('repairs a JSON-stringified array after the parse fails', async () => {
      const result = (await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: JSON.stringify(IDS),
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(rankedIds(result)).toEqual(IDS);
    });

    it('repairs integers sent for string GEOIDs to their digits', async () => {
      const result = (await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: [53, 41],
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(mockGetAreaStatsBatch).toHaveBeenCalledWith(
        expect.objectContaining({ geographyIds: ['53', '41'] }),
        expect.anything(),
      );
    });

    it('still rejects a key that is neither client bookkeeping nor an alias', async () => {
      const result = (await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: IDS,
        not_a_real_key: 'x',
      } as never)) as ToolResult;

      expect(result.isError).toBe(true);
      expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(mockGetAreaStatsBatch).not.toHaveBeenCalled();
    });
  });

  describe('argument rejection envelope', () => {
    /** One rejection, reused across the assertions that read it. */
    async function reject(): Promise<ToolResult> {
      return (await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: IDS,
        not_a_real_key: 'x',
      } as never)) as ToolResult;
    }

    it('classifies InvalidParams rather than ValidationError', async () => {
      // -32602 is what a client receives; -32007 never reaches the wire here.
      expect(errorEnvelope(await reject()).code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(errorEnvelope(await reject()).code).not.toBe(JsonRpcErrorCode.ValidationError);
    });

    it('names the offending key and carries the invalid_arguments reason', async () => {
      const result = await reject();
      expect(errorEnvelope(result).message).toContain('not_a_real_key');
      expect(errorEnvelope(result).data?.reason).toBe('invalid_arguments');
    });

    it('synthesizes a recovery hint listing the keys the tool accepts', async () => {
      const hint = errorEnvelope(await reject()).data?.recovery?.hint ?? '';
      expect(hint).toContain('not_a_real_key');
      expect(hint).toContain('geography_type');
      expect(hint).toContain('geography_ids');
    });

    it('mirrors the hint and the reason into content[] text', async () => {
      const rendered = text(await reject());
      expect(rendered).toContain('not_a_real_key');
      expect(rendered).toContain('Recovery: ');
      expect(rendered).toContain('(reason invalid_arguments)');
    });

    it('rejects a wrong-typed declared value the same way', async () => {
      // Booleans: integers sent for these strings are repaired to their digits before the parse.
      const result = (await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: [true, false],
      } as never)) as ToolResult;

      expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(errorEnvelope(result).data?.reason).toBe('invalid_arguments');
      expect(mockGetAreaStatsBatch).not.toHaveBeenCalled();
    });

    it('renders a missing required field as missing', async () => {
      const result = (await runToolContract(compareAreasTool, {
        geography_ids: IDS,
      } as never)) as ToolResult;

      expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(text(result)).toContain('geography_type');
    });
  });

  describe('handler error rendering', () => {
    it('closes a handler-thrown contract error with its reason', async () => {
      const result = (await runToolContract(compareAreasTool, {
        geography_type: 'county',
        compare_all_states: true,
      } as never)) as ToolResult;

      // A handler-thrown contract error keeps its declared code — only the
      // argument-rejection path moved to InvalidParams.
      expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.ValidationError);
      expect(errorEnvelope(result).data?.reason).toBe('invalid_all_states_combo');
      expect(text(result)).toContain('(reason invalid_all_states_combo)');
    });

    it('closes a non-retryable service error with the retryable term', async () => {
      /*
       * The shape `OpenDataService.getProviderSummary` builds for a live
       * lookup that breached its deadline; the service's own suite pins the
       * construction, this pins what a caller is shown.
       */
      mockGetProviderSummary.mockRejectedValue(
        new McpError(JsonRpcErrorCode.Timeout, 'FCC Open Data provider lookup timed out.', {
          reason: 'live_provider_timeout',
          retryable: false,
          recovery: { hint: 'Try again later, or enable the local Form 477 mirror.' },
        }),
      );

      const result = (await runToolContract(getProviderTool, {
        hoconum: '130317',
      } as never)) as ToolResult;

      expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.Timeout);
      expect(text(result)).toContain('(reason live_provider_timeout · not retryable)');
    });
  });

  describe('existing input transformation characterization', () => {
    it('repairs integer speed_down, string limit, and null optional fields on fcc_find_underserved', async () => {
      const result = (await runToolContract(findUnderservedTool, {
        speed_down: 25,
        limit: '3',
        state: null,
        urban_rural_filter: null,
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(mockGetAreaStatsByType).toHaveBeenCalledWith(
        expect.objectContaining({ speedDown: '25', urbanRuralFilter: 'R' }),
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        appliedFilters: { speedDownMbps: 25, urbanRuralFilter: 'R' },
      });
    });

    it('rejects whitespace-only state/speed_down and blank limit with -32602 on fcc_find_underserved', async () => {
      for (const bad of [{ state: '   ' }, { speed_down: '   ' }, { limit: '' }]) {
        const result = (await runToolContract(findUnderservedTool, bad as never)) as ToolResult;
        expect(result.isError).toBe(true);
        expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.InvalidParams);
      }
      expect(mockGetAreaStatsByType).not.toHaveBeenCalled();
    });

    it('repairs integer county_fips, null market, empty tech_filter, and preserves non-trimmed name_search on fcc_search_providers', async () => {
      const result = (await runToolContract(searchProvidersTool, {
        county_fips: 53033,
        market: null,
        tech_filter: [],
        name_search: '  Comcast  ',
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(mockSearchProviders).toHaveBeenCalledWith(
        expect.objectContaining({ countyFips: '53033', nameSearch: '  Comcast  ' }),
        expect.anything(),
      );
      const call = mockSearchProviders.mock.calls[0]![0] as Record<string, unknown>;
      expect(call).not.toHaveProperty('market');
      expect(call).not.toHaveProperty('techCodes');
    });

    it('rejects whitespace-only market on fcc_search_providers with -32602', async () => {
      const result = (await runToolContract(searchProvidersTool, {
        market: '   ',
      } as never)) as ToolResult;
      expect(result.isError).toBe(true);
      expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(mockSearchProviders).not.toHaveBeenCalled();
    });

    it('repairs integer geography_id and speed_down on fcc_get_coverage_summary', async () => {
      const result = (await runToolContract(getCoverageSummaryTool, {
        geography_type: 'state',
        geography_id: 53,
        speed_down: 100,
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(mockGetAreaSegments).toHaveBeenCalledWith(
        expect.objectContaining({ geographyType: 'state', geographyId: '53', speedDown: '100' }),
        expect.anything(),
      );
    });

    it('repairs boolean string compare_all_states and null geography_ids on fcc_compare_areas', async () => {
      const result = (await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: null,
        compare_all_states: 'true',
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      const call = mockGetAreaStatsBatch.mock.calls[0]![0] as { geographyIds: string[] };
      expect(call.geographyIds).toHaveLength(51);
    });

    it('rejects 1-element and lone-string geography_ids on fcc_compare_areas with -32602', async () => {
      for (const geography_ids of [['53'], '53']) {
        const result = (await runToolContract(compareAreasTool, {
          geography_type: 'state',
          geography_ids,
        } as never)) as ToolResult;
        expect(result.isError).toBe(true);
        expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.InvalidParams);
      }
      expect(mockGetAreaStatsBatch).not.toHaveBeenCalled();
    });

    it('repairs string limit and null optionals on fcc_list_downloads and blank geography_type on fcc_search_geographies', async () => {
      const dl = (await runToolContract(listDownloadsTool, {
        as_of_date: '2024-06-30',
        limit: '3',
        state: null,
        category: null,
      } as never)) as ToolResult;
      expect(dl.isError).toBeFalsy();
      expect(mockListDownloads).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 3 }),
        expect.anything(),
      );

      const geo = (await runToolContract(searchGeographiesTool, {
        name: ' Casper ',
        geography_type: '',
      } as never)) as ToolResult;
      expect(geo.isError).toBeFalsy();
      expect(mockSearchGeographies).toHaveBeenCalledWith(
        { name: 'Casper', limit: 20, offset: 0 },
        expect.anything(),
      );
    });

    it('preserves default and required JSON Schema metadata on touched tools', () => {
      const findSchema = z.toJSONSchema(findUnderservedTool.input as never, {
        io: 'input',
      }) as { properties: Record<string, Record<string, unknown>>; required?: string[] };
      expect(findSchema.required).toBeUndefined();
      expect(findSchema.properties.as_of_date?.default).toBe('2021-06-30');
      expect(findSchema.properties.geography_type?.default).toBe('county');
      expect(findSchema.properties.geography_type?.enum).toContain('tribal');
      expect(findSchema.properties.speed_down?.default).toBe('25');
      expect(findSchema.properties.tech_filter?.default).toBe('acfow');
      expect(findSchema.properties.urban_rural_filter?.default).toBe('R');
      expect(findSchema.properties.tribal_filter?.default).toBe('all');
      expect(findSchema.properties.sort_by?.default).toBe('unserved_pop');

      const compareSchema = z.toJSONSchema(compareAreasTool.input as never, {
        io: 'input',
      }) as { properties: Record<string, Record<string, unknown>>; required?: string[] };
      expect(compareSchema.required).toEqual(['geography_type']);
      expect(compareSchema.properties.geography_ids?.minItems).toBe(2);
      expect(compareSchema.properties.geography_ids?.type).toBe('array');
      expect(compareSchema.properties.urban_rural_filter?.default).toBe('all');
      expect(compareSchema.properties.tribal_filter?.default).toBe('all');
      expect(compareSchema.properties.sort_by?.default).toBe('unserved_pct');

      const dlSchema = z.toJSONSchema(listDownloadsTool.input as never, {
        io: 'input',
      }) as { properties: Record<string, Record<string, unknown>>; required?: string[] };
      expect(dlSchema.required).toEqual(['as_of_date']);
      expect(dlSchema.properties.data_type?.default).toBe('availability');

      const providerSchema = z.toJSONSchema(getProviderTool.input as never, {
        io: 'input',
      }) as { properties: Record<string, Record<string, unknown>>; required?: string[] };
      expect(providerSchema.required).toEqual(['hoconum']);
      expect(providerSchema.properties.as_of_date?.default).toBe('2021-06-30');
      expect(providerSchema.properties.as_of_date?.enum).toHaveLength(10);
    });
  });

  describe('blank optional values as unset (#77) and lowercase state (#71)', () => {
    it('treats blank optional strings and enums as unset on fcc_find_underserved without echoing blanks', async () => {
      const result = (await runToolContract(findUnderservedTool, {
        state: '',
        geography_type: '',
        as_of_date: '',
        speed_down: '',
        tech_filter: '',
        urban_rural_filter: '',
        tribal_filter: '',
        sort_by: '',
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(mockGetAreaStatsByType).toHaveBeenCalledWith(
        expect.objectContaining({
          asOfDate: '2021-06-30',
          geographyType: 'county',
          speedDown: '25',
          techFilter: 'acfow',
          urbanRuralFilter: 'R',
          tribalFilter: 'all',
        }),
        expect.anything(),
      );
      const call = mockGetAreaStatsByType.mock.calls[0]![0] as Record<string, unknown>;
      expect(call).not.toHaveProperty('stateFipsPrefix');
      expect(result.structuredContent).toMatchObject({
        tribalFilter: 'all',
        sortBy: 'unserved_pop',
        appliedFilters: {
          geographyType: 'county',
          speedDownMbps: 25,
          techFilter: 'acfow',
          urbanRuralFilter: 'R',
          tribalFilter: 'all',
          sortBy: 'unserved_pop',
        },
      });
      expect(result.structuredContent).not.toHaveProperty('appliedFilters.state');
    });

    it('rejects whitespace-only tribal_filter and sort_by on fcc_find_underserved and segment filters on fcc_compare_areas', async () => {
      for (const bad of [{ tribal_filter: '   ' }, { sort_by: '   ' }]) {
        const result = (await runToolContract(findUnderservedTool, bad as never)) as ToolResult;
        expect(result.isError).toBe(true);
        expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.InvalidParams);
      }
      for (const bad of [
        { geography_type: 'state', geography_ids: IDS, urban_rural_filter: '   ' },
        { geography_type: 'state', geography_ids: IDS, tribal_filter: '   ' },
      ]) {
        const result = (await runToolContract(compareAreasTool, bad as never)) as ToolResult;
        expect(result.isError).toBe(true);
        expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.InvalidParams);
      }
      expect(mockGetAreaStatsByType).not.toHaveBeenCalled();
      expect(mockGetAreaStatsBatch).not.toHaveBeenCalled();
    });

    it('treats blank optional strings and enums as unset on fcc_search_providers without echoing blanks', async () => {
      const result = (await runToolContract(searchProvidersTool, {
        state: '',
        county_fips: '',
        market: '',
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(mockSearchProviders).toHaveBeenCalledWith({ limit: 50, offset: 0 }, expect.anything());
      expect(result.structuredContent).toMatchObject({ appliedFilters: {} });
      expect(text(result)).toContain('Applied Filters:** none');
    });

    it('accepts lowercase state combined with blank market on fcc_search_providers', async () => {
      const result = (await runToolContract(searchProvidersTool, {
        state: 'mt',
        market: '',
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(mockSearchProviders).toHaveBeenCalledWith(
        { state: 'MT', limit: 50, offset: 0 },
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({ appliedFilters: { state: 'MT' } });
      expect(result.structuredContent).not.toHaveProperty('appliedFilters.market');
      expect(text(result)).toContain('State:** MT');
    });

    it('treats blank geography_id on nation as unset without echoing geographyId in appliedFilters', async () => {
      const result = (await runToolContract(getCoverageSummaryTool, {
        geography_type: 'nation',
        geography_id: '',
        as_of_date: '',
        speed_down: '',
        tech_filter: '',
        urban_rural_filter: '',
        tribal_filter: '',
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        geography: { type: 'nation', id: '0' },
        appliedFilters: {
          geographyType: 'nation',
          techFilter: 'acfow',
          speedDownMbps: 25,
          urbanRuralFilter: 'all',
          tribalFilter: 'all',
        },
      });
      expect(result.structuredContent).not.toHaveProperty('appliedFilters.geographyId');
    });

    it('rejects blank geography_id on non-nation with invalid_geography_combo', async () => {
      const result = (await runToolContract(getCoverageSummaryTool, {
        geography_type: 'state',
        geography_id: '',
      } as never)) as ToolResult;

      expect(result.isError).toBe(true);
      expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.ValidationError);
      expect(errorEnvelope(result).data?.reason).toBe('invalid_geography_combo');
    });

    it.each([
      ['[]', []],
      ['""', ''],
      ['"[]"', '[]'],
    ])('treats geography_ids=%s as unset on fcc_compare_areas', async (_label, geography_ids) => {
      const ok = (await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids,
        compare_all_states: true,
        as_of_date: '',
        speed_down: '',
        tech_filter: '',
        urban_rural_filter: '',
        tribal_filter: '',
        sort_by: '',
      } as never)) as ToolResult;

      expect(ok.isError).toBeFalsy();
      const call = mockGetAreaStatsBatch.mock.calls.at(-1)![0] as {
        geographyIds: string[];
        asOfDate: string;
        techFilter: string;
        speedDown: string;
        urbanRuralFilter: string;
        tribalFilter: string;
      };
      expect(call.geographyIds).toHaveLength(51);
      expect(call.asOfDate).toBe('2021-06-30');
      expect(call.techFilter).toBe('acfow');
      expect(call.speedDown).toBe('25');
      expect(call.urbanRuralFilter).toBe('all');
      expect(call.tribalFilter).toBe('all');

      const missing = (await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids,
        compare_all_states: false,
      } as never)) as ToolResult;

      expect(missing.isError).toBe(true);
      expect(errorEnvelope(missing).code).toBe(JsonRpcErrorCode.ValidationError);
      expect(errorEnvelope(missing).data?.reason).toBe('missing_geography_ids');
    });

    it('treats blank optional fields as unset on fcc_list_downloads without echoing empty strings', async () => {
      const result = (await runToolContract(listDownloadsTool, {
        as_of_date: '2024-06-30',
        data_type: '',
        category: '',
        technology_type: '',
        state: '',
        provider_name: '',
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(mockListDownloads).toHaveBeenCalledWith(
        { asOfDate: '2024-06-30', dataType: 'availability', limit: 50, offset: 0 },
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        appliedFilters: { asOfDate: '2024-06-30', dataType: 'availability' },
      });
      expect(result.structuredContent).not.toHaveProperty('appliedFilters.providerName');
      expect(result.structuredContent).not.toHaveProperty('appliedFilters.state');
      expect(result.structuredContent).not.toHaveProperty('appliedFilters.category');
      expect(result.structuredContent).not.toHaveProperty('appliedFilters.technologyType');
      expect(text(result)).not.toContain('- **Provider:**');
    });

    it('treats blank as_of_date as June 2021 and repairs integer hoconum on fcc_get_provider', async () => {
      mockGetProviderSummary.mockResolvedValue({
        hoconum: '130317',
        holdingCompanyName: 'Comcast Corporation',
        techCodes: ['50'],
        speedTierPopulation: { d_4: 100 },
        uploadSpeedTierPopulation: {},
        technologyPopulation: [
          {
            techCode: '50',
            speedTierPopulation: { d_4: 100 },
            uploadSpeedTierPopulation: {},
          },
        ],
      });
      const result = (await runToolContract(getProviderTool, {
        hoconum: 130317,
        as_of_date: '',
      } as never)) as ToolResult;

      expect(result.isError).toBeFalsy();
      expect(mockGetProviderSummary).toHaveBeenCalledWith(
        '130317',
        expect.anything(),
        '2021-06-30',
      );
      expect(result.structuredContent).toMatchObject({
        hoconum: '130317',
        dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
      });
    });
  });
});
