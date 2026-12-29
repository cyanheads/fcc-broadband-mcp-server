/**
 * @fileoverview Resolve street addresses to Census range estimates, without retaining query URLs.
 * @module services/geo-api/census-geocoder
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { withRetry } from '@cyanheads/mcp-ts-core/utils';

const matches = z.object({
  result: z.object({
    addressMatches: z.array(
      z.object({
        matchedAddress: z.string().trim().min(1),
        coordinates: z.object({ y: z.number().min(-90).max(90), x: z.number().min(-180).max(180) }),
      }),
    ),
  }),
});

function unavailable() {
  return serviceUnavailable('Census Geocoder did not return a usable response.', {
    reason: 'census_geocoder_unavailable',
    retryable: true,
  });
}

/** Leave the FCC's full 35-second budget within the client's 60-second deadline. */
export async function geocodeAddress(address: string, ctx: Context) {
  const url = new URL('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress');
  url.search = new URLSearchParams({
    address,
    benchmark: 'Public_AR_Current',
    format: 'json',
  }).toString();
  try {
    const body = await withRetry(
      async ({ signal }) => {
        signal.throwIfAborted();
        // Both transport errors and response bodies can repeat the address. Strip them before retry logging.
        let response: Response;
        try {
          response = await fetch(url.href, { signal, redirect: 'error' });
          if (response.ok) return (await response.json()) as unknown;
          await response.body?.cancel();
        } catch (error) {
          ctx.signal.throwIfAborted();
          if (error instanceof Error && error.name === 'AbortError') throw error;
          throw unavailable();
        }
        if (response.status === 408 || response.status === 429 || response.status >= 500)
          throw unavailable();
        throw serviceUnavailable('Census Geocoder declined the lookup.', {
          reason: 'census_geocoder_unavailable',
          retryable: false,
        });
      },
      {
        operation: 'CensusGeocoder',
        deadlineMs: 18_000,
        signal: ctx.signal,
        context: ctx,
        maxRetries: 1,
        isTransient: (error) => error instanceof McpError && error.data?.retryable === true,
      },
    );
    ctx.signal.throwIfAborted();
    const parsed = matches.safeParse(body);
    if (!parsed.success) throw unavailable();
    return parsed.data.result.addressMatches.map(({ matchedAddress, coordinates }) => ({
      matchedAddress,
      latitude: coordinates.y,
      longitude: coordinates.x,
    }));
  } catch (error) {
    ctx.signal.throwIfAborted();
    if (error instanceof McpError && error.data?.reason === 'retry_deadline_exceeded')
      throw unavailable();
    throw error;
  }
}
