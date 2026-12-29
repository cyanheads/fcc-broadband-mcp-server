/**
 * @fileoverview FCC Open Data (Socrata) service — wraps opendata.fcc.gov for Form 477 data.
 * Provides access to block-level deployment, area coverage summaries, and provider data.
 * Area coverage, block deployments and provider profiles support earlier filings. Provider search uses June 2021.
 * @module services/open-data/open-data-service
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import {
  JsonRpcErrorCode,
  McpError,
  serializationError,
  serviceUnavailable,
} from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { defaultIsTransient, httpErrorFromResponse, withRetry } from '@cyanheads/mcp-ts-core/utils';
import type { ServerConfig } from '@/config/server-config.js';
import {
  AREA_TABLE_BY_DATE,
  type AreaFilingDate,
  DEPLOYMENT_TABLE_BY_DATE,
  LATEST_AREA_FILING_DATE,
  PROVIDER_TABLE_BY_DATE,
} from './area-filing-periods.js';
import { Form477Mirror, type MirroredDeploymentRow } from './mirror/form477-mirror.js';
import { MAX_PROVIDER_SEARCH_ROWS, MAX_SCAN_ROWS } from './mirror/stores.js';
import { foldSearchName } from './name-fold.js';
import { type NameAvailability, readOptionalNames } from './name-lookup.js';
import { getProviderIndex } from './provider-index.js';
import {
  type AreaScanResult,
  type AreaSegment,
  type AreaStats,
  DATASET_IDS,
  type DeploymentRecord,
  DOWNLOAD_SPEED_TIER_COLUMNS,
  GEOGRAPHY_TYPES,
  type GeographyMatch,
  type GeographySearchResult,
  PROVIDER_SUMMARY_ROLLUP_TECHS,
  type ProviderSearchFilters,
  type ProviderSearchResult,
  type ProviderSummary,
  type ProviderTechnologyPopulation,
  type RawAreaRow,
  type RawDeploymentRow,
  type RawGeographyRow,
  type RawProviderRow,
  type RawProviderSummaryRow,
  sortDeploymentRecords,
  UPLOAD_SPEED_TIER_COLUMNS,
} from './types.js';

const BASE_URL = 'https://opendata.fcc.gov/resource';
const TIMEOUT_MS = 30_000;
const DEFAULT_LIMIT = 1000;
const MAX_LIMIT = 50000;

/** Fold and escape literal characters in a Socrata unaccent(upper(col)) contains predicate. */
function soqlContainsFragment(fragment: string): string {
  return foldSearchName(fragment)
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '\\%')
    .replaceAll('_', '\\_')
    .replaceAll("'", "''");
}

/**
 * Exact-ID FCC queries usually finish in under a second but can take over six.
 * Share one ten-second budget across batches, including the response body read.
 */
const DEPLOYMENT_IDENTITY_BUDGET_MS = 10_000;
const DEPLOYMENT_IDENTITY_BATCH_SIZE = 100;
const LEGACY_IDENTITY_UNAVAILABLE_NOTICE =
  'FCC registration numbers and DBA names are temporarily unavailable for some mirrored offerings. Retry to fetch the missing details.';
const deploymentIdentityRows = z.array(
  z.object({
    sid: z.string(),
    frn: z.string().nullish(),
    dbaname: z.string().nullish(),
  }),
);

/** Shared post-read filter for live and mirrored block deployment rows. */
function matchesDeploymentFilters(
  row: RawDeploymentRow,
  techSet: ReadonlySet<string> | undefined,
  minSpeedDown: number | undefined,
  consumer: boolean | undefined,
): boolean {
  if (techSet && !techSet.has(row.techcode ?? '')) return false;
  if (minSpeedDown !== undefined) {
    const maxDown = Number.parseFloat(row.maxaddown ?? '');
    if (!(maxDown >= minSpeedDown)) return false;
  }
  if (consumer === true && row.consumer !== '1') return false;
  if (consumer === false && row.business !== '1') return false;
  return true;
}

/**
 * Raw Area Table rows one type-wide scan may read before grouping. Bound to the
 * mirror's per-store ceiling so both serving paths stop at the same number: the
 * mirror store rejects any query above it outright, and the live pager stops
 * there. Sized against the June 2021 Form 477 snapshot, whose broadest
 * type-wide scan — `place`, `tech='acfosw'`, one speed tier, no urban/rural
 * filter — is 43,223 rows; the snapshot is frozen, so that headroom is fixed.
 * A scan that does reach the ceiling comes back `scanTruncated: true` rather
 * than as a silent prefix.
 */
const MAX_AREA_SCAN_ROWS = MAX_SCAN_ROWS;

/**
 * Accumulates area table rows into a per-id stats map. When segment filters
 * are supplied, every ID present in `rows` still receives an entry (with zero
 * counts if no row matched the selected segment) so callers can distinguish
 * matched empty-segment geographies from IDs absent from the Area Table.
 */
