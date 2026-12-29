/**
 * @fileoverview FCC broadband providers directory resource — one page of Form 477
 * holding companies, addressable by offset.
 * @module mcp-server/resources/definitions/providers-list.resource
 */

import { resource, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { fccDeadline } from '@/services/fcc-deadline.js';
import { FORM477_SNAPSHOT_LABEL } from '@/services/open-data/area-filing-periods.js';
import { getOpenDataService } from '@/services/open-data/open-data-service.js';

const PAGE_SIZE = 25;

export const providersListResource = resource('fcc-broadband://providers/list/{offset}', {
  name: 'fcc-broadband-providers-list',
  description:
    'One page of companies with a June 2021 national all-technology population row: up to 25 holding company numbers (hoconum) ordered by hoconum ascending, each resolved to its company name when available. ' +
    'Read fcc-broadband://providers/list/0 for the first page, then follow the nextOffset each response carries; every page also reports the directory total. ' +
    'Paging is for browsing the directory — to find one company by name, call fcc_search_providers instead. ' +
    'Feed a hoconum to fcc_get_provider for that company national coverage profile. ' +
    'Data is as of June 2021.',
  mimeType: 'application/json',
  params: z.object({
    offset: z
      .string()
      .regex(/^\d+$/)
      .describe(
        'Zero-based index of the first holding company on the page, digits only. Start at "0" and follow each response\'s nextOffset.',
      ),
  }),
  output: z.object({
    providers: z
      .array(
        z
          .object({
            hoconum: z
              .string()
              .describe('Holding company number — pass to fcc_get_provider for its profile.'),
            holdingCompanyName: z
              .string()
              .optional()
              .describe(
                'Holding company name from the FCC deployment table. The page notice distinguishes unmatched and unavailable names.',
              ),
          })
          .describe('A holding company entry.'),
      )
      .describe('Holding companies on this page, ordered by hoconum ascending.'),
    offset: z.number().describe('Zero-based index of the first entry on this page.'),
    pageSize: z.number().describe('Maximum entries one page returns.'),
    count: z
      .number()
      .describe(
        'Entries actually returned on this page. Zero when the offset is past the end of the directory.',
      ),
    total: z
      .number()
      .describe(
        'Holding companies with a national all-technology population row, across every page.',
      ),
    nextOffset: z
      .number()
      .optional()
      .describe(
        'Offset to read for the next page. Omitted on the last page and when the offset is past the end.',
      ),
    dataVintage: z.string().describe('Data vintage.'),
    notice: z
      .string()
      .describe(
        'Where this page sits in the directory, how to continue, and how to resolve a company name to a hoconum.',
      ),
  }),

  errors: [
    {
      reason: 'fcc_open_data_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: true,
      when: 'Required FCC Open Data reads exceed the shared 48 second deadline.',
      recovery: 'Retry the request later when FCC Open Data is available.',
    },
  ],

  async handler(params, ctx) {
    const offset = parseInt(params.offset, 10);
    const service = getOpenDataService();
    using requestCtx = fccDeadline(ctx, () =>
      ctx.fail(
        'fcc_open_data_timeout',
        'FCC Open Data reads exceeded their shared 48 second deadline.',
      ),
    );
    const page = await service.listProviders({ limit: PAGE_SIZE, offset }, requestCtx);

    const unavailableIds = new Set<string>();
    const names = await service.getProviderNames(
      page.providers.map((p) => p.hoconum),
      ctx,
      unavailableIds,
    );
    const providers = page.providers.map((p) => {
      const holdingCompanyName = names.get(p.hoconum);
      return { hoconum: p.hoconum, ...(holdingCompanyName && { holdingCompanyName }) };
    });

    const nextOffset = offset + providers.length;
    const hasMore = providers.length > 0 && nextOffset < page.total;

    /*
     * An empty page is ambiguous on its own — an exhausted directory and an
     * empty one look identical — so the notice names which of the two it is.
     */
    const notices: string[] = [];
    if (page.total === 0) {
      notices.push('The holding-company directory is empty — FCC Open Data returned no entries.');
    } else if (providers.length === 0) {
      notices.push(
        `Offset ${offset} is past the end of the directory, which holds ${page.total} companies. Read fcc-broadband://providers/list/0 to start over.`,
      );
    } else {
      const range = `${offset + 1}–${offset + providers.length} of ${page.total}`;
      notices.push(
        hasMore
          ? `Showing holding companies ${range}. Read fcc-broadband://providers/list/${nextOffset} for the next page.`
          : `Showing holding companies ${range} — this is the last page.`,
      );
    }
    const unmatched = providers.filter(
      (p) => p.holdingCompanyName === undefined && !unavailableIds.has(p.hoconum),
    );
    const unavailable = providers.filter((p) => unavailableIds.has(p.hoconum));
    if (unmatched.length > 0) {
      notices.push(
        `${unmatched.length} of the ${providers.length} entries have no holdingCompanyName because the FCC deployment lookup returned no name for these holding company numbers: ${unmatched.map((p) => p.hoconum).join(', ')}.`,
      );
    }
    if (unavailable.length > 0) {
      notices.push(
        `The FCC deployment name lookup was unavailable for holding company numbers ${unavailable.map((p) => p.hoconum).join(', ')}. Retry the page to resolve those names.`,
      );
    }
    notices.push(
      'This directory counts companies with a June 2021 national all-technology population row. To look up a name or include companies with deployment filings only, use fcc_search_providers.',
    );

    ctx.log.info('fcc-broadband-providers-list', {
      offset,
      count: providers.length,
      total: page.total,
      unmatched: unmatched.length,
      unavailable: unavailable.length,
    });

    return {
      providers,
      offset,
      pageSize: PAGE_SIZE,
      count: providers.length,
      total: page.total,
      ...(hasMore && { nextOffset }),
      dataVintage: FORM477_SNAPSHOT_LABEL,
      notice: notices.join(' '),
    };
  },

  list: () => ({
    resources: [
      {
        uri: 'fcc-broadband://providers/list/0',
        name: 'fcc-broadband-providers-list',
        mimeType: 'application/json',
      },
    ],
  }),
});
