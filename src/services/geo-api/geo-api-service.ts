/**
 * @fileoverview FCC Geo API service — converts lat/lon to census block FIPS codes.
 * Wraps the public FCC Geo API at geo.fcc.gov/api/census. No auth required.
 * @module services/geo-api/geo-api-service
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import {
  McpError,
  serializationError,
  serviceUnavailable,
  timeout,
} from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { defaultIsTransient, httpErrorFromResponse, withRetry } from '@cyanheads/mcp-ts-core/utils';
import type { BlockLocation, GeoApiBlockResponse } from './types.js';

const BASE_URL = 'https://geo.fcc.gov/api/census';
const TIMEOUT_MS = 15_000;
const RETRY_DEADLINE_MS = 35_000;
const BLOCK_FIPS_RE = /^\d{15}$/;
const HTML_BODY_RE = /^\s*<(!DOCTYPE\s+html|html[\s>])/i;

/**
 * Census vintage requested from the Area API. The API defaults to 2020, but the
 * Form 477 deployment dataset every availability query reads is keyed by 2010
 * blocks — an unpinned request returns a block ID that matches no deployment
 * row. Pinned here so a geocoded block feeds fcc_search_availability directly.
 */
const CENSUS_YEAR = '2010';

const BackendFaultSchema = z.object({
  statusMessage: z.object({
    severity: z.enum(['FATAL', 'ERROR']),
    code: z.string().trim().min(1),
    routine: z.string().trim().min(1),
  }),
});

function geoTimeoutError(cause?: unknown, retryAttempts?: number): McpError {
  return timeout(
    'FCC Geo API request timed out.',
    {
      reason: 'geo_timeout',
      retryable: true,
      recovery: {
        hint: 'Retry these coordinates later; the FCC Geo API timed out.',
      },
      ...(retryAttempts !== undefined && { retryAttempts }),
    },
    cause !== undefined ? { cause } : undefined,
  );
}

function readIntersectionFips(entry: unknown): string | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined;
  const record = entry as Record<string, unknown>;
  const raw =
    typeof record.FIPF === 'string' && record.FIPF.length > 0
      ? record.FIPF
      : typeof record.FIPS === 'string' && record.FIPS.length > 0
        ? record.FIPS
        : undefined;
  return raw && BLOCK_FIPS_RE.test(raw) ? raw : undefined;
}

function extractBoundaryBlocks(blockFips: string, intersection: unknown): string[] | undefined {
  if (!Array.isArray(intersection) || intersection.length === 0) return undefined;
  const seen = new Set<string>([blockFips]);
  const blocks: string[] = [blockFips];
  for (const entry of intersection) {
    const fips = readIntersectionFips(entry);
    if (!fips || seen.has(fips)) continue;
    seen.add(fips);
    blocks.push(fips);
  }
  return blocks.length >= 2 ? blocks : undefined;
}

export class GeoApiService {
  constructor(
    readonly config: AppConfig,
    readonly storage: StorageService,
  ) {}