function accumulateAreaRows(
  rows: RawAreaRow[],
  filters?: {
    urbanRuralFilter?: 'all' | 'R' | 'U' | undefined;
    tribalFilter?: 'all' | 'T' | 'N' | undefined;
  },
): Map<string, AreaStats> {
  const urbanRural =
    filters?.urbanRuralFilter && filters.urbanRuralFilter !== 'all'
      ? filters.urbanRuralFilter
      : undefined;
  const tribal =
    filters?.tribalFilter && filters.tribalFilter !== 'all' ? filters.tribalFilter : undefined;
  const byId = new Map<string, AreaStats>();
  for (const r of rows) {
    const id = r.id ?? '';
    let entry = byId.get(id);
    if (!entry) {
      entry = { id, noCoverage: 0, oneProvider: 0, twoProviders: 0, threeOrMore: 0, total: 0 };
      byId.set(id, entry);
    }
    if (urbanRural && r.urban_rural !== urbanRural) continue;
    if (tribal && r.tribal_non !== tribal) continue;
    const n0 = parseInt(r.has_0 ?? '0', 10);
    const n1 = parseInt(r.has_1 ?? '0', 10);
    const n2 = parseInt(r.has_2 ?? '0', 10);
    const n3 = parseInt(r.has_3more ?? '0', 10);
    entry.noCoverage += n0;
    entry.oneProvider += n1;
    entry.twoProviders += n2;
    entry.threeOrMore += n3;
    entry.total += n0 + n1 + n2 + n3;
  }
  return byId;
}

/** Extract non-negative integer tier counts in FCC threshold order, omitting sparse/malformed values. */
function extractTierPopulation<T extends keyof RawProviderSummaryRow>(
  row: RawProviderSummaryRow | undefined,
  columns: readonly T[],
): Record<string, number> {
  if (!row) return {};
  const tiers: Record<string, number> = {};
  for (const tier of columns) {
    const population = row[tier];
    if (population !== undefined && /^\d+$/.test(population)) {
      tiers[tier] = Number(population);
    }
  }
  return tiers;
}

/**
 * Per-technology download and upload population maps, excluding FCC rollup rows
 * (`all`, `adsl`, `cable`, `other`), sorted by technology code to stay aligned
 * 1:1 with `techCodes`.
 */
function buildTechnologyPopulation(rows: RawProviderSummaryRow[]): ProviderTechnologyPopulation[] {
  const byTech = new Map<string, RawProviderSummaryRow>();
  for (const row of rows) {
    const tech = row.tech ?? '';
    if (!tech || PROVIDER_SUMMARY_ROLLUP_TECHS.has(tech)) continue;
    if (!byTech.has(tech)) byTech.set(tech, row);
  }
  return [...byTech.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([techCode, row]) => ({
      techCode,
      speedTierPopulation: extractTierPopulation(row, DOWNLOAD_SPEED_TIER_COLUMNS),
      uploadSpeedTierPopulation: extractTierPopulation(row, UPLOAD_SPEED_TIER_COLUMNS),
    }));
}

/**
 * Normalizes one holding company's provider-summary rows across live and mirror paths.
 * National totals come from the `tech='all'` rollup row so overlapping technologies are
 * counted once each; individual technologies are kept alongside in `technologyPopulation`.
 */
function buildProviderSummary(
  hoconum: string,
  holdingCompanyName: string,
  rows: RawProviderSummaryRow[],
): ProviderSummary {
  const rollup = rows.find((row) => row.tech === 'all');
  const technologyPopulation = buildTechnologyPopulation(rows);
  return {
    hoconum,
    holdingCompanyName,
    techCodes: technologyPopulation.map((entry) => entry.techCode),
    speedTierPopulation: extractTierPopulation(rollup, DOWNLOAD_SPEED_TIER_COLUMNS),
    uploadSpeedTierPopulation: extractTierPopulation(rollup, UPLOAD_SPEED_TIER_COLUMNS),
    technologyPopulation,
  };
}

/** Query parameters for a Socrata SoQL request. */
interface SoqlParams {
  $group?: string;
  $limit?: number;
  $offset?: number;
  $order?: string;
  $select?: string;
  $where?: string;
  [key: string]: string | number | boolean | undefined;
}

export class OpenDataService {
  constructor(
    readonly config: AppConfig,
    readonly storage: StorageService,
    private readonly _serverConfig: ServerConfig,
    /**
     * Optional local Form 477 mirror (FCC_MIRROR_ENABLED). Each mirror method
     * returns `undefined` when its coverage gate cannot authoritatively serve
     * the request. Provider search falls back to the bundled index, other reads to Socrata.
     */
    private readonly _mirror?: Form477Mirror,
  ) {}

