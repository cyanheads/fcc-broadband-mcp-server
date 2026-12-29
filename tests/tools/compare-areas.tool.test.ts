/**
 * @fileoverview Tests for the fcc_compare_areas tool.
 * @module tests/tools/compare-areas.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compareAreasTool } from '@/mcp-server/tools/definitions/compare-areas.tool.js';
import { runToolContract } from './run-tool-contract.js';

const mockGetAreaStatsBatch = vi.fn();
const mockGetGeographyNames = vi.fn();

vi.mock('@/services/open-data/open-data-service.js', () => ({
  getOpenDataService: () => ({
    getAreaStatsBatch: mockGetAreaStatsBatch,
    getGeographyNames: mockGetGeographyNames,
  }),
}));

const MOCK_STATS = [
  {
    id: '28',
    type: 'state',
    tech: 'acfosw',
    speed: '25',
    noCoverage: 300000,
    oneProvider: 200000,
    twoProviders: 150000,
    threeOrMore: 50000,
    total: 700000,
  },
  {
    id: '01',
    type: 'state',
    tech: 'acfosw',
    speed: '25',
    noCoverage: 150000,
    oneProvider: 100000,
    twoProviders: 200000,
    threeOrMore: 100000,
    total: 550000,
  },
];

/**
 * Three areas whose metric orderings deliberately disagree: '56' is worst by
 * unserved share, '28' by raw unserved headcount, and '01' by competitive
 * share. Coverage share is the exact complement of unserved share, so those two
 * orderings are identical by construction — the distinguishing signal for
 * coverage_pct is its direction, not its sequence.
 */
const SORT_STATS = [
  {
    // unserved 42.9% · 300,000 people · competitive 28.6%
    id: '28',
    type: 'state',
    tech: 'acfosw',
    speed: '25',
    noCoverage: 300_000,
    oneProvider: 200_000,
    twoProviders: 150_000,
    threeOrMore: 50_000,
    total: 700_000,
  },
  {
    // unserved 27.3% · 150,000 people · competitive 9.1%
    id: '01',
    type: 'state',
    tech: 'acfosw',
    speed: '25',
    noCoverage: 150_000,
    oneProvider: 350_000,
    twoProviders: 40_000,
    threeOrMore: 10_000,
    total: 550_000,
  },
  {
    // unserved 80.0% · 8,000 people · competitive 10.0%
    id: '56',
    type: 'state',
    tech: 'acfosw',
    speed: '25',
    noCoverage: 8_000,
    oneProvider: 1_000,
    twoProviders: 500,
    threeOrMore: 500,
    total: 10_000,
  },
];

