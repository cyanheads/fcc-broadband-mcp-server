/**
 * @fileoverview Fail-soft enrichment for optional FCC names.
 * @module services/open-data/name-lookup
 */

/** Records IDs whose lookup did not complete, independently of a successful empty result. */
export interface NameAvailability {
  callerSignal: AbortSignal;
  unavailableIds: Set<string>;
}

/** Retains primary results on lookup failure while propagating caller cancellation. */
export async function readOptionalNames<T>(
  read: () => Promise<T>,
  ids: string[],
  availability: NameAvailability,
  operationSignal: AbortSignal,
): Promise<T | undefined> {
  availability.callerSignal.throwIfAborted();
  try {
    const result = await read();
    availability.callerSignal.throwIfAborted();
    return result;
  } catch (error) {
    availability.callerSignal.throwIfAborted();
    if (!operationSignal.aborted && error instanceof Error && error.name === 'AbortError') {
      throw error;
    }
    for (const id of ids) availability.unavailableIds.add(id);
    return undefined;
  }
}

/** Describes the FCC geography names omitted from a successful primary read. */
export function geographyNameNotices(
  ids: string[],
  names: Map<string, string>,
  unavailableIds: Set<string>,
): string[] {
  const unavailable = ids.filter((id) => unavailableIds.has(id));
  const unmatched = ids.filter((id) => !names.has(id) && !unavailableIds.has(id));
  return [
    ...(unavailable.length
      ? [
          `FCC geography name lookup was unavailable for GEOIDs ${unavailable.join(', ')}. Retry to resolve those names.`,
        ]
      : []),
    ...(unmatched.length
      ? [
          `The FCC geography lookup returned no filing-year name for GEOIDs ${unmatched.join(', ')}.`,
        ]
      : []),
  ];
}