  /**
   * Run one mirror read. `undefined` — mirror disabled, coverage gate declined,
   * or a read failed — selects the fallback. Cancellation always propagates.
   */
  private async fromMirror<T>(
    ctx: Context,
    dataset: string,
    read: (mirror: Form477Mirror) => Promise<T | undefined>,
  ): Promise<T | undefined> {
    if (!this._mirror) return;
    try {
      const result = await read(this._mirror);
      if (result !== undefined) {
        ctx.log.debug('Served from local Form 477 mirror', { dataset });
      }
      return result;
    } catch (error) {
      if (ctx.signal.aborted || (error instanceof Error && error.name === 'AbortError'))
        throw error;
      ctx.log.warning('Form 477 mirror read failed — using fallback', {
        dataset,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }
  }

  private fromAreaMirror<T>(
    asOfDate: AreaFilingDate,
    ctx: Context,
    read: (mirror: Form477Mirror) => Promise<T | undefined>,
  ): Promise<T | undefined> | undefined {
    return asOfDate === LATEST_AREA_FILING_DATE ? this.fromMirror(ctx, 'area', read) : undefined;
  }

  /**
   * Releases the local mirror's SQLite handles. A no-op when the mirror is
   * disabled, and safe on a store that was never opened.
   */
  async close(): Promise<void> {
    await this._mirror?.close();
  }

  private buildUrl(datasetId: string, params: SoqlParams): string {
    const url = new URL(`${BASE_URL}/${datasetId}.json`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
    if (this._serverConfig.opendataAppToken) {
      url.searchParams.set('$$app_token', this._serverConfig.opendataAppToken);
    }
    return url.toString();
  }

  /**
   * Fetches and parses one Socrata JSON response with a 30s deadline and retry.
   *
   * A deadline abort is classified into an `McpError(Timeout)` at this choke
   * point — the raw `AbortError` thrown by fetch is a non-`McpError`, which
   * `withRetry`'s default predicate always treats as transient. By default the
   * classified error keeps the transient `Timeout` code (retries preserved for
   * cheap point queries hitting a Socrata hiccup); callers running known
   * load-bound queries pass `timeoutError` to fail fast with
   * `data.retryable: false` and an actionable recovery hint.
   */
  private fetchJson<T>(
    url: string,
    ctx: Context,
    opts?: { timeoutError?: () => McpError; maxRetries?: number },
  ): Promise<T[]> {
    return withRetry(
      async () => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
        const signal = ctx.signal
          ? AbortSignal.any([ctx.signal, controller.signal])
          : controller.signal;

        let text: string;
        try {
          signal.throwIfAborted();
          const response = await fetch(url, { signal });
          if (!response.ok) {
            throw await httpErrorFromResponse(response, { service: 'FCC Open Data' });
          }
          text = await response.text();
          signal.throwIfAborted();
        } catch (error) {
          ctx.signal?.throwIfAborted();
          if (controller.signal.aborted && defaultIsTransient(error)) {
            throw (
              opts?.timeoutError?.() ??
              new McpError(
                JsonRpcErrorCode.Timeout,
                `FCC Open Data request timed out after ${TIMEOUT_MS / 1000}s.`,
                undefined,
                { cause: error },
              )
            );
          }
          throw error;
        } finally {
          clearTimeout(timeoutId);
        }

        if (/^\s*<(!DOCTYPE\s+html|html[\s>])/i.test(text)) {
          throw serviceUnavailable(
            'FCC Open Data returned HTML — likely rate-limited or temporarily unavailable.',
          );
        }
        try {
          return JSON.parse(text) as T[];
        } catch {
          throw serializationError('FCC Open Data returned invalid JSON.', { retryable: false });
        }
      },
      {
        operation: 'OpenDataService.fetchJson',
        baseDelayMs: 1500,
        signal: ctx.signal,
        ...(opts?.maxRetries !== undefined && { maxRetries: opts.maxRetries }),
      },
    );
  }

  /**
   * Fetches pages of a SoQL query up to `maxRows` rows. `truncated` is true
   * when the pager stopped at the cap without ever reading a short page — that
   * is, without confirming it reached the end of the match — so a caller that
   * aggregates or counts these rows can disclose the partial scan instead of
   * treating the prefix as complete.
   */
  private async fetchPagesUpTo<T>(
    datasetId: string,
    params: SoqlParams,
    ctx: Context,
    maxRows: number,
  ): Promise<{ rows: T[]; truncated: boolean }> {
    const results: T[] = [];
    let offset = 0;
    const limit = Math.min(params.$limit ?? DEFAULT_LIMIT, MAX_LIMIT);
    let reachedEnd = false;

    while (results.length < maxRows) {
      const pageLimit = Math.min(limit, maxRows - results.length);
      const url = this.buildUrl(datasetId, { ...params, $limit: pageLimit, $offset: offset });
      const page = await this.fetchJson<T>(url, ctx);
      results.push(...page);
      if (page.length < pageLimit) {
        reachedEnd = true;
        break;
      }
      offset += pageLimit;
    }

    return { rows: results.slice(0, maxRows), truncated: !reachedEnd };
  }

  /**
   * Fetches all pages of results for a SoQL query, up to `maxRows` rows.
   * Callers that must distinguish a complete read from a capped one use
   * `fetchPagesUpTo` instead.
   */
  private async fetchAllPages<T>(
    datasetId: string,
    params: SoqlParams,
    ctx: Context,
    maxRows = MAX_LIMIT,
  ): Promise<T[]> {
    const { rows } = await this.fetchPagesUpTo<T>(datasetId, params, ctx, maxRows);
    return rows;
  }

  /** Populate confirmed metadata by source row ID, leaving unresolved rows retryable. */
  private async fillLegacyDeploymentIdentity(
    mirror: Form477Mirror,
    rows: MirroredDeploymentRow[],
    ctx: Context,
    notices?: string[],
  ): Promise<void> {
    ctx.signal.throwIfAborted();
    const missing = new Map<string, MirroredDeploymentRow>();
    for (const row of rows) {
      if (row.unresolvedIdentitySid) missing.set(row.unresolvedIdentitySid, row);
    }
    if (missing.size === 0) return;

    const ids = [...missing.keys()];
    const budget = AbortSignal.timeout(DEPLOYMENT_IDENTITY_BUDGET_MS);
    const signal = AbortSignal.any([ctx.signal, budget]);
    const lookupCtx = { ...ctx, signal };
    for (let offset = 0; offset < ids.length; offset += DEPLOYMENT_IDENTITY_BATCH_SIZE) {
      const batch = ids.slice(offset, offset + DEPLOYMENT_IDENTITY_BATCH_SIZE);
      const requested = new Set(batch);
      const soqlIds = batch.map((id) => `'${id.replaceAll("'", "''")}'`).join(',');
      const url = this.buildUrl(DATASET_IDS.DEPLOYMENT, {
        $select: ':id as sid,frn,dbaname',
        $where: `:id in (${soqlIds})`,
        $limit: batch.length,
      });
      let data: unknown[];
      try {
        signal.throwIfAborted();
        data = await this.fetchJson<unknown>(url, lookupCtx, { maxRetries: 0 });
        signal.throwIfAborted();
      } catch (error) {
        ctx.signal.throwIfAborted();
        if (!budget.aborted && !defaultIsTransient(error)) throw error;
        break;
      }
      const parsed = deploymentIdentityRows.safeParse(data);
      if (!parsed.success) break;
      const matches = parsed.data.filter(({ sid }) => requested.has(sid));
      if (matches.length === 0) continue;
      try {
        await mirror.saveDeploymentIdentity(matches);
      } catch (error) {
        ctx.signal.throwIfAborted();
        const code = error instanceof Error && 'code' in error ? error.code : undefined;
        if (
          typeof code !== 'string' ||
          !/^SQLITE_(?:BUSY|LOCKED|READONLY|FULL|IOERR)(?:_|$)/.test(code)
        ) {
          throw error;
        }
        ctx.log.warning('Could not cache FCC provider identity in the local mirror', { code });
      }
      ctx.signal.throwIfAborted();
      for (const { sid, frn, dbaname } of matches) {
        const row = missing.get(sid);
        if (!row) continue;
        if (frn) row.frn = frn;
        if (dbaname) row.dbaname = dbaname;
        missing.delete(sid);
      }
    }
    if (missing.size > 0) {
      if (notices) {
        notices.push(LEGACY_IDENTITY_UNAVAILABLE_NOTICE);
      } else {
        ctx.enrich.notice(LEGACY_IDENTITY_UNAVAILABLE_NOTICE);
      }
    }
  }

  /**
   * Fetches deployment records for one or more 2010 census blocks.
   * Reads unfiltered by blockcode on both mirror and live paths so callers can
   * distinguish unfiled blocks from filtered-out offerings via `options.filedBlocks`,
   * applies one shared filter in memory, runs legacy mirror identity backfill
   * strictly on post-filter rows, and returns deterministically sorted records.
   */
  async getDeploymentByBlock(
    blockFips: string | readonly string[],
    options: {
      asOfDate?: AreaFilingDate;
      techCodes?: string[];
      minSpeedDown?: number;
      consumer?: boolean;
      filedBlocks?: Set<string>;
      notices?: string[];
    },
    ctx: Context,
  ): Promise<DeploymentRecord[]> {
    ctx.signal.throwIfAborted();
    const requestedBlocks = typeof blockFips === 'string' ? [blockFips] : [...new Set(blockFips)];
    const [onlyBlock] = requestedBlocks;
    if (onlyBlock === undefined) return [];
    const fallbackBlock = requestedBlocks.length === 1 ? onlyBlock : '';

    const asOfDate = options.asOfDate ?? LATEST_AREA_FILING_DATE;
    const local =
      asOfDate === LATEST_AREA_FILING_DATE
        ? await this.fromMirror(ctx, 'deployment', async (mirror) => {
            const rows = await mirror.deploymentByBlock(requestedBlocks);
            return rows ? { mirror, rows } : undefined;
          })
        : undefined;

    let rawRows: RawDeploymentRow[];
    if (local) {
      rawRows = local.rows;
    } else {
      const where =
        requestedBlocks.length === 1
          ? `blockcode='${requestedBlocks[0]}'`
          : `blockcode in (${requestedBlocks.map((b) => `'${b}'`).join(',')})`;
      const page = await this.fetchPagesUpTo<RawDeploymentRow>(
        DEPLOYMENT_TABLE_BY_DATE[asOfDate],
        {
          $where: where,
          $order: ':id',
          $limit: MAX_LIMIT,
        },
        ctx,
        MAX_LIMIT,
      );
      rawRows = page.rows;
    }

    if (options.filedBlocks) {
      for (const row of rawRows) {
        const code = row.blockcode ?? fallbackBlock;
        if (code) options.filedBlocks.add(code);
      }
    }

    const techSet = options.techCodes?.length ? new Set(options.techCodes) : undefined;
    const filteredRows = rawRows.filter((row) =>
      matchesDeploymentFilters(row, techSet, options.minSpeedDown, options.consumer),
    );

    if (local && filteredRows.length > 0) {
      await this.fillLegacyDeploymentIdentity(
        local.mirror,
        filteredRows as MirroredDeploymentRow[],
        ctx,
        options.notices,
      );
    }

    if (filteredRows.length === 0) {
      return [];
    }

    const mapped = filteredRows.map((r) => {
      const maxDownloadMbps = Number.parseFloat(r.maxaddown ?? '0');
      const maxUploadMbps = Number.parseFloat(r.maxadup ?? '0');
      return {
        blockFips: r.blockcode ?? fallbackBlock,
        providerId: r.provider_id ?? '',
        providerName: r.providername ?? '',
        ...(r.frn && { frn: r.frn }),
        ...(r.dbaname && { dbaName: r.dbaname }),
        holdingCompanyName: r.holdingcompanyname ?? '',
        hoconum: r.hoconum ?? '',
        stateAbbr: r.stateabbr ?? '',
        techCode: r.techcode ?? '',
        maxDownloadMbps: Number.isNaN(maxDownloadMbps) ? 0 : maxDownloadMbps,
        maxUploadMbps: Number.isNaN(maxUploadMbps) ? 0 : maxUploadMbps,
        consumer: r.consumer === '1',
        business: r.business === '1',
      };
    });

    return sortDeploymentRecords(mapped, requestedBlocks);
  }

  /**
   * Fetches area table rows for a geography and aggregates them into segments.
   */
  async getAreaSegments(
    options: {
      asOfDate?: AreaFilingDate;
      geographyType: string;
      geographyId?: string;
      techFilter: string;
      speedDown: string;
      urbanRuralFilter?: 'all' | 'R' | 'U';
      tribalFilter?: 'all' | 'T' | 'N';
    },
    ctx: Context,
  ): Promise<AreaSegment[]> {
    const asOfDate = options.asOfDate ?? LATEST_AREA_FILING_DATE;
    const geographyId = options.geographyType === 'nation' ? '0' : (options.geographyId ?? '');

    let rows = await this.fromAreaMirror(asOfDate, ctx, (m) =>
      m.areaSegments({ ...options, geographyId }),
    );
    if (!rows) {
      const conditions: string[] = [
        `type='${options.geographyType}'`,
        `id='${geographyId}'`,
        `tech='${options.techFilter}'`,
        `speed='${options.speedDown}'`,
      ];

      if (options.urbanRuralFilter && options.urbanRuralFilter !== 'all') {
        conditions.push(`urban_rural='${options.urbanRuralFilter}'`);
      }
      if (options.tribalFilter && options.tribalFilter !== 'all') {
        conditions.push(`tribal_non='${options.tribalFilter}'`);
      }

      rows = await this.fetchAllPages<RawAreaRow>(
        AREA_TABLE_BY_DATE[asOfDate],
        {
          $where: conditions.join(' AND '),
          $limit: 100,
        },
        ctx,
      );
    }

    if (rows.length === 0) {
      return [];
    }

    return rows.map((r) => {
      const noCoverage = parseInt(r.has_0 ?? '0', 10);
      const oneProvider = parseInt(r.has_1 ?? '0', 10);
      const twoProviders = parseInt(r.has_2 ?? '0', 10);
      const threeOrMore = parseInt(r.has_3more ?? '0', 10);
      const total = noCoverage + oneProvider + twoProviders + threeOrMore;
      const covered = total - noCoverage;
      const competitive = twoProviders + threeOrMore;

      return {
        urbanRural: (r.urban_rural ?? 'U') as 'R' | 'U',
        tribal: (r.tribal_non ?? 'N') as 'T' | 'N',
        population: {
          noCoverage,
          oneProvider,
          twoProviders,
          threeOrMore,
          total,
        },
        coveragePct: total > 0 ? (covered / total) * 100 : 0,
        unservedPct: total > 0 ? (noCoverage / total) * 100 : 0,
        competitivePct: total > 0 ? (competitive / total) * 100 : 0,
      };
    });
  }

  /**
   * Aggregates every segment in sequential batches of at most 50 geography
   * IDs, sharing the caller's deadline across all batches and retries.
   * Segment filtering runs in memory over the unfiltered batch rows so both
   * live and mirror paths distinguish matched zero-population segments from
   * unmatched IDs without issuing an extra request.
   */
  async getAreaStatsBatch(
    options: {
      asOfDate?: AreaFilingDate;
      geographyType: string;
      geographyIds: string[];
      techFilter: string;
      speedDown: string;
      urbanRuralFilter?: 'all' | 'R' | 'U';
      tribalFilter?: 'all' | 'T' | 'N';
    },
    ctx: Context,
  ): Promise<
    Array<{
      id: string;
      type: string;
      tech: string;
      speed: string;
      noCoverage: number;
      oneProvider: number;
      twoProviders: number;
      threeOrMore: number;
      total: number;
    }>
  > {
    const asOfDate = options.asOfDate ?? LATEST_AREA_FILING_DATE;
    const rows: RawAreaRow[] = [];
    for (let offset = 0; offset < options.geographyIds.length; offset += 50) {
      ctx.signal.throwIfAborted();
      const geographyIds = options.geographyIds.slice(offset, offset + 50);
      let batch = await this.fromAreaMirror(asOfDate, ctx, (m) =>
        m.areaStatsBatch({ ...options, geographyIds }),
      );
      if (!batch) {
        const idList = geographyIds.map((id) => `'${id}'`).join(',');
        const conditions: string[] = [
          `type='${options.geographyType}'`,
          `id IN (${idList})`,
          `tech='${options.techFilter}'`,
          `speed='${options.speedDown}'`,
        ];

        batch = await this.fetchAllPages<RawAreaRow>(
          AREA_TABLE_BY_DATE[asOfDate],
          {
            $where: conditions.join(' AND '),
            $limit: DEFAULT_LIMIT,
          },
          ctx,
          MAX_LIMIT,
        );
      }
      rows.push(...batch);
    }

    const byId = accumulateAreaRows(rows, {
      urbanRuralFilter: options.urbanRuralFilter,
      tribalFilter: options.tribalFilter,
    });
    return Array.from(byId.values()).map((e) => ({
      ...e,
      type: options.geographyType,
      tech: options.techFilter,
      speed: options.speedDown,
    }));
  }

  /**
   * Scans every area table row matching a geography type and groups them by
   * GEOID under the caller's deadline. The scan runs to the end of
   * the match or to `MAX_AREA_SCAN_ROWS`, and reports which of the two it was
   * so the caller can disclose an incomplete scan instead of ranking a prefix.
   */
  async getAreaStatsByType(
    options: {
      asOfDate?: AreaFilingDate;
      geographyType: string;
      techFilter: string;
      speedDown: string;
      urbanRuralFilter?: 'all' | 'R' | 'U';
      tribalFilter?: 'all' | 'T' | 'N';
      stateFipsPrefix?: string;
      cbsaState?: string;
    },
    ctx: Context,
  ): Promise<AreaScanResult> {
    const asOfDate = options.asOfDate ?? LATEST_AREA_FILING_DATE;
    const mirrored = await this.fromAreaMirror(asOfDate, ctx, (m) =>
      m.areaStatsByType({ ...options, maxRows: MAX_AREA_SCAN_ROWS }),
    );

    let rows: RawAreaRow[];
    let scanTruncated: boolean;

    if (mirrored) {
      // The store reports the full match count alongside the page it returned,
      // so the mirror path knows exactly what it left behind.
      rows = mirrored.rows;
      scanTruncated = mirrored.total > mirrored.rows.length;
    } else {
      const conditions: string[] = [
        `type='${options.geographyType}'`,
        `tech='${options.techFilter}'`,
        `speed='${options.speedDown}'`,
      ];

      if (options.urbanRuralFilter && options.urbanRuralFilter !== 'all') {
        conditions.push(`urban_rural='${options.urbanRuralFilter}'`);
      }

      if (options.tribalFilter && options.tribalFilter !== 'all') {
        conditions.push(`tribal_non='${options.tribalFilter}'`);
      }

      if (options.stateFipsPrefix) {
        conditions.push(`id LIKE '${options.stateFipsPrefix}%'`);
      }

      const page = await this.fetchPagesUpTo<RawAreaRow>(
        AREA_TABLE_BY_DATE[asOfDate],
        {
          $where: conditions.join(' AND '),
          $order: ':id',
          $limit: MAX_AREA_SCAN_ROWS,
        },
        ctx,
        MAX_AREA_SCAN_ROWS,
      );
      rows = page.rows;
      scanTruncated = page.truncated;
    }

    if (scanTruncated) {
      ctx.log.warning('Area table scan stopped at the row ceiling', {
        geographyType: options.geographyType,
        scanRowCap: MAX_AREA_SCAN_ROWS,
      });
    }

    let stats = Array.from(accumulateAreaRows(rows).values());
    let cbsaMembership: AreaScanResult['cbsaMembership'];
    if (options.cbsaState) {
      const lookup = await this.fetchPagesUpTo<RawGeographyRow>(
        DATASET_IDS.GEOGRAPHY_LOOKUP,
        {
          $where: `year='${asOfDate.slice(0, 4)}' AND type='cbsa'`,
          $select: 'geoid,name',
          $group: 'geoid,name',
          $order: 'geoid,name',
        },
        ctx,
        MAX_LIMIT,
      );
      if (lookup.truncated) {
        throw serviceUnavailable(
          'FCC CBSA membership lookup did not return the complete filing-year index.',
        );
      }
      const titles = new Map(lookup.rows.map((row) => [row.geoid, row.name]));
      const names = new Map<string, string>();
      const unresolvedIds: string[] = [];
      for (const { id } of stats) {
        const title = titles.get(id);
        const suffix = title?.match(/,\s*([A-Z]{2}(?:-[A-Z]{2})*)$/)?.[1];
        if (title && suffix) {
          if (suffix.split('-').includes(options.cbsaState)) names.set(id, title);
        } else {
          unresolvedIds.push(id);
        }
      }
      stats = stats.filter(({ id }) => names.has(id));
      cbsaMembership = { names, unresolvedIds: unresolvedIds.sort() };
    }

    return {
      stats,
      ...(cbsaMembership && { cbsaMembership }),
      scanTruncated,
      scanRowCap: MAX_AREA_SCAN_ROWS,
    };
  }

  /** Match filing rows before grouping. Filters never narrow a company's national footprint. */
  async searchProviders(
    options: ProviderSearchFilters & { limit?: number; offset?: number },
    ctx: Context,
  ): Promise<ProviderSearchResult> {
    ctx.signal.throwIfAborted();
    const mirrored = await this.fromMirror(ctx, 'provider-dimension', (m) =>
      m.searchProviders({ ...options, rowLimit: MAX_PROVIDER_SEARCH_ROWS, signal: ctx.signal }),
    );
    ctx.signal.throwIfAborted();
    const matches = new Map<string, string>();
    for (const row of mirrored ?? getProviderIndex().search(options)) {
      if (row.hoconum && !matches.has(row.hoconum)) {
        matches.set(row.hoconum, row.holdingcompanyname ?? '');
      }
    }
    const offset = options.offset ?? 0;
    const page = [...matches]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(offset, offset + (options.limit ?? 50));
    if (!page.length) return { matched: matches.size, providers: [] };
    const local =
      mirrored &&
      (await this.fromMirror(ctx, 'provider-dimension', (m) =>
        m.providerFootprints(page.map(([hoconum]) => hoconum)),
      ));
    ctx.signal.throwIfAborted();
    return {
      matched: matches.size,
      providers: page.map(([hoconum, holdingCompanyName]) => {
        // A matched deployment always has a state and a technology.
        const mirroredFootprint = local?.get(hoconum);
        const footprint =
          mirroredFootprint?.states.length && mirroredFootprint.techs.length
            ? mirroredFootprint
            : getProviderIndex().footprints.get(hoconum);
        if (!footprint) {
          throw serviceUnavailable(
            'The June 2021 provider indexes disagree. Check the local Form 477 mirror.',
          );
        }
        return {
          hoconum,
          holdingCompanyName,
          statesServed: [...footprint.states],
          techCodes: [...footprint.techs],
        };
      }),
    };
  }
  /**
   * Fetches the national profile for one holding company at a Form 477 filing
   * date: its name from that filing's deployment table, its covered population
   * (all-technology rollup and per-technology rows) and technology codes from
   * that filing's provider summary table. `null` when no deployment row in that
   * filing carries the hoconum.
   *
   * June 2021 (`2021-06-30`) serves from the local mirror when enabled and
   * covered; earlier filings always bypass the June 2021 mirror and run two
   * parallel live point queries (`Promise.all`) against that filing's
   * Deployment Table and Provider Table.
   *
   * Both queries are single-key point lookups — no `GROUP BY`. Grouping the
   * 78M-row deployment table by one hoconum is bounded by how many rows match
   * before grouping, not by the filter's selectivity, so it runs for tens of
   * seconds on the large multi-state carriers most likely to be looked up
   * (issue #29). The name needs one row and no aggregation, and the technology
   * codes are already in the summary rows fetched alongside it.
   *
   * `hoconum` is interpolated directly: the tool schema constrains it to digits
   * before it reaches here, matching both text (2016–2017) and numeric
   * (2018–2021) columns on Socrata.
   */
  async getProviderSummary(
    hoconum: string,
    ctx: Context,
    asOfDate: AreaFilingDate = LATEST_AREA_FILING_DATE,
  ): Promise<ProviderSummary | null> {
    if (asOfDate === LATEST_AREA_FILING_DATE) {
      const fromMirror = await this.fromMirror(ctx, 'provider-summary', (m) =>
        m.providerSummary(hoconum),
      );
      if (fromMirror !== undefined) {
        if (fromMirror === null) return null;
        return buildProviderSummary(hoconum, fromMirror.holdingCompanyName, fromMirror.summaryRows);
      }
    }

    /*
     * A deadline here is not a transient hiccup — these are sub-second point
     * queries, so a 30s breach means the dataset will not serve them, and three
     * more attempts only spend two minutes reaching the same answer (issue #14
     * on searchProviders, same amplification).
     */
    const timeoutError = () =>
      new McpError(
        JsonRpcErrorCode.Timeout,
        `FCC Open Data provider lookup timed out after ${TIMEOUT_MS / 1000}s — retrying will not help.`,
        {
          reason: 'live_provider_timeout',
          retryable: false,
          recovery: {
            hint:
              asOfDate === LATEST_AREA_FILING_DATE
                ? 'FCC Open Data is not serving this lookup right now; try again later. Operators can enable the local Form 477 mirror (FCC_MIRROR_ENABLED=true) to serve June 2021 provider profiles locally.'
                : 'FCC Open Data is not serving this historical filing lookup right now; try again later.',
          },
        },
      );

    const nameUrl = this.buildUrl(DEPLOYMENT_TABLE_BY_DATE[asOfDate], {
      $select: 'hoconum,holdingcompanyname',
      $where: `hoconum='${hoconum}'`,
      $limit: 1,
    });
    const summaryUrl = this.buildUrl(PROVIDER_TABLE_BY_DATE[asOfDate], {
      $where: `hoconum='${hoconum}'`,
      $limit: DEFAULT_LIMIT,
    });

    const [nameRows, summaryRows] = await Promise.all([
      this.fetchJson<RawProviderRow>(nameUrl, ctx, { timeoutError }),
      this.fetchJson<RawProviderSummaryRow>(summaryUrl, ctx, { timeoutError }),
    ]);

    if (nameRows.length === 0) {
      return null;
    }

    return buildProviderSummary(hoconum, nameRows[0]?.holdingcompanyname ?? '', summaryRows);
  }

  /**
   * Searches distinct geography names for a Form 477 filing year with one-row lookahead.
   * Always live: the optional mirror does not retain the geography lookup's year column.
   */
  async searchGeographies(
    options: {
      asOfDate?: AreaFilingDate;
      name: string;
      geographyType?: GeographyMatch['geography_type'];
      limit: number;
      offset: number;
    },
    ctx: Context,
  ): Promise<GeographySearchResult> {
    const year = (options.asOfDate ?? LATEST_AREA_FILING_DATE).slice(0, 4);
    const name = soqlContainsFragment(options.name);
    const typeFilter = options.geographyType
      ? `type='${options.geographyType}'`
      : `type in (${GEOGRAPHY_TYPES.map((type) => `'${type}'`).join(',')})`;
    const rows = await this.fetchJson<RawGeographyRow>(
      this.buildUrl(DATASET_IDS.GEOGRAPHY_LOOKUP, {
        $select: 'type,geoid,name',
        $where: `year='${year}' AND ${typeFilter} AND contains(unaccent(upper(name)),'${name}')`,
        $group: 'type,geoid,name',
        $order: 'name,type,geoid',
        $limit: options.limit + 1,
        $offset: options.offset,
      }),
      ctx,
    );
    const geographies = rows.slice(0, options.limit).map((row): GeographyMatch => {
      const type = GEOGRAPHY_TYPES.find((type) => type === row.type);
      if (!type || !row.geoid || !row.name) {
        throw serializationError(
          'FCC geography lookup returned an incomplete match; try again later.',
        );
      }
      return { geography_type: type, geography_id: row.geoid, name: row.name };
    });
    return {
      geographies,
      ...(rows.length > options.limit && { nextOffset: options.offset + options.limit }),
    };
  }

  /** Resolves a GEOID through the live filing-year lookup; the yearless mirror cannot supply names. */
  async getGeographyName(
    type: string,
    id: string,
    ctx: Context,
    asOfDate: AreaFilingDate = LATEST_AREA_FILING_DATE,
  ): Promise<string | undefined> {
    if (type === 'nation') return 'United States';
    ctx = { ...ctx, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)]) };
    const geoId = id;

