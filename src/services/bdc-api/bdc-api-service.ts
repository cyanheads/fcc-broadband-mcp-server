/**
 * @fileoverview FCC BDC Public Data API service — wraps bdc.fcc.gov/api/public/map/.
 * Provides access to BDC filing dates and bulk download manifests (post-2022 data).
 * Requires FCC account credentials via FCC_BDC_USERNAME and FCC_BDC_HASH_VALUE env vars.
 * @module services/bdc-api/bdc-api-service
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import {
  serializationError,
  serviceUnavailable,
  timeout,
  unauthorized,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { defaultIsTransient, httpErrorFromResponse, withRetry } from '@cyanheads/mcp-ts-core/utils';
import type { ServerConfig } from '@/config/server-config.js';
import { STATE_FIPS_TO_ABBR } from '../open-data/mirror/state-fips.js';
import { foldSearchName } from '../open-data/name-fold.js';
import {
  AVAILABILITY_CATEGORIES,
  BDC_FIRST_AS_OF_DATE,
  type BdcDataType,
  bdcApiEnvelopeSchema,
  bdcAsOfDatesSchema,
  bdcDownloadFilesSchema,
  CHALLENGE_CATEGORIES,
  type DownloadFile,
  type FilingPeriod,
  FORM477_PERIODS,
} from './types.js';

const BASE_URL = 'https://bdc.fcc.gov/api/public/map';
const TIMEOUT_MS = 30_000;
const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

/**
 * How long a fetched as-of-date set stays usable. BDC publishes a new as-of date
 * for each release, and the memo keeps the membership check from doubling
 * every `listDownloads` call against the API's
 * 10-calls-per-minute budget. Nothing about the set is tenant-specific — the
 * credentials are process-wide environment variables — so one memo per service
 * instance serves every caller.
 */
const AS_OF_DATES_TTL_MS = 60 * 60 * 1000;

/** How many published dates an `invalid_as_of_date` message names back. */
const SUGGESTED_DATE_COUNT = 6;

const categoriesByDataType = {
  availability: new Set<string>(AVAILABILITY_CATEGORIES.map((category) => category.toLowerCase())),
  challenge: new Set<string>(CHALLENGE_CATEGORIES.map((category) => category.toLowerCase())),
};

/** True when the string names a date the calendar actually has. */
function isRealCalendarDate(value: string): boolean {
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/**
 * Rejects an as-of date that is wrong on its face — a string the calendar has no
 * day for, or one earlier than BDC itself. Both are answerable from the string
 * alone, which is why this runs ahead of the credentials gate: a deployment with
 * no BDC account still learns its date is malformed instead of being told it
 * needs credentials to find out. Membership in the published set is a separate,
 * credentialed check.
 */
function assertWellFormedAsOfDate(asOfDate: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate) || !isRealCalendarDate(asOfDate)) {
    throw validationError(
      `Invalid as_of_date "${asOfDate}" — not a date on the calendar. Expected YYYY-MM-DD (e.g., "${BDC_FIRST_AS_OF_DATE}").`,
      {
        reason: 'invalid_as_of_date',
        asOfDate,
        recovery: {
          hint: `"${asOfDate}" is not a real calendar date. Pass a YYYY-MM-DD date, or call fcc_list_filing_periods with include_bdc=true to read the dates BDC publishes.`,
        },
      },
    );
  }

  if (asOfDate < BDC_FIRST_AS_OF_DATE) {
    throw validationError(
      `as_of_date "${asOfDate}" is earlier than the first Broadband Data Collection period, ${BDC_FIRST_AS_OF_DATE}.`,
      {
        reason: 'invalid_as_of_date',
        asOfDate,
        recovery: {
          hint: `Dates before ${BDC_FIRST_AS_OF_DATE} are Form 477 filing periods, which have no BDC download manifest — query them with fcc_search_availability or fcc_get_coverage_summary instead. For BDC dates, call fcc_list_filing_periods with include_bdc=true.`,
        },
      },
    );
  }
}

export class BdcApiService {
  /** Memoized `/listAsOfDates` answer backing the as-of date membership check. */
  private _asOfDates: { periods: FilingPeriod[]; expiresAt: number } | undefined;

  constructor(
    readonly config: AppConfig,
    readonly storage: StorageService,
    private readonly _serverConfig: ServerConfig,
  ) {}

  private get hasCredentials(): boolean {
    return !!(this._serverConfig.bdcUsername && this._serverConfig.bdcHashValue);
  }

  private requireCredentials(): void {
    if (!this.hasCredentials) {
      throw unauthorized(
        'BDC API credentials not configured. Set FCC_BDC_USERNAME and FCC_BDC_HASH_VALUE ' +
          'from the broadbandmap.fcc.gov "Manage API Access" page.',
        {
          reason: 'credentials_required',
          recovery: {
            hint: 'Set FCC_BDC_USERNAME and FCC_BDC_HASH_VALUE environment variables from broadbandmap.fcc.gov "Manage API Access" page.',
          },
        },
      );
    }
  }

