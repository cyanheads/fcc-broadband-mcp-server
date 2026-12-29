/**
 * @fileoverview Read-side facade for the local Form 477 mirror. Each method
 * mirrors one OpenDataService query shape and returns rows in the same raw
 * shape the live Socrata API produces — or `undefined` when the mirror cannot
 * authoritatively serve the request. Provider searches then use the bundled
 * index. Other reads fall back to the live API.
 *
 * Serving rule (two tiers, because a partial mirror must never fake
 * completeness):
 * - Per-key/state-scopable reads serve only when the key's state (GEOID /
 *   blockcode 2-digit FIPS prefix) is marked fully covered.
 * - Cross-key aggregations (provider search/summary) and geography types whose
 *   GEOID embeds no state (cbsa, tribal, nation) serve only under the
 *   full-corpus marker.
 * @module services/open-data/mirror/form477-mirror
 */

import type { QueryFilter, SqlValue } from '@cyanheads/mcp-ts-core/mirror';
import { foldSearchName } from '../name-fold.js';
import {
  type ProviderFootprint,
  type ProviderSearchFilters,
  type RawAreaRow,
  type RawDeploymentRow,
  type RawProviderRow,
  type RawProviderSummaryRow,
  UPLOAD_SPEED_TIER_COLUMNS,
} from '../types.js';
import { isStateFips, prefixUpperBound, typeEmbedsState } from './state-fips.js';
import {
  closeForm477Stores,
  createForm477Stores,
  type Form477Stores,
  FULL_SCOPE,
  isCovered,
  MAX_PROVIDER_SUMMARY_ROWS,
  MAX_SCAN_ROWS,
  providerAliasesReady,
  providerSummaryUploadReady,
  stateScope,
} from './stores.js';

function str(value: SqlValue | undefined): string | undefined {
  return value == null ? undefined : String(value);
}

/**
 * Drop undefined entries so mirror rows match the live raw-row shape exactly —
 * Socrata JSON omits null fields, and `exactOptionalPropertyTypes` forbids
 * assigning an explicit undefined to an optional property.
 */
function compact<T extends Record<string, string | undefined>>(
  obj: T,
): { [K in keyof T]?: string } {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as { [K in keyof T]?: string };
}

/** Unresolved legacy rows carry the source ID required to look up provider identity. */
export interface MirroredDeploymentRow extends RawDeploymentRow {
  unresolvedIdentitySid?: string;
}

export class Form477Mirror {
  readonly #stores: Form477Stores;
  readonly #coveredStates = new Set<string>();
  #full = false;

  constructor(dir: string) {
    this.#stores = createForm477Stores(dir);
  }

  /** The backing stores — exposed for the lifecycle scripts and tests. */
  get stores(): Form477Stores {
    return this.#stores;
  }