describe('compareAreasTool', () => {
  it('discloses unmatched, duplicate and excluded IDs on both surfaces', async () => {
    mockGetAreaStatsBatch.mockResolvedValue([{ ...MOCK_STATS[0], id: '00000' }]);
    const ids = Array.from({ length: 301 }, (_, i) => String(i).padStart(5, '0'));
    const result = await runToolContract(compareAreasTool, {
      geography_type: 'county',
      geography_ids: [...ids, '00000'],
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      unmatchedIds: ids.slice(1, 300),
      excludedIds: ['00300'],
      duplicateIds: ['00000'],
    });
    const text = JSON.stringify(result.content);
    for (const value of ['00300', '00299', 'Duplicate', 'Excluded', 'Unmatched'])
      expect(text).toContain(value);
    for (const fragment of [
      'Unmatched retained IDs (299):',
      'Excluded unqueried IDs (1): 00300.',
      'Duplicate IDs (1): 00000.',
    ]) {
      expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(fragment));
      expect(text).toContain(fragment);
    }
    expect(mockGetAreaStatsBatch).toHaveBeenCalledWith(
      expect.objectContaining({ geographyIds: ids.slice(0, 300) }),
      expect.anything(),
    );
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAreaStatsBatch.mockResolvedValue(MOCK_STATS);
    mockGetGeographyNames.mockResolvedValue(new Map());
  });

  it.each([51, 300])('accepts %i distinct IDs without excluding any', async (count) => {
    const ids = Array.from({ length: count }, (_, i) => String(i).padStart(5, '0'));
    mockGetAreaStatsBatch.mockResolvedValue(ids.map((id) => ({ ...MOCK_STATS[0], id })));
    const result = await runToolContract(compareAreasTool, {
      geography_type: 'county',
      geography_ids: ids,
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      totalAreas: count,
      unmatchedIds: [],
      excludedIds: [],
      duplicateIds: [],
    });
    expect(JSON.stringify(result.content)).toContain(ids.at(-1));
  });

  it('includes missing and unqueried diagnostics when every retained ID is unmatched', async () => {
    mockGetAreaStatsBatch.mockResolvedValue([]);
    const ids = Array.from({ length: 301 }, (_, i) => String(i).padStart(5, '0'));
    const result = await runToolContract(compareAreasTool, {
      geography_type: 'county',
      geography_ids: ids,
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        data: { reason: 'no_data_found', unmatchedIds: ids.slice(0, 300), excludedIds: ['00300'] },
      },
    });
    expect(JSON.stringify(result.content)).toContain('Unmatched');
    expect(JSON.stringify(result.content)).toContain('00300');
  });

  it('wires terrestrial default and new combinations through both surfaces', async () => {
    const result = await runToolContract(compareAreasTool, {
      geography_type: 'state',
      geography_ids: ['28', '01'],
    });
    expect(result.structuredContent).toMatchObject({ techFilter: 'acfow' });
    expect(JSON.stringify(result.content)).toContain('acfow');
    expect(mockGetAreaStatsBatch).toHaveBeenCalledWith(
      expect.objectContaining({ techFilter: 'acfow' }),
      expect.anything(),
    );
    const combined = await runToolContract(compareAreasTool, {
      geography_type: 'state',
      geography_ids: ['28', '01'],
      tech_filter: 'cf',
    });
    expect(combined.structuredContent).toMatchObject({ techFilter: 'cf' });
    expect(JSON.stringify(combined.content)).toContain('cf');
    expect(mockGetAreaStatsBatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ techFilter: 'cf' }),
      expect.anything(),
    );
  });

  it.each(['abort', 'caller'])(
    'rethrows optional-name cancellation at the handler seam: %s',
    async (kind) => {
      const controller = new AbortController();
      const error =
        kind === 'abort'
          ? new DOMException('cancelled', 'AbortError')
          : new Error('caller stopped');
      mockGetGeographyNames.mockImplementation(() => {
        if (kind === 'caller') controller.abort(error);
        return Promise.reject(error);
      });
      await expect(
        compareAreasTool.handler(
          compareAreasTool.input.parse({ geography_type: 'state', geography_ids: ['28', '01'] }),
          createMockContext({ errors: compareAreasTool.errors, signal: controller.signal }),
        ),
      ).rejects.toBe(error);
    },
  );

  it('returns ranked areas for a list of geography IDs', async () => {
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    const input = compareAreasTool.input.parse({
      geography_type: 'state',
      geography_ids: ['28', '01'],
    });
    const result = await compareAreasTool.handler(input, ctx);
    expect(result.areas).toHaveLength(2);
    // sorted by unserved_pct descending — 28 has higher unserved%
    expect(result.areas[0]!.id).toBe('28');
    expect(result.areas[0]!.rank).toBe(1);
    // enrichment
    expect(getEnrichment(ctx)).toMatchObject({ appliedFilters: { areasCompared: 2 } });
  });

  it('uses all 50 states when compare_all_states=true', async () => {
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    const input = compareAreasTool.input.parse({
      geography_type: 'state',
      compare_all_states: true,
    });
    await compareAreasTool.handler(input, ctx);
    const callArgs = mockGetAreaStatsBatch.mock.calls[0]![0] as { geographyIds: string[] };
    expect(callArgs.geographyIds.length).toBe(51); // 50 states + DC
  });

  it('sorts by unserved_pop when specified', async () => {
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    const input = compareAreasTool.input.parse({
      geography_type: 'state',
      geography_ids: ['28', '01'],
      sort_by: 'unserved_pop',
    });
    const result = await compareAreasTool.handler(input, ctx);
    expect(result.areas[0]!.noCoverage).toBeGreaterThanOrEqual(result.areas[1]!.noCoverage);
  });

  describe('sort direction (rank 1 = worst)', () => {
    it.each([
      ['unserved_pct', 'unservedPct', 3.1],
      ['coverage_pct', 'coveragePct', 96.9],
      ['competitive_pct', 'competitivePct', 0],
    ] as const)(
      'ranks close %s rates before rounding for display',
      async (sortBy, field, value) => {
        mockGetAreaStatsBatch.mockResolvedValue([
          {
            ...MOCK_STATS[0],
            id: '21',
            noCoverage: 137_483,
            twoProviders: 10,
            threeOrMore: 0,
            total: 4_477_217,
          },
          {
            ...MOCK_STATS[1],
            id: '47',
            noCoverage: 215_243,
            twoProviders: 1,
            threeOrMore: 0,
            total: 6_886_674,
          },
        ]);
        const result = await runToolContract(compareAreasTool, {
          geography_type: 'state',
          geography_ids: ['21', '47'],
          sort_by: sortBy,
        });
        expect(result.structuredContent).toMatchObject({
          areas: [
            { id: '47', rank: 1, [field]: value },
            { id: '21', rank: 2, [field]: value },
          ],
        });
        expect(JSON.stringify(result.content)).toContain('| 1 | 47 |');
      },
    );

    it.each([false, true])('breaks exact ratio ties by ID (reversed=%s)', async (reversed) => {
      const stats = [
        { ...MOCK_STATS[0], id: '47', noCoverage: 60, total: 200 },
        { ...MOCK_STATS[1], id: '21', noCoverage: 30, total: 100 },
      ];
      mockGetAreaStatsBatch.mockResolvedValue(reversed ? stats.reverse() : stats);
      const result = await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: ['47', '21'],
      });
      expect(result.structuredContent).toMatchObject({
        areas: [
          { id: '21', rank: 1, unservedPct: 30 },
          { id: '47', rank: 2, unservedPct: 30 },
        ],
      });
    });

    /** Run a comparison over SORT_STATS and return the resulting GEOID order. */
    async function rankedIds(sortBy: string): Promise<string[]> {
      mockGetAreaStatsBatch.mockResolvedValue(SORT_STATS);
      const ctx = createMockContext({ errors: compareAreasTool.errors });
      const input = compareAreasTool.input.parse({
        geography_type: 'state',
        geography_ids: ['28', '01', '56'],
        sort_by: sortBy,
      });
      const result = await compareAreasTool.handler(input, ctx);
      expect(result.areas.map((a) => a.rank)).toEqual([1, 2, 3]);
      return result.areas.map((a) => a.id);
    }

    it('ranks the largest unserved share first for unserved_pct', async () => {
      // 80.0% → 42.9% → 27.3%
      await expect(rankedIds('unserved_pct')).resolves.toEqual(['56', '28', '01']);
    });

    it('ranks the largest unserved headcount first for unserved_pop', async () => {
      // 300,000 → 150,000 → 8,000
      await expect(rankedIds('unserved_pop')).resolves.toEqual(['28', '01', '56']);
    });

    it('ranks the lowest coverage share first for coverage_pct', async () => {
      // 20.0% → 57.1% → 72.7%
      await expect(rankedIds('coverage_pct')).resolves.toEqual(['56', '28', '01']);
    });

    it('ranks the lowest competitive share first for competitive_pct', async () => {
      // 9.1% → 10.0% → 28.6%
      await expect(rankedIds('competitive_pct')).resolves.toEqual(['01', '56', '28']);
    });
  });

  it('throws invalid_all_states_combo when compare_all_states=true with non-state type', async () => {
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    const input = compareAreasTool.input.parse({
      geography_type: 'county',
      compare_all_states: true,
    });
    await expect(compareAreasTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_all_states_combo' },
    });
  });

  it('throws when fewer than 2 geography_ids provided (Zod .min(2))', () => {
    // Zod rejects single-item arrays at parse time — no handler invocation needed
    expect(() =>
      compareAreasTool.input.parse({
        geography_type: 'state',
        geography_ids: ['28'],
      }),
    ).toThrow();
  });

  it('throws missing_geography_ids when no geography_ids and compare_all_states is false', async () => {
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    // geography_ids defaults to undefined, compare_all_states defaults to false
    // geoIds will be [] which has length < 2
    const input = compareAreasTool.input.parse({
      geography_type: 'county',
      tech_filter: 'acfosw',
      speed_down: '25',
      sort_by: 'unserved_pct',
      compare_all_states: false,
    });
    await expect(compareAreasTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'missing_geography_ids' },
    });
  });

  it.each([[], '', '[]'] as const)(
    'treats geography_ids=%j as unset with compare_all_states true and false',
    async (geography_ids) => {
      const ok = await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids,
        compare_all_states: true,
        as_of_date: '',
        tech_filter: '',
        speed_down: '',
        sort_by: '',
      });
      expect(ok.isError).toBeFalsy();
      const call = mockGetAreaStatsBatch.mock.calls.at(-1)![0] as { geographyIds: string[] };
      expect(call.geographyIds).toHaveLength(51);

      const err = await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids,
        compare_all_states: false,
      });
      expect(err.isError).toBe(true);
      expect(err.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.ValidationError,
          data: { reason: 'missing_geography_ids' },
        },
      });
    },
  );

  it('rejects a mis-shaped geography_ids entry before the batch call', async () => {
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    const input = compareAreasTool.input.parse({
      geography_type: 'county',
      geography_ids: ['28107', '28'],
    });
    await expect(compareAreasTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_geography_id_shape' },
    });
    expect(mockGetAreaStatsBatch).not.toHaveBeenCalled();
  });

  it('rejects county FIPS entries passed as state with the cross-hint', async () => {
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    const input = compareAreasTool.input.parse({
      geography_type: 'state',
      geography_ids: ['06037', '28'],
    });
    await expect(compareAreasTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_geography_id_shape' },
      message: expect.stringContaining('county FIPS'),
    });
    expect(mockGetAreaStatsBatch).not.toHaveBeenCalled();
  });

  it('validates tribal GEOIDs and discloses well-formed IDs without rows', async () => {
    mockGetAreaStatsBatch.mockResolvedValue([{ ...MOCK_STATS[0], id: '2430R', type: 'tribal' }]);
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    await expect(
      compareAreasTool.handler(
        compareAreasTool.input.parse({
          geography_type: 'tribal',
          geography_ids: ['Seattle', 'T010'],
        }),
        ctx,
      ),
    ).rejects.toMatchObject({ data: { reason: 'invalid_geography_id_shape' } });
    expect(mockGetAreaStatsBatch).not.toHaveBeenCalled();
    const input = compareAreasTool.input.parse({
      geography_type: 'tribal',
      geography_ids: ['2430R', '9999T'],
    });
    const result = await compareAreasTool.handler(input, ctx);
    expect(result.areas.map((area) => area.id)).toEqual(['2430R']);
    expect(result.unmatchedIds).toEqual(['9999T']);
  });

  it('preserves matching tribal areas when another submitted ID is malformed', async () => {
    mockGetAreaStatsBatch.mockResolvedValue([{ ...MOCK_STATS[0], id: '2430R', type: 'tribal' }]);
    const result = await runToolContract(compareAreasTool, {
      geography_type: 'tribal',
      geography_ids: ['2430R', 'T010'],
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      areas: [{ id: '2430R' }],
      unmatchedIds: ['T010'],
    });
    expect(mockGetAreaStatsBatch).toHaveBeenCalledWith(
      expect.objectContaining({ geographyIds: ['2430R'] }),
      expect.anything(),
    );
    expect(JSON.stringify(result.content)).toContain('T010');
  });

  it('resolves geography names into rows and format output', async () => {
    mockGetGeographyNames.mockResolvedValue(
      new Map([
        ['28', 'Mississippi'],
        ['01', 'Alabama'],
      ]),
    );
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    const input = compareAreasTool.input.parse({
      geography_type: 'state',
      geography_ids: ['28', '01'],
    });
    const result = await compareAreasTool.handler(input, ctx);
    expect(result.areas[0]!.name).toBe('Mississippi');
    expect(result.areas[1]!.name).toBe('Alabama');
    const blocks = compareAreasTool.format!(result);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('Name (GEOID)');
    expect(text).toContain('Mississippi (28)');
  });

  it('omits name for a GEOID with no lookup match', async () => {
    mockGetGeographyNames.mockResolvedValue(new Map([['28', 'Mississippi']]));
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    const input = compareAreasTool.input.parse({
      geography_type: 'state',
      geography_ids: ['28', '01'],
    });
    const result = await compareAreasTool.handler(input, ctx);
    expect(result.areas[0]!.name).toBe('Mississippi');
    expect(result.areas[1]!.name).toBeUndefined();
  });

  it('succeeds without names when name resolution fails', async () => {
    mockGetGeographyNames.mockRejectedValue(new Error('lookup unavailable'));
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    const input = compareAreasTool.input.parse({
      geography_type: 'state',
      geography_ids: ['28', '01'],
    });
    const result = await compareAreasTool.handler(input, ctx);
    expect(result.areas).toHaveLength(2);
    expect(result.areas.every((a) => a.name === undefined)).toBe(true);
  });

  it('throws no_data_found when service returns empty array', async () => {
    mockGetAreaStatsBatch.mockResolvedValue([]);
    const ctx = createMockContext({ errors: compareAreasTool.errors });
    const input = compareAreasTool.input.parse({
      geography_type: 'state',
      geography_ids: ['99', '98'],
    });
    await expect(compareAreasTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'no_data_found' },
    });
  });

  it('formats output with rank, oneProvider, twoProviders, threeOrMore columns', () => {
    const output = {
      unmatchedIds: [],
      emptySegmentIds: [],
      excludedIds: [],
      duplicateIds: [],
      geographyType: 'state',
      techFilter: 'acfosw',
      speedDownMbps: 25,
      urbanRuralFilter: 'all',
      tribalFilter: 'all',
      sortBy: 'unserved_pct',
      areas: [
        {
          id: '28',
          rank: 1,
          noCoverage: 300000,
          oneProvider: 200000,
          twoProviders: 150000,
          threeOrMore: 50000,
          total: 700000,
          unservedPct: 42.9,
          coveragePct: 57.1,
          competitivePct: 28.6,
        },
      ],
      totalAreas: 1,
      dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
    };
    const blocks = compareAreasTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('28');
    expect(text).toContain('300,000');
    expect(text).toContain('200,000');
    expect(text).toContain('150,000');
    expect(text).toContain('50,000');
    expect(text).toContain('42.9');
    expect(text).toContain('acfosw');
    expect(text).toContain('**Area Filter:** All (all)');
    expect(text).toContain('**Tribal Filter:** All (all)');
    expect(text).toContain('**Empty-Segment IDs:** none');
  });

  describe('sort direction on the markdown surface', () => {
    /** Minimal output carrying one row, ranked by `sortBy`. */
    function outputSortedBy(sortBy: string) {
      return {
        unmatchedIds: [],
        emptySegmentIds: [],
        excludedIds: [],
        duplicateIds: [],
        geographyType: 'state',
        techFilter: 'acfosw',
        speedDownMbps: 25,
        urbanRuralFilter: 'all',
        tribalFilter: 'all',
        sortBy,
        areas: [
          {
            id: '56',
            rank: 1,
            noCoverage: 8000,
            oneProvider: 1000,
            twoProviders: 500,
            threeOrMore: 500,
            total: 10000,
            unservedPct: 80,
            coveragePct: 20,
            competitivePct: 10,
          },
        ],
        totalAreas: 1,
        dataVintage: 'June 2021 (latest Form 477 snapshot served here)',
      };
    }

    /** The rendered `content[]` markdown for a comparison sorted by `sortBy`. */
    function render(sortBy: string): string {
      const blocks = compareAreasTool.format!(outputSortedBy(sortBy));
      return (blocks[0] as { text: string }).text;
    }

    /*
     * Coverage share and unserved share are exact complements, so the two
     * rankings are always the same sequence — only the stated direction tells a
     * reader whether a coverage_pct table led by the LOWEST coverage is the
     * intended worst-first order or a reversed comparator.
     */
    it.each([
      ['unserved_pct', 'highest unserved share'],
      ['unserved_pop', 'largest unserved population'],
      ['coverage_pct', 'lowest coverage share'],
      ['competitive_pct', 'lowest competitive share'],
    ])('says what rank 1 means when sorted by %s', (sortBy, rank1) => {
      const text = render(sortBy);
      expect(text).toContain('worst first');
      expect(text).toContain(`rank 1 has the ${rank1}`);
    });

    it('still names the metric it sorted by', () => {
      expect(render('coverage_pct')).toContain('Coverage %');
    });

    it('claims no direction for an unrecognized sort key', () => {
      const text = render('something_else');
      expect(text).toContain('something_else');
      expect(text).not.toContain('worst first');
      expect(text).not.toContain('rank 1 has the');
    });

    it('reaches the markdown surface through the full tool pipeline', async () => {
      mockGetAreaStatsBatch.mockResolvedValue(SORT_STATS);
      const result = await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: ['28', '01', '56'],
        sort_by: 'coverage_pct',
      });
      const markdown = (result.content as Array<{ type: string; text?: string }>)
        .filter((b) => b.type === 'text')
        .map((b) => b.text ?? '')
        .join('');

      expect(markdown).toContain('rank 1 has the lowest coverage share');
      // The ranking itself is unchanged: worst coverage (20%) still leads.
      expect(markdown.indexOf('| 1 | 56 |')).toBeGreaterThan(-1);
    });

    it('leaves structuredContent free of the rendered direction text', async () => {
      mockGetAreaStatsBatch.mockResolvedValue(SORT_STATS);
      const result = await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: ['28', '01', '56'],
        sort_by: 'coverage_pct',
      });
      const structured = result.structuredContent as Record<string, unknown>;
      expect(structured.sortBy).toBe('coverage_pct');
      expect(JSON.stringify(structured)).not.toContain('worst first');
    });
  });

  describe('segment filters and zero-population omission (#80)', () => {
    it('omits zero-population Rose Island (60030) from coverage_pct ranking into emptySegmentIds', async () => {
      mockGetAreaStatsBatch.mockResolvedValue([
        {
          id: '60030',
          type: 'county',
          tech: 'acfow',
          speed: '25',
          noCoverage: 0,
          oneProvider: 0,
          twoProviders: 0,
          threeOrMore: 0,
          total: 0,
        },
        {
          id: '54103',
          type: 'county',
          tech: 'acfow',
          speed: '25',
          noCoverage: 5161,
          oneProvider: 3356,
          twoProviders: 3675,
          threeOrMore: 2712,
          total: 14904,
        },
      ]);
      const result = await runToolContract(compareAreasTool, {
        geography_type: 'county',
        geography_ids: ['60030', '54103'],
        sort_by: 'coverage_pct',
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        totalAreas: 1,
        areas: [{ id: '54103', rank: 1, coveragePct: 65.4 }],
        emptySegmentIds: ['60030'],
        unmatchedIds: [],
        urbanRuralFilter: 'all',
        tribalFilter: 'all',
      });
      const text = JSON.stringify(result.content);
      expect(text).toContain('**Empty-Segment IDs:** 60030');
      expect(text).toContain('Empty-segment IDs (1, zero population in selected segment): 60030.');
    });

    it('separates ranked, empty-segment, and unmatched IDs for tribal_filter=T on both surfaces', async () => {
      mockGetAreaStatsBatch.mockResolvedValue([
        {
          id: '04001',
          type: 'county',
          tech: 'acfow',
          speed: '25',
          noCoverage: 32097,
          oneProvider: 21909,
          twoProviders: 0,
          threeOrMore: 0,
          total: 54006,
        },
        {
          id: '04003',
          type: 'county',
          tech: 'acfow',
          speed: '25',
          noCoverage: 0,
          oneProvider: 0,
          twoProviders: 0,
          threeOrMore: 0,
          total: 0,
        },
      ]);
      const result = await runToolContract(compareAreasTool, {
        geography_type: 'county',
        geography_ids: ['04001', '04003', '99999'],
        tribal_filter: 'T',
        urban_rural_filter: 'R',
      });
      expect(result.isError).toBeFalsy();
      expect(mockGetAreaStatsBatch).toHaveBeenCalledWith(
        expect.objectContaining({
          geographyIds: ['04001', '04003', '99999'],
          urbanRuralFilter: 'R',
          tribalFilter: 'T',
        }),
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        totalAreas: 1,
        urbanRuralFilter: 'R',
        tribalFilter: 'T',
        areas: [{ id: '04001', rank: 1, noCoverage: 32097, total: 54006 }],
        emptySegmentIds: ['04003'],
        unmatchedIds: ['99999'],
        appliedFilters: { urbanRuralFilter: 'R', tribalFilter: 'T', areasCompared: 1 },
      });
      const text = JSON.stringify(result.content);
      expect(text).toContain('**Area Filter:** Rural (R) | **Tribal Filter:** Tribal (T)');
      expect(text).toContain('**Empty-Segment IDs:** 04003');
      expect(text).toContain('**Unmatched IDs:** 99999');
      expect(text).toContain('- **Area filter:** R');
      expect(text).toContain('- **Tribal filter:** T');
    });

    it.each([
      {
        label: 'all matched empty-segment',
        ids: ['04003', '04011'],
        stats: [
          {
            id: '04003',
            type: 'county',
            tech: 'acfow',
            speed: '25',
            noCoverage: 0,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 0,
          },
          {
            id: '04011',
            type: 'county',
            tech: 'acfow',
            speed: '25',
            noCoverage: 0,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 0,
          },
        ],
        emptySegmentIds: ['04003', '04011'],
        unmatchedIds: [],
      },
      {
        label: 'matched empty-segment alongside unmatched',
        ids: ['04003', '99999'],
        stats: [
          {
            id: '04003',
            type: 'county',
            tech: 'acfow',
            speed: '25',
            noCoverage: 0,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 0,
          },
        ],
        emptySegmentIds: ['04003'],
        unmatchedIds: ['99999'],
      },
    ])(
      'succeeds with areas: [] when every matched ID has empty segment ($label)',
      async ({ ids, stats, emptySegmentIds, unmatchedIds }) => {
        mockGetAreaStatsBatch.mockResolvedValue(stats);
        const result = await runToolContract(compareAreasTool, {
          geography_type: 'county',
          geography_ids: ids,
          tribal_filter: 'T',
        });
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toMatchObject({
          areas: [],
          totalAreas: 0,
          emptySegmentIds,
          unmatchedIds,
        });
        expect(mockGetGeographyNames).not.toHaveBeenCalled();
        const text = JSON.stringify(result.content);
        expect(text).toContain('No matched areas had population in the selected segment.');
        expect(text).toContain(`**Empty-Segment IDs:** ${emptySegmentIds.join(', ')}`);
      },
    );

    it('treats blank urban_rural_filter and tribal_filter as default "all"', async () => {
      const result = await runToolContract(compareAreasTool, {
        geography_type: 'state',
        geography_ids: ['28', '01'],
        urban_rural_filter: '',
        tribal_filter: '',
      } as never);
      expect(result.isError).toBeFalsy();
      expect(mockGetAreaStatsBatch).toHaveBeenCalledWith(
        expect.objectContaining({ urbanRuralFilter: 'all', tribalFilter: 'all' }),
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        urbanRuralFilter: 'all',
        tribalFilter: 'all',
      });
    });
  });

  describe('cross-filing no-row disclosures (#78)', () => {
    it('names the filing date and points well-formed unmatched IDs to fcc_search_geographies without format blame', async () => {
      mockGetAreaStatsBatch.mockResolvedValue([{ ...MOCK_STATS[0], id: '02261', type: 'county' }]);
      const result = await runToolContract(compareAreasTool, {
        geography_type: 'county',
        geography_ids: ['02261', '02063'],
        as_of_date: '2016-12-31',
      });
      expect(result.isError).toBeFalsy();
      const notice = (result.structuredContent as { notice?: string }).notice ?? '';
      expect(notice).toContain('Unmatched retained IDs (1): 02063.');
      expect(notice).toContain('2016-12-31');
      expect(notice).toContain('differ between Form 477 filings');
      expect(notice).toContain('fcc_search_geographies');
      expect(notice).not.toMatch(/format|invalid/i);
      const rendered = JSON.stringify(result.content);
      expect(rendered).toContain('2016-12-31');
      expect(rendered).toContain('fcc_search_geographies');
    });

    it('keeps malformed-only tribal IDs on their own disclosure without suggesting cross-filing lookup', async () => {
      mockGetAreaStatsBatch.mockResolvedValue([{ ...MOCK_STATS[0], id: '2430R', type: 'tribal' }]);
      const result = await runToolContract(compareAreasTool, {
        geography_type: 'tribal',
        geography_ids: ['2430R', 'T010'],
        as_of_date: '2021-06-30',
      });
      expect(result.isError).toBeFalsy();
      const notice = (result.structuredContent as { notice?: string }).notice ?? '';
      expect(notice).toContain('Unmatched retained IDs (1): T010.');
      expect(notice).toContain('Malformed tribal GEOIDs were omitted from the lookup: T010.');
      expect(notice).not.toContain('differ between Form 477 filings');
    });

    it('names the filing date and omits format blame on no_data_found across both surfaces', async () => {
      mockGetAreaStatsBatch.mockResolvedValue([]);
      const result = await runToolContract(compareAreasTool, {
        geography_type: 'county',
        geography_ids: ['02063', '02066'],
        as_of_date: '2016-12-31',
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.NotFound,
          message: expect.stringContaining('2016-12-31'),
          data: {
            reason: 'no_data_found',
            recovery: { hint: expect.stringContaining('as_of_date="2016-12-31"') },
          },
        },
      });
      const serialized = JSON.stringify(result);
      expect(serialized).toContain('fcc_search_geographies');
      expect(serialized).toContain('differ between Form 477 filings');
      expect(serialized).not.toMatch(/Check format|FIPS code format|invalid GEOID/i);
    });
  });
});