    const url = this.buildUrl(DATASET_IDS.GEOGRAPHY_LOOKUP, {
      $where: `year='${asOfDate.slice(0, 4)}' AND geoid='${geoId}' AND type='${type}'`,
      $select: 'geoid,type,name',
      $limit: 1,
    });

    const rows = await this.fetchJson<RawGeographyRow>(url, ctx);
    return rows[0]?.name;
  }

  /**
   * Resolves GEOIDs through the live filing-year lookup in sequential batches of at
   * most 50 IDs, sharing a 30 second deadline across batches and retries.
   * IDs without a lookup match are absent from the returned map.
   */
  async getGeographyNames(
    type: string,
    ids: string[],
    ctx: Context,
    asOfDate: AreaFilingDate = LATEST_AREA_FILING_DATE,
    availability?: NameAvailability,
  ): Promise<Map<string, string>> {
    if (ids.length === 0) {
      return new Map();
    }

    ctx = { ...ctx, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)]) };
    const names = new Map<string, string>();
    for (let offset = 0; offset < ids.length; offset += 50) {
      const batch = ids.slice(offset, offset + 50);
      const idList = batch.map((id) => `'${id}'`).join(',');
      const read = () => {
        ctx.signal.throwIfAborted();
        return this.fetchAllPages<RawGeographyRow>(
          DATASET_IDS.GEOGRAPHY_LOOKUP,
          {
            $where: `year='${asOfDate.slice(0, 4)}' AND type='${type}' AND geoid IN (${idList})`,
            $select: 'geoid,type,name',
            $limit: DEFAULT_LIMIT,
          },
          ctx,
        );
      };
      const rows = availability
        ? await readOptionalNames(read, batch, availability, ctx.signal)
        : await read();

      for (const r of rows ?? []) {
        if (r.geoid && r.name) {
          names.set(r.geoid, r.name);
        }
      }
    }
    return names;
  }

  /**
   * One page of the holding-company directory, ordered by hoconum ascending,
   * with the directory's full size alongside it.
   *
   * Reads the provider summary table's `tech='all'` rows — one per holding
   * company, ~2.2K of them — rather than grouping the deployment table, which
   * is what made this enumeration time out (issue #4). One row per company
   * makes hoconum a unique sort key, so `offset` addresses the same page on
   * every read of the frozen June 2021 snapshot. An offset past the end is not
   * an error: it comes back empty next to a non-zero `total`, which is what
   * separates an exhausted page from an empty directory.
   */
  async listProviders(
    options: { limit: number; offset: number },
    ctx: Context,
  ): Promise<{ providers: Array<{ hoconum: string }>; total: number }> {
    const pageUrl = this.buildUrl(DATASET_IDS.PROVIDER_SUMMARY, {
      $select: 'hoconum',
      $where: `tech='all'`,
      $order: 'hoconum ASC',
      $limit: options.limit,
      $offset: options.offset,
    });
    const countUrl = this.buildUrl(DATASET_IDS.PROVIDER_SUMMARY, {
      $select: 'count(1) AS total',
      $where: `tech='all'`,
    });

    const [rows, counts] = await Promise.all([
      this.fetchJson<RawProviderSummaryRow>(pageUrl, ctx),
      this.fetchJson<{ total?: string }>(countUrl, ctx),
    ]);

    return {
      providers: rows.filter((r) => r.hoconum).map((r) => ({ hoconum: r.hoconum ?? '' })),
      total: parseInt(counts[0]?.total ?? '0', 10),
    };
  }

  /** Resolve directory names locally. An unavailable index leaves membership intact. */
  async getProviderNames(
    hoconums: string[],
    ctx: Context,
    unavailableIds = new Set<string>(),
  ): Promise<Map<string, string>> {
    ctx.signal.throwIfAborted();
    const names = new Map<string, string>();
    if (!hoconums.length) return names;
    const index = await readOptionalNames(
      async () => getProviderIndex().names,
      hoconums,
      { callerSignal: ctx.signal, unavailableIds },
      ctx.signal,
    );
    for (const id of hoconums) {
      const name = index?.get(id);
      if (name) names.set(id, name);
    }
    return names;
  }
}

// --- Init/accessor pattern ---

let _service: OpenDataService | undefined;

export function initOpenDataService(
  config: AppConfig,
  storage: StorageService,
  serverConfig: ServerConfig,
): void {
  // Construction is side-effect-free (nothing opens until a coverage check on
  // the first Form 477 request), so a disabled or unpopulated mirror costs
  // nothing at startup.
  const mirror = serverConfig.mirrorEnabled
    ? new Form477Mirror(serverConfig.mirrorPath)
    : undefined;
  _service = new OpenDataService(config, storage, serverConfig, mirror);
}

export function getOpenDataService(): OpenDataService {
  if (!_service) {
    throw new Error('OpenDataService not initialized — call initOpenDataService() in setup()');
  }
  return _service;
}

/**
 * Counterpart to {@link initOpenDataService}, for `createApp({ teardown })`.
 * Shutdown can run on a path where `setup()` never completed, so an
 * uninitialized service is not an error here.
 */
export async function closeOpenDataService(): Promise<void> {
  await _service?.close();
}
