/**
 * @fileoverview Tests for the fcc-broadband://geography/{type}/{id}/summary resource.
 * @module tests/resources/geography-summary.resource.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { geographySummaryResource } from '@/mcp-server/resources/definitions/geography-summary.resource.js';

const mockGetAreaSegments = vi.fn();
const mockGetGeographyName = vi.fn();

vi.mock('@/services/open-data/open-data-service.js', () => ({
  getOpenDataService: () => ({
    getAreaSegments: mockGetAreaSegments,
    getGeographyName: mockGetGeographyName,
  }),
}));

const MOCK_SEGMENT = {
  urbanRural: 'R' as const,
  tribal: 'N' as const,
  population: {
    noCoverage: 50000,
    oneProvider: 30000,
    twoProviders: 15000,
    threeOrMore: 5000,
    total: 100000,
  },
  coveragePct: 50,
  unservedPct: 50,
  competitivePct: 20,
};

describe('geographySummaryResource', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAreaSegments.mockResolvedValue([MOCK_SEGMENT]);
    mockGetGeographyName.mockResolvedValue('Mississippi');
  });

  it('describes its fixed satellite-inclusive threshold and preserves its query', async () => {
    expect(geographySummaryResource.description).toContain('25/3');
    expect(geographySummaryResource.description).toContain('satellite');
    expect(geographySummaryResource.description).toContain('fcc_get_coverage_summary');
    await geographySummaryResource.handler(
      { type: 'state', id: '28' },
      createMockContext({ errors: geographySummaryResource.errors }),
    );
    expect(mockGetAreaSegments).toHaveBeenCalledWith(
      expect.objectContaining({ techFilter: 'acfosw', speedDown: '25' }),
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
      mockGetGeographyName.mockImplementation(() => {
        if (kind === 'caller') controller.abort(error);
        return Promise.reject(error);
      });
      await expect(
        geographySummaryResource.handler(
          { type: 'state', id: '28' },
          createMockContext({ errors: geographySummaryResource.errors, signal: controller.signal }),
        ),
      ).rejects.toBe(error);
    },
  );

  // Happy path — state
  it('returns coverage summary for a state geography', async () => {
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'state', id: '28' }, ctx);
    expect(result.geography.type).toBe('state');
    expect(result.geography.id).toBe('28');
    expect(result.geography.name).toBe('Mississippi');
    expect(result.population.total).toBe(100000);
    expect(result.population.noCoverage).toBe(50000);
    expect(result.unservedPct).toBe(50);
    expect(result.coveragePct).toBe(50);
    expect(result.competitivePct).toBe(20);
    expect(result.dataVintage).toContain('2021');
  });

  // Happy path — nation (id normalised to '0')
  it('returns nation-level summary and normalises id to "0"', async () => {
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'nation', id: '0' }, ctx);
    expect(result.geography.type).toBe('nation');
    expect(result.geography.id).toBe('0');
  });

  // Happy path — county
  it('returns county summary', async () => {
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'county', id: '28049' }, ctx);
    expect(result.geography.type).toBe('county');
    expect(result.geography.id).toBe('28049');
    expect(result.segments).toHaveLength(1);
  });

  // All valid geography types, each with a well-shaped GEOID for its type
  it.each([
    ['nation', '0'],
    ['state', '01'],
    ['county', '01001'],
    ['cd', '0101'],
    ['place', '0107000'],
    ['cbsa', '13820'],
    ['tribal', '2430R'],
  ])('accepts valid geography type "%s" with a well-shaped id', async (geoType, geoId) => {
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: geoType, id: geoId }, ctx);
    expect(result.geography.type).toBe(geoType);
  });

  // Invalid geography type throws
  it('throws ValidationError for unrecognised geography type', async () => {
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    await expect(
      geographySummaryResource.handler({ type: 'zipcode', id: '98101' }, ctx),
    ).rejects.toThrow(/Invalid geography type/);
  });

  it('throws ValidationError for empty string type', async () => {
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    await expect(geographySummaryResource.handler({ type: '', id: '28' }, ctx)).rejects.toThrow();
  });

  /*
   * A mis-shaped or nonexistent GEOID used to return an all-zero success, which
   * an agent cannot tell apart from a geography that genuinely has no coverage.
   */
  describe('GEOID validation', () => {
    it('separates malformed tribal GEOIDs from well-formed IDs without Area Table rows', async () => {
      const ctx = createMockContext({ errors: geographySummaryResource.errors });
      await expect(
        geographySummaryResource.handler({ type: 'tribal', id: '2430r' }, ctx),
      ).rejects.toMatchObject({ code: JsonRpcErrorCode.ValidationError });
      expect(mockGetAreaSegments).not.toHaveBeenCalled();
      mockGetAreaSegments.mockResolvedValue([]);
      await expect(
        geographySummaryResource.handler({ type: 'tribal', id: '9999R' }, ctx),
      ).rejects.toMatchObject({ code: JsonRpcErrorCode.NotFound });
    });
    it.each([
      ['state', '0601'],
      ['county', '06'],
      ['cd', '06037'],
      ['cbsa', '310'],
      ['place', '06440'],
    ])(
      'rejects geography type "%s" with mis-shaped id "%s" before querying',
      async (geoType, geoId) => {
        const ctx = createMockContext({ errors: geographySummaryResource.errors });
        await expect(
          geographySummaryResource.handler({ type: geoType, id: geoId }, ctx),
        ).rejects.toMatchObject({ code: JsonRpcErrorCode.ValidationError });
        expect(mockGetAreaSegments).not.toHaveBeenCalled();
      },
    );

    it('names the county-FIPS correction when a 5-digit id is read as a state', async () => {
      const ctx = createMockContext({ errors: geographySummaryResource.errors });
      await expect(
        geographySummaryResource.handler({ type: 'state', id: '06037' }, ctx),
      ).rejects.toThrow(/county FIPS/);
    });

    it('rejects a non-numeric id', async () => {
      const ctx = createMockContext({ errors: geographySummaryResource.errors });
      await expect(
        geographySummaryResource.handler({ type: 'state', id: 'CA' }, ctx),
      ).rejects.toThrow(/not all digits/);
    });

    it('returns not-found naming 2021-06-30, cross-filing changes, fcc_search_geographies, and fcc_get_coverage_summary without format blame', async () => {
      mockGetAreaSegments.mockResolvedValue([]);
      mockGetGeographyName.mockResolvedValue(undefined);
      const ctx = createMockContext({ errors: geographySummaryResource.errors });
      await expect(
        geographySummaryResource.handler({ type: 'county', id: '02261' }, ctx),
      ).rejects.toMatchObject({
        code: JsonRpcErrorCode.NotFound,
        message: expect.stringContaining('2021-06-30'),
        data: {
          reason: 'geography_not_found',
          recovery: {
            hint: expect.stringContaining('fcc_search_geographies'),
          },
        },
      });
      let caught: unknown;
      try {
        await geographySummaryResource.handler({ type: 'county', id: '02261' }, ctx);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      const { message, data } = caught as {
        message: string;
        data?: { recovery?: { hint?: string } };
      };
      const hint = data?.recovery?.hint ?? '';
      expect(message).toContain('2021-06-30');
      expect(message).toContain('differ between Form 477 filings');
      expect(hint).toContain('fcc_search_geographies');
      expect(hint).toContain('as_of_date="2021-06-30"');
      expect(hint).toContain('fcc_get_coverage_summary');
      expect(`${message} ${hint}`).not.toMatch(/format|invalid|matches no geography/i);
    });

    it('keeps a genuinely zero-population geography distinct from a nonexistent one', async () => {
      mockGetAreaSegments.mockResolvedValue([
        {
          urbanRural: 'R' as const,
          tribal: 'N' as const,
          population: {
            noCoverage: 0,
            oneProvider: 0,
            twoProviders: 0,
            threeOrMore: 0,
            total: 0,
          },
          coveragePct: 0,
          unservedPct: 0,
          competitivePct: 0,
        },
      ]);
      const ctx = createMockContext({ errors: geographySummaryResource.errors });
      const result = await geographySummaryResource.handler({ type: 'county', id: '28049' }, ctx);
      expect(result.population.total).toBe(0);
      expect(
        JSON.parse(JSON.stringify(geographySummaryResource.output!.parse(result))),
      ).toMatchObject({
        techFilter: 'acfosw',
        speedDownMbps: 25,
        population: { total: 0 },
      });
      expect(result.segments).toHaveLength(1);
    });

    it('reaches the service for nation-level reads, which carry no shape rule', async () => {
      const ctx = createMockContext({ errors: geographySummaryResource.errors });
      const result = await geographySummaryResource.handler({ type: 'nation', id: '0' }, ctx);
      expect(result.geography.id).toBe('0');
      expect(mockGetAreaSegments).toHaveBeenCalled();
    });
  });

  // Percentages are computed correctly
  it('computes coveragePct, unservedPct, and competitivePct from segments', async () => {
    mockGetAreaSegments.mockResolvedValue([
      {
        urbanRural: 'U' as const,
        tribal: 'N' as const,
        population: {
          noCoverage: 0,
          oneProvider: 0,
          twoProviders: 40000,
          threeOrMore: 60000,
          total: 100000,
        },
        coveragePct: 100,
        unservedPct: 0,
        competitivePct: 100,
      },
    ]);
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'state', id: '06' }, ctx);
    expect(result.unservedPct).toBe(0);
    expect(result.coveragePct).toBe(100);
    expect(result.competitivePct).toBe(100);
  });

  it('returns zero percentages when total population is 0', async () => {
    mockGetAreaSegments.mockResolvedValue([
      {
        urbanRural: 'R' as const,
        tribal: 'N' as const,
        population: {
          noCoverage: 0,
          oneProvider: 0,
          twoProviders: 0,
          threeOrMore: 0,
          total: 0,
        },
        coveragePct: 0,
        unservedPct: 0,
        competitivePct: 0,
      },
    ]);
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'state', id: '00' }, ctx);
    expect(result.coveragePct).toBe(0);
    expect(result.unservedPct).toBe(0);
    expect(result.competitivePct).toBe(0);
  });

  // Aggregates multiple segments
  it('aggregates population across multiple segments', async () => {
    const seg2 = {
      ...MOCK_SEGMENT,
      urbanRural: 'U' as const,
      population: {
        noCoverage: 10000,
        oneProvider: 20000,
        twoProviders: 30000,
        threeOrMore: 40000,
        total: 100000,
      },
    };
    mockGetAreaSegments.mockResolvedValue([MOCK_SEGMENT, seg2]);
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'state', id: '28' }, ctx);
    expect(result.population.total).toBe(200000);
    expect(result.population.noCoverage).toBe(60000);
    expect(result.segments).toHaveLength(2);
  });

  // Geography name failure is non-fatal
  it('continues without geography name if getGeographyName rejects', async () => {
    mockGetGeographyName.mockRejectedValue(new Error('lookup failed'));
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'state', id: '28' }, ctx);
    expect(result.geography.name).toBeUndefined();
    expect(
      JSON.parse(JSON.stringify(geographySummaryResource.output!.parse(result))),
    ).toMatchObject({
      techFilter: 'acfosw',
      speedDownMbps: 25,
      notice: expect.stringContaining('unavailable'),
    });
    expect(result.population.total).toBe(100000);
  });

  // Segment shape in output
  it('maps segment urbanRural and tribal fields correctly', async () => {
    const tribalSeg = {
      ...MOCK_SEGMENT,
      urbanRural: 'R' as const,
      tribal: 'T' as const,
    };
    mockGetAreaSegments.mockResolvedValue([tribalSeg]);
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'tribal', id: '2430R' }, ctx);
    expect(result.segments[0]!.urbanRural).toBe('R');
    expect(result.segments[0]!.tribal).toBe('T');
  });

  // Percentages rounded to 1 decimal
  it('rounds percentages to one decimal place', async () => {
    mockGetAreaSegments.mockResolvedValue([
      {
        urbanRural: 'R' as const,
        tribal: 'N' as const,
        population: {
          noCoverage: 1,
          oneProvider: 0,
          twoProviders: 0,
          threeOrMore: 2,
          total: 3,
        },
        coveragePct: 66.7,
        unservedPct: 33.3,
        competitivePct: 66.7,
      },
    ]);
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'state', id: '01' }, ctx);
    // 1/3 = 33.333... → 33.3
    const decimalPlaces = (result.unservedPct.toString().split('.')[1] ?? '').length;
    expect(decimalPlaces).toBeLessThanOrEqual(1);
  });

  // Security — injection-like type string
  it('throws on type strings that contain path traversal characters', async () => {
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    await expect(
      geographySummaryResource.handler({ type: '../etc/passwd', id: '28' }, ctx),
    ).rejects.toThrow(/Invalid geography type/);
  });

  it('throws on type string with SQL-injection-like content', async () => {
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    await expect(
      geographySummaryResource.handler({ type: "state' OR '1'='1", id: '28' }, ctx),
    ).rejects.toThrow(/Invalid geography type/);
  });

  // Security — no secret values in output
  it('does not expose environment variable names in output', async () => {
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'state', id: '28' }, ctx);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/API_KEY/i);
    expect(serialized).not.toMatch(/FCC_BDC/i);
    expect(serialized).not.toMatch(/PASSWORD/i);
  });

  // dataVintage always present
  it('includes dataVintage in output', async () => {
    const ctx = createMockContext({ errors: geographySummaryResource.errors });
    const result = await geographySummaryResource.handler({ type: 'state', id: '28' }, ctx);
    expect(typeof result.dataVintage).toBe('string');
    expect(result.dataVintage.length).toBeGreaterThan(0);
  });
});