  /**
   * Converts a lat/lon coordinate to a {@link CENSUS_YEAR} census block FIPS and
   * geographic identifiers. Returns null when no block exists at the given
   * coordinates (over water, outside US coverage).
   */
  async findBlock(
    latitude: number,
    longitude: number,
    ctx: Context,
  ): Promise<BlockLocation | null> {
    try {
      return await withRetry(
        async ({ signal: retrySignal, remainingMs }) => {
          const url = `${BASE_URL}/block/find?latitude=${latitude}&longitude=${longitude}&censusYear=${CENSUS_YEAR}&showall=true&format=json`;
          const controller = new AbortController();
          const attemptTimeoutMs = Math.min(TIMEOUT_MS, remainingMs);
          const timeoutReason = new DOMException(
            `FCC Geo API request timed out after ${attemptTimeoutMs}ms.`,
            'TimeoutError',
          );
          const timeoutId = setTimeout(() => controller.abort(timeoutReason), attemptTimeoutMs);
          const signal = AbortSignal.any([retrySignal, controller.signal]);

          let text: string;
          try {
            ctx.signal?.throwIfAborted();
            signal.throwIfAborted();
            const response = await fetch(url, { signal });
            if (!response.ok) {
              const error = await httpErrorFromResponse(response, { service: 'FCC Geo API' });
              if (response.status === 400 && typeof error.data?.body === 'string') {
                let body: unknown;
                try {
                  body = JSON.parse(error.data.body);
                } catch {
                  throw error;
                }
                if (BackendFaultSchema.safeParse(body).success) {
                  throw serviceUnavailable(
                    'FCC Geo API backend is temporarily unavailable.',
                    {
                      reason: 'geo_backend_unavailable',
                      recovery: {
                        hint: 'Retry these coordinates later; the FCC Geo API backend is temporarily unavailable.',
                      },
                    },
                    { cause: error },
                  );
                }
              }
              throw error;
            }

            text = await response.text();
            signal.throwIfAborted();
          } catch (error) {
            ctx.signal?.throwIfAborted();
            // A terminal HTTP status (e.g., 400 parameter error) still applies if reading
            // its diagnostic body timed out; only transient failures convert to geo_timeout.
            if (controller.signal.aborted && defaultIsTransient(error)) {
              throw geoTimeoutError(error);
            }
            throw error;
          } finally {
            clearTimeout(timeoutId);
          }

          if (HTML_BODY_RE.test(text)) {
            throw serviceUnavailable(
              'FCC Geo API returned HTML — likely rate-limited or temporarily unavailable.',
            );
          }

          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch {
            throw serializationError('The FCC Geo API returned invalid JSON.', {
              retryable: false,
            });
          }

          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw serializationError('The FCC Geo API returned invalid JSON.', {
              retryable: false,
            });
          }

          const raw = parsed as GeoApiBlockResponse;

          if (raw.isError || typeof raw.Block?.FIPS !== 'string' || raw.Block.FIPS.length === 0) {
            return null;
          }

          const blockFips = raw.Block.FIPS;
          const countyFips = raw.County?.FIPS ?? '';
          const countyName = raw.County?.name ?? '';
          const stateFips = raw.State?.FIPS ?? '';
          const stateCode = raw.State?.code ?? '';
          const stateName = raw.State?.name ?? '';

          if (!BLOCK_FIPS_RE.test(blockFips)) {
            // Deterministic upstream shape error — the same coordinates return the
            // same malformed FIPS, so retrying only delays the failure.
            throw serviceUnavailable(
              `FCC Geo API returned invalid block FIPS "${blockFips}" — expected 15 digits`,
              { latitude, longitude, blockFips, retryable: false },
            );
          }

          const boundaryBlocks = extractBoundaryBlocks(blockFips, raw.Block.intersection);

          ctx.log.debug('GeoApiService.findBlock succeeded', {
            blockFips,
            ...(boundaryBlocks && { boundaryBlockCount: boundaryBlocks.length }),
            censusVintage: CENSUS_YEAR,
            countyFips,
            stateFips,
          });

          return {
            blockFips,
            ...(boundaryBlocks && { boundaryBlocks }),
            censusVintage: CENSUS_YEAR,
            countyFips,
            countyName,
            stateFips,
            stateCode,
            stateName,
          };
        },
        {
          operation: 'GeoApiService.findBlock',
          baseDelayMs: 1000,
          deadlineMs: RETRY_DEADLINE_MS,
          context: ctx,
          signal: ctx.signal,
        },
      );
    } catch (error) {
      if (
        !ctx.signal?.aborted &&
        error instanceof McpError &&
        error.data?.reason === 'retry_deadline_exceeded'
      ) {
        const retryAttempts =
          typeof error.data.retryAttempts === 'number' ? error.data.retryAttempts : undefined;
        throw geoTimeoutError(error, retryAttempts);
      }
      throw error;
    }
  }
}

// --- Init/accessor pattern ---

let _service: GeoApiService | undefined;

export function initGeoApiService(config: AppConfig, storage: StorageService): void {
  _service = new GeoApiService(config, storage);
}

export function getGeoApiService(): GeoApiService {
  if (!_service) {
    throw new Error('GeoApiService not initialized — call initGeoApiService() in setup()');
  }
  return _service;
}