  async close(): Promise<void> {
    await closeForm477Stores(this.#stores);
  }

  // -------------------------------------------------------------------------
  // Coverage gates (positive results memoized — coverage only ever grows)
  // -------------------------------------------------------------------------

  async #stateCovered(fips: string): Promise<boolean> {
    if (this.#coveredStates.has(fips)) return true;
    if (!isStateFips(fips)) return false;
    if (await isCovered(this.#stores.deployment, stateScope(fips))) {
      this.#coveredStates.add(fips);
      return true;
    }
    return false;
  }

  async #fullCorpus(): Promise<boolean> {
    if (this.#full) return true;
    if (await isCovered(this.#stores.deployment, FULL_SCOPE)) {
      this.#full = true;
      return true;
    }
    return false;
  }

  /** The full marker lives in deployment.sqlite and can outlast providers.sqlite. */
  async #providersReady(): Promise<boolean> {
    return (await this.#fullCorpus()) && providerAliasesReady(this.#stores);
  }

  /** Gate for a geography key: state coverage when the GEOID embeds one, else full corpus. */
  #geoCovered(type: string, id: string): Promise<boolean> {
    if (typeEmbedsState(type)) return this.#stateCovered(id.slice(0, 2));
    return this.#fullCorpus();
  }

  // -------------------------------------------------------------------------
  // Query shapes (undefined ⇒ caller serves live)
  // -------------------------------------------------------------------------

  async deploymentByBlock(
    blockFips: string | readonly string[],
  ): Promise<MirroredDeploymentRow[] | undefined> {
    const blocks = typeof blockFips === 'string' ? [blockFips] : [...new Set(blockFips)];
    if (blocks.length === 0) return [];
    const prefixes = new Set(blocks.map((id) => id.slice(0, 2)));
    for (const fips of prefixes) {
      if (!(await this.#stateCovered(fips))) return;
    }
    const [onlyBlock] = blocks;
    const filter: QueryFilter =
      blocks.length === 1 && onlyBlock !== undefined
        ? { column: 'blockcode', op: 'eq', value: onlyBlock }
        : { column: 'blockcode', op: 'in', value: blocks };
    const { rows } = await this.#stores.deployment.query({
      filters: [filter],
      limit: MAX_SCAN_ROWS,
      offset: 0,
    });
    return rows.map((r) =>
      compact({
        blockcode: str(r.blockcode),
        business: str(r.business),
        consumer: str(r.consumer),
        dbaname: str(r.dbaname),
        frn: str(r.frn),
        hoconum: str(r.hoconum),
        holdingcompanyname: str(r.holdingcompanyname),
        maxaddown: str(r.maxaddown),
        maxadup: str(r.maxadup),
        provider_id: str(r.provider_id),
        providername: str(r.providername),
        stateabbr: str(r.stateabbr),
        techcode: str(r.techcode),
        unresolvedIdentitySid: r.identity_resolved === 1 ? undefined : str(r.sid),
      }),
    );
  }

  /** Cache confirmed FCC values, including blanks, without changing deployment data or coverage. */
  async saveDeploymentIdentity(
    rows: ReadonlyArray<{
      sid: string;
      frn?: string | null | undefined;
      dbaname?: string | null | undefined;
    }>,
  ): Promise<void> {
    const handle = await this.#stores.deployment.raw();
    const update = handle.prepare(
      'UPDATE deployment SET frn = ?, dbaname = ?, identity_resolved = 1 WHERE sid = ? AND identity_resolved IS NULL',
    );
    handle.transaction(() => {
      for (const { sid, frn, dbaname } of rows) update.run(frn || null, dbaname || null, sid);
    }, 'immediate');
  }

  async areaSegments(options: {
    geographyType: string;
    geographyId: string;
    techFilter: string;
    speedDown: string;
    urbanRuralFilter?: 'all' | 'R' | 'U';
    tribalFilter?: 'all' | 'T' | 'N';
  }): Promise<RawAreaRow[] | undefined> {
    if (!(await this.#geoCovered(options.geographyType, options.geographyId))) return;
    const filters: QueryFilter[] = [
      { column: 'type', op: 'eq', value: options.geographyType },
      { column: 'id', op: 'eq', value: options.geographyId },
      { column: 'tech', op: 'eq', value: options.techFilter },
      { column: 'speed', op: 'eq', value: options.speedDown },
    ];
    if (options.urbanRuralFilter && options.urbanRuralFilter !== 'all') {
      filters.push({ column: 'urban_rural', op: 'eq', value: options.urbanRuralFilter });
    }
    if (options.tribalFilter && options.tribalFilter !== 'all') {
      filters.push({ column: 'tribal_non', op: 'eq', value: options.tribalFilter });
    }
    const { rows } = await this.#stores.area.query({ filters, limit: MAX_SCAN_ROWS, offset: 0 });
    return rows.map(toRawAreaRow);
  }

  async areaStatsBatch(options: {
    geographyType: string;
    geographyIds: string[];
    techFilter: string;
    speedDown: string;
  }): Promise<RawAreaRow[] | undefined> {
    if (typeEmbedsState(options.geographyType)) {
      const prefixes = new Set(options.geographyIds.map((id) => id.slice(0, 2)));
      for (const fips of prefixes) {
        if (!(await this.#stateCovered(fips))) return;
      }
    } else if (!(await this.#fullCorpus())) {
      return;
    }
    const { rows } = await this.#stores.area.query({
      filters: [
        { column: 'type', op: 'eq', value: options.geographyType },
        { column: 'id', op: 'in', value: options.geographyIds },
        { column: 'tech', op: 'eq', value: options.techFilter },
        { column: 'speed', op: 'eq', value: options.speedDown },
      ],
      limit: MAX_SCAN_ROWS,
      offset: 0,
    });
    return rows.map(toRawAreaRow);
  }

  /**
   * Type-wide area scan. Alone among the read shapes here it returns the full
   * match count next to the page, because its caller ranks and counts the
   * grouped result and so has to tell a complete scan from a capped one. The
   * `maxRows` the caller passes is used verbatim: it is already bound to
   * `MAX_SCAN_ROWS`, and anything above the store's declared ceiling is a
   * caller bug the store rejects outright rather than something to clamp away.
   */
  async areaStatsByType(options: {
    geographyType: string;
    techFilter: string;
    speedDown: string;
    urbanRuralFilter?: 'all' | 'R' | 'U';
    tribalFilter?: 'all' | 'T' | 'N';
    stateFipsPrefix?: string;
    maxRows: number;
  }): Promise<{ rows: RawAreaRow[]; total: number } | undefined> {
    const prefix = options.stateFipsPrefix;
    const stateScoped = typeEmbedsState(options.geographyType) && prefix && /^\d{2}$/.test(prefix);
    const covered = stateScoped ? await this.#stateCovered(prefix) : await this.#fullCorpus();
    if (!covered) return;
    const filters: QueryFilter[] = [
      { column: 'type', op: 'eq', value: options.geographyType },
      { column: 'tech', op: 'eq', value: options.techFilter },
      { column: 'speed', op: 'eq', value: options.speedDown },
    ];
    if (options.urbanRuralFilter && options.urbanRuralFilter !== 'all') {
      filters.push({ column: 'urban_rural', op: 'eq', value: options.urbanRuralFilter });
    }
    if (options.tribalFilter && options.tribalFilter !== 'all') {
      filters.push({ column: 'tribal_non', op: 'eq', value: options.tribalFilter });
    }
    if (prefix) {
      // `id LIKE '<prefix>%'` rewritten as a [gte, lt) range over the
      // zero-padded fixed-width GEOID so it stays within the query op set.
      filters.push({ column: 'id', op: 'gte', value: prefix });
      filters.push({ column: 'id', op: 'lt', value: prefixUpperBound(prefix) });
    }
    const { rows, total } = await this.#stores.area.query({
      filters,
      limit: options.maxRows,
      offset: 0,
    });
    return { rows: rows.map(toRawAreaRow), total };
  }

  async searchProviders(
    options: ProviderSearchFilters & {
      rowLimit: number;
      signal?: AbortSignal;
    },
  ): Promise<RawProviderRow[] | undefined> {
    if (!(await this.#providersReady())) return;
    const name = options.nameSearch?.trim() ? foldSearchName(options.nameSearch) : undefined;
    if (options.countyFips) {
      const handle = await this.#stores.deployment.raw();
      options.signal?.throwIfAborted();
      const conditions = ['blockcode >= ?', 'blockcode < ?', "hoconum <> ''"];
      const values = [options.countyFips, prefixUpperBound(options.countyFips)];
      if (options.state) {
        conditions.push('stateabbr = ?');
        values.push(options.state);
      }
      if (options.techCodes?.length) {
        conditions.push(`techcode IN (${options.techCodes.map(() => '?').join(',')})`);
        values.push(...options.techCodes);
      }
      if (options.market) conditions.push(`${options.market} = '1'`);
      const rows = handle
        .prepare<RawProviderRow>(`
        SELECT DISTINCT hoconum, holdingcompanyname
        FROM deployment WHERE ${conditions.join(' AND ')}
        ORDER BY hoconum, holdingcompanyname
      `)
        .all(...values);
      return name
        ? rows.filter((r) =>
            r.holdingcompanyname ? foldSearchName(r.holdingcompanyname).includes(name) : false,
          )
        : rows;
    }
    const filters: QueryFilter[] = [];
    if (options.state) filters.push({ column: 'stateabbr', op: 'eq', value: options.state });
    if (options.techCodes?.length) {
      filters.push({ column: 'techcode', op: 'in', value: options.techCodes });
    }
    if (options.market) filters.push({ column: options.market, op: 'eq', value: '1' });
    const records: RawProviderRow[] = [];
    for (let offset = 0; ; offset += options.rowLimit) {
      options.signal?.throwIfAborted();
      const { rows, total } = await this.#stores.providerDim.query({
        filters,
        limit: options.rowLimit,
        offset,
        sort: { column: 'combo', direction: 'asc' },
      });
      options.signal?.throwIfAborted();
      records.push(
        ...rows
          .filter((r) => {
            if (!name) return true;
            const filed = str(r.holdingcompanyname);
            return filed !== undefined && foldSearchName(filed).includes(name);
          })
          .map((r) =>
            compact({
              hoconum: str(r.hoconum),
              holdingcompanyname: str(r.holdingcompanyname),
              stateabbr: str(r.stateabbr),
              techcode: str(r.techcode),
            }),
          ),
      );
      if (offset + rows.length >= total) break;
    }
    return records;
  }

  /**
   * Every state and technology each holding company filed under, one indexed
   * `hoconum` lookup at a time. {@link searchProviders} filters dimension rows,
   * so their states and technologies are a subset of each company's footprint — this reads the whole
   * footprint per company instead. DISTINCT collapses aliases and market variants.
   *
   * Every requested hoconum gets an entry; a company with no dimension rows
   * gets an empty footprint rather than being left out of the map.
   */
  async providerFootprints(
    hoconums: string[],
  ): Promise<Map<string, ProviderFootprint> | undefined> {
    if (!(await this.#providersReady())) return;
    const footprints = new Map<string, ProviderFootprint>();
    const handle = await this.#stores.providerDim.raw();
    const query = handle.prepare<{ stateabbr: SqlValue; techcode: SqlValue }>(
      'SELECT DISTINCT stateabbr, techcode FROM provider_dim WHERE hoconum = ?',
    );
    for (const hoconum of hoconums) {
      const rows = query.all(hoconum);
      const states = new Set<string>();
      const techs = new Set<string>();
      for (const r of rows) {
        const state = str(r.stateabbr);
        const tech = str(r.techcode);
        if (state) states.add(state);
        if (tech) techs.add(tech);
      }
      footprints.set(hoconum, { states: [...states].sort(), techs: [...techs].sort() });
    }
    return footprints;
  }

  /**
   * Everything getProviderSummary needs in one shot: the holding-company name
   * from the provider dimension, and the raw summary rows — `tech` included, so
   * the caller splits roll-ups from individual technologies the same way on
   * both serving paths. `null` means the provider does not exist in the
   * deployment corpus (an authoritative answer under the full-corpus marker);
   * `undefined` means serve live.
   */
  async providerSummary(
    hoconum: string,
  ): Promise<
    { holdingCompanyName: string; summaryRows: RawProviderSummaryRow[] } | null | undefined
  > {
    if (!(await this.#providersReady())) return;
    const dim = await this.#stores.providerDim.query({
      filters: [{ column: 'hoconum', op: 'eq', value: hoconum }],
      limit: MAX_PROVIDER_SUMMARY_ROWS,
      offset: 0,
    });
    if (dim.rows.length === 0) return null;
    if (!(await providerSummaryUploadReady(this.#stores.providerSummary))) return;
    const holdingCompanyName = str(dim.rows[0]?.holdingcompanyname) ?? '';
    const summary = await this.#stores.providerSummary.query({
      filters: [{ column: 'hoconum', op: 'eq', value: hoconum }],
      limit: MAX_PROVIDER_SUMMARY_ROWS,
      offset: 0,
    });
    const summaryRows = summary.rows.map((r) =>
      compact({
        d_1: str(r.d_1),
        d_2: str(r.d_2),
        d_3: str(r.d_3),
        d_4: str(r.d_4),
        d_5: str(r.d_5),
        d_6: str(r.d_6),
        d_7: str(r.d_7),
        d_8: str(r.d_8),
        hoconum: str(r.hoconum),
        tech: str(r.tech),
        ...Object.fromEntries(UPLOAD_SPEED_TIER_COLUMNS.map((column) => [column, str(r[column])])),
      }),
    );
    return { holdingCompanyName, summaryRows };
  }
}

function toRawAreaRow(r: Record<string, SqlValue>): RawAreaRow {
  return compact({
    has_0: str(r.has_0),
    has_1: str(r.has_1),
    has_2: str(r.has_2),
    has_3more: str(r.has_3more),
    id: str(r.id),
    speed: str(r.speed),
    tech: str(r.tech),
    tribal_non: str(r.tribal_non),
    type: str(r.type),
    urban_rural: str(r.urban_rural),
  });
}