  private getAuthHeaders(): Record<string, string> {
    // requireCredentials() guards this path — values are guaranteed non-nullish here
    return {
      username: this._serverConfig.bdcUsername ?? '',
      hash_value: this._serverConfig.bdcHashValue ?? '',
    };
  }

  private fetchBdc(url: string, ctx: Context): Promise<unknown> {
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
          const response = await fetch(url, { signal, headers: this.getAuthHeaders() });
          if (!response.ok) {
            throw await httpErrorFromResponse(response, { service: 'FCC BDC API' });
          }
          text = await response.text();
          signal.throwIfAborted();
        } catch (error) {
          ctx.signal?.throwIfAborted();
          // A terminal HTTP status still applies if reading its diagnostic body timed out.
          if (controller.signal.aborted && defaultIsTransient(error)) {
            throw timeout(`FCC BDC request timed out after ${TIMEOUT_MS / 1000}s.`);
          }
          throw error;
        } finally {
          clearTimeout(timeoutId);
        }

        if (/^\s*<(!DOCTYPE\s+html|html[\s>])/i.test(text)) {
          throw serviceUnavailable(
            'BDC API returned HTML — likely rate-limited or temporarily unavailable.',
          );
        }
        let payload: unknown;
        try {
          payload = JSON.parse(text);
        } catch {
          throw serializationError('The FCC BDC API returned invalid JSON.', { retryable: false });
        }
        const envelope = bdcApiEnvelopeSchema.safeParse(payload);
        if (!envelope.success) {
          throw serializationError('The FCC BDC API returned an invalid response envelope.', {
            retryable: false,
          });
        }
        const { status, status_code: statusCode, data } = envelope.data;
        if ((status === 'successful') !== (statusCode === 200)) {
          throw serializationError('The FCC BDC API returned conflicting response statuses.', {
            statusCode,
            retryable: false,
          });
        }
        if (status !== 'successful') {
          throw serviceUnavailable(`The FCC BDC API reported status ${statusCode}.`, {
            statusCode,
            ...(!TRANSIENT_STATUSES.has(statusCode) && { retryable: false }),
          });
        }
        if (!Array.isArray(data)) {
          throw serializationError('The FCC BDC API returned an invalid data array.', {
            retryable: false,
          });
        }
        return data;
      },
      {
        operation: 'BdcApiService.fetchBdc',
        baseDelayMs: 2000, // BDC rate limit: 10 calls/min
        signal: ctx.signal,
      },
    );
  }

  /**
   * The as-of dates BDC publishes, memoized for {@link AS_OF_DATES_TTL_MS}. The
   * credentialed `/listAsOfDates` endpoint is the only source for them, so this
   * is the one date check that cannot run ahead of the credentials gate.
   */
  private async publishedAsOfDates(ctx: Context): Promise<FilingPeriod[]> {
    ctx.signal?.throwIfAborted();
    const now = Date.now();
    if (this._asOfDates && this._asOfDates.expiresAt > now) {
      return this._asOfDates.periods;
    }

    const raw = await this.fetchBdc(`${BASE_URL}/listAsOfDates`, ctx);
    const dates = bdcAsOfDatesSchema.safeParse(raw);
    if (!dates.success) {
      throw serviceUnavailable('The FCC BDC API returned an invalid filing period list.', {
        retryable: false,
      });
    }
    const periods: FilingPeriod[] = dates.data.map((date) =>
      typeof date === 'string'
        ? { asOfDate: date, source: 'bdc' }
        : {
            asOfDate: date.as_of_date,
            source: 'bdc',
            ...(date.data_type && { dataType: date.data_type }),
            ...(date.publication_date && { publicationDate: date.publication_date }),
          },
    );
    this._asOfDates = { periods, expiresAt: now + AS_OF_DATES_TTL_MS };
    return periods;
  }

  /**
   * Returns available filing periods. Always includes hardcoded Form 477 periods.
   */
  async listFilingPeriods(options: { includeBdc: boolean }, ctx: Context): Promise<FilingPeriod[]> {
    const periods: FilingPeriod[] = [...FORM477_PERIODS];

    if (!options.includeBdc || !this.hasCredentials) {
      return periods;
    }

    return [...periods, ...(await this.publishedAsOfDates(ctx))];
  }

  /**
   * Lists one page of the downloadable BDC files for a specific as-of date.
   *
   * Validation runs in two stages, split by what it takes to detect each class
   * of wrong date: {@link assertWellFormedAsOfDate} needs nothing but the string
   * and so runs before the credentials gate, while membership in the published
   * set is only knowable from the credentialed endpoint and runs after it.
   */
  async listDownloads(
    options: {
      asOfDate: string;
      dataType: BdcDataType;
      category?: string;
      technologyType?: string;
      state?: string;
      providerName?: string;
      limit: number;
      offset: number;
    },
    ctx: Context,
  ): Promise<{ files: DownloadFile[]; total: number }> {
    assertWellFormedAsOfDate(options.asOfDate);
    this.requireCredentials();

    const { asOfDate, dataType, category, technologyType } = options;
    const providerName = options.providerName?.trim() ? options.providerName : undefined;
    if (
      (category && !categoriesByDataType[dataType].has(category.toLowerCase())) ||
      (dataType === 'challenge' && (technologyType !== undefined || providerName))
    ) {
      throw validationError(`The supplied filters are incompatible with data_type "${dataType}".`, {
        reason: 'invalid_download_filters',
        dataType,
        recovery: {
          hint: 'For challenge data, use a challenge category and/or state. For availability data, use Summary, State, or Provider; technology and provider filters are available for availability data only.',
        },
      });
    }

    const published = await this.publishedAsOfDates(ctx);
    const sameDate = published.filter((period) => period.asOfDate === asOfDate);
    const typedOnDate = sameDate.filter((period) => period.dataType !== undefined);
    const matches = typedOnDate.length
      ? typedOnDate.some((period) => period.dataType === dataType)
      : sameDate.length > 0;
    if (!matches) {
      const recent = [
        ...new Set(
          published
            .filter((period) => !period.dataType || period.dataType === dataType)
            .map((period) => period.asOfDate),
        ),
      ]
        .sort((a, b) => b.localeCompare(a))
        .slice(0, SUGGESTED_DATE_COUNT);
      const otherType = typedOnDate[0]?.dataType;
      const availableFor = otherType ? ` The FCC publishes ${asOfDate} for ${otherType}.` : '';
      const examples = recent.length
        ? `Published dates for ${dataType}: ${recent.join(', ')}. `
        : '';
      throw validationError(
        `as_of_date "${asOfDate}" is not published for data_type "${dataType}".${availableFor}`,
        {
          reason: 'invalid_as_of_date',
          asOfDate,
          dataType,
          recovery: {
            hint: `${examples}Call fcc_list_filing_periods with include_bdc=true for the full list of date and data type pairs.`,
          },
        },
      );
    }

    const endpoint =
      dataType === 'availability'
        ? `/downloads/listAvailabilityData/${asOfDate}`
        : `/downloads/listChallengeData/${asOfDate}`;

    const url = `${BASE_URL}${endpoint}`;
    const raw = await this.fetchBdc(url, ctx);
    const files = bdcDownloadFilesSchema.safeParse(raw);
    if (!files.success) {
      throw serviceUnavailable('The FCC BDC API returned an invalid download manifest.', {
        retryable: false,
      });
    }
    const categoryFilter = category?.toLowerCase();
    const technologyFilter = technologyType?.toLowerCase();
    const stateFilter = options.state?.toUpperCase();
    const providerFilter = providerName ? foldSearchName(providerName) : undefined;
    const filtered = [];
    for (const file of files.data) {
      if (categoryFilter && file.category?.toLowerCase() !== categoryFilter) continue;
      if (technologyFilter && !file.technology_type?.toLowerCase().includes(technologyFilter)) {
        continue;
      }
      const stateAbbr = (file.state_fips && STATE_FIPS_TO_ABBR[file.state_fips]) || file.state_abbr;
      if (stateFilter && stateAbbr?.toUpperCase() !== stateFilter) continue;
      if (
        providerFilter &&
        (!file.provider_name || !foldSearchName(file.provider_name).includes(providerFilter))
      ) {
        continue;
      }
      filtered.push({ file, stateAbbr });
    }

    // The FCC manifest endpoints return full lists. Page after applying all filters.
    const page = filtered.slice(options.offset, options.offset + options.limit);

    return {
      files: page.map(({ file: f, stateAbbr }) => {
        const fileId = f.file_id ?? f.id ?? '';
        const fileType = f.file_type === 'gis' ? '/1' : '';
        const downloadUrl =
          f.download_url ??
          f.url ??
          (fileId
            ? `${BASE_URL}/downloads/downloadFile/${dataType}/${encodeURIComponent(fileId)}${fileType}`
            : '');
        return {
          fileId,
          fileName: f.file_name ?? f.name ?? '',
          category: f.category ?? '',
          ...(f.subcategory && { subcategory: f.subcategory }),
          ...(f.technology_type && { technologyType: f.technology_type }),
          ...(f.state_name && { stateName: f.state_name }),
          ...(stateAbbr && { stateAbbr }),
          ...(f.state_fips && { stateFips: f.state_fips }),
          ...(f.provider_name && { providerName: f.provider_name }),
          ...(f.file_size != null && { fileSizeBytes: f.file_size }),
          ...(f.record_count != null && { recordCount: f.record_count }),
          downloadUrl,
          asOfDate: f.as_of_date ?? asOfDate,
        };
      }),
      total: filtered.length,
    };
  }
}

// --- Init/accessor pattern ---

let _service: BdcApiService | undefined;

export function initBdcApiService(
  config: AppConfig,
  storage: StorageService,
  serverConfig: ServerConfig,
): void {
  _service = new BdcApiService(config, storage, serverConfig);
}

export function getBdcApiService(): BdcApiService {
  if (!_service) {
    throw new Error('BdcApiService not initialized — call initBdcApiService() in setup()');
  }
  return _service;
}
