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
import {
  defaultIsTransient,
  httpErrorFromResponse,
  sanitization,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import type { BlockLocation, GeoApiBlockResponse } from './types.js';

const BASE_URL = 'https://geo.fcc.gov/api/census';
const TIMEOUT_MS = 15_000;
const RETRY_DEADLINE_MS = 35_000;
const BLOCK_FIPS_RE = /^\d{15}$/;
const HTML_BODY_RE = /^\s*<(!DOCTYPE\s+html|html[\s>])/i;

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
        hint: 'Retry these coordinates later or resubmit the address. The FCC Geo API timed out.',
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

  /** Form 477 requires a 2010 result. The independent BDC lookup can fail without losing it. */
  async findBlocks(latitude: number, longitude: number, ctx: Context) {
    const group = new AbortController();
    const signal = AbortSignal.any([ctx.signal, group.signal]);
    const historical = this.findBlock(latitude, longitude, ctx, '2010', signal).then((result) => {
      if (!result) group.abort();
      return result;
    });
    const current = this.findBlock(latitude, longitude, ctx, '2020', signal).catch((error) => {
      ctx.signal.throwIfAborted();
      if (group.signal.aborted) return null;
      if (error instanceof Error && error.name === 'AbortError') throw error;
      if (error instanceof McpError) return null;
      throw error;
    });
    try {
      const [primary, bdc] = await Promise.all([historical, current]);
      ctx.signal.throwIfAborted();
      if (!primary) return null;
      return {
        ...primary,
        ...(bdc && { blockFips2020: bdc.blockFips }),
        ...(bdc?.boundaryBlocks && { boundaryBlocks2020: bdc.boundaryBlocks }),
      };
    } finally {
      group.abort();
    }
  }

  /**
   * Converts a lat/lon coordinate to a census block FIPS and
   * geographic identifiers. Returns null when no block exists at the given
   * coordinates (over water, outside US coverage).
   */
  async findBlock(
    latitude: number,
    longitude: number,
    ctx: Context,
    censusYear: '2010' | '2020' = '2010',
    requestSignal = ctx.signal,
  ): Promise<BlockLocation | null> {
    try {
      return await withRetry(
        async ({ signal: retrySignal, remainingMs }) => {
          const url = `${BASE_URL}/block/find?latitude=${latitude}&longitude=${longitude}&censusYear=${censusYear}&showall=true&format=json`;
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
            requestSignal.throwIfAborted();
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
                        hint: 'Retry these coordinates later or resubmit the address. The FCC Geo API backend is temporarily unavailable.',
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
            requestSignal.throwIfAborted();
            // A terminal HTTP status (e.g., 400 parameter error) still applies if reading
            // its diagnostic body timed out; only transient failures convert to geo_timeout.
            if (controller.signal.aborted && defaultIsTransient(error)) {
              throw geoTimeoutError(error);
            }
            if (
              error instanceof Error &&
              error.name !== 'AbortError' &&
              !(error instanceof McpError)
            ) {
              throw serviceUnavailable(
                'FCC Geo API request failed.',
                { retryable: true },
                { cause: error },
              );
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
            censusVintage: censusYear,
            countyFips,
            stateFips,
          });

          return {
            blockFips,
            ...(boundaryBlocks && { boundaryBlocks }),
            censusVintage: censusYear,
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
          isTransient: (error) =>
            !(error instanceof Error && error.name === 'AbortError') && defaultIsTransient(error),
          context: ctx,
          signal: requestSignal,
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
  // Ambiguous street matches appear in the recovery hint and its rendered content.
  sanitization.setSensitiveFields(['address', 'hint', 'text']);
  _service = new GeoApiService(config, storage);
}

export function getGeoApiService(): GeoApiService {
  if (!_service) {
    throw new Error('GeoApiService not initialized — call initGeoApiService() in setup()');
  }
  return _service;
}
