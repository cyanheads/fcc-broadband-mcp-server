/**
 * @fileoverview Replays the FCC Public Data API examples through both BDC tools.
 */

import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listDownloadsTool } from '@/mcp-server/tools/definitions/list-downloads.tool.js';
import { listFilingPeriodsTool } from '@/mcp-server/tools/definitions/list-filing-periods.tool.js';
import { initBdcApiService } from '@/services/bdc-api/bdc-api-service.js';

// Reduced wire examples from FCC BDC Public Data API §§3.1–3.4.
const dates = [
  { data_type: 'availability', as_of_date: '2022-12-31' },
  { data_type: 'challenge', as_of_date: '2022-12-31' },
  { data_type: 'availability', as_of_date: '2024-06-30' },
  // Section 3.3 documents this challenge endpoint even though §3.1's sample omits it.
  { data_type: 'challenge', as_of_date: '2024-06-30' },
  { data_type: 'challenge', as_of_date: '2025-02-28' },
];
const idahoGis = {
  file_id: 970177,
  category: 'Provider',
  subcategory: 'Hexagon Coverage',
  technology_type: 'Mobile Broadband',
  technology_code: '300',
  technology_code_desc: '3G',
  speed_tier: null,
  state_fips: '16',
  state_name: 'Idaho',
  provider_id: '360114',
  provider_name: 'Union Holding Corp.',
  file_type: 'gis',
  file_name: 'bdc_16_360114_3G_mobile_broadband_h3_J24_04mar2025',
  record_count: '18401',
};
const challenges = [
  {
    file_id: 5779,
    category: 'Fabric Challenge - In Progress',
    state_fips: '01',
    state_name: 'Alabama',
    record_count: '790',
  },
  {
    file_id: 5780,
    category: 'Fabric Challenge - In Progress',
    state_fips: '02',
    state_name: 'Alaska',
    record_count: '11124',
  },
];

describe('BDC manifests across both MCP output surfaces', () => {
  beforeEach(() => {
    initBdcApiService({} as AppConfig, {} as StorageService, {
      bdcUsername: 'test-user',
      bdcHashValue: 'test-hash',
      mirrorEnabled: false,
      mirrorPath: 'data/fcc-mirror',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const endpoint = new URL(url).pathname;
        const response = (data: unknown[], resultCount: number) =>
          Response.json({
            data,
            result_count: resultCount,
            status_code: 200,
            message: null,
            status: 'successful',
          });
        if (endpoint.endsWith('/listAsOfDates')) return response(dates, dates.length);
        if (endpoint.endsWith('/listAvailabilityData/2024-06-30'))
          return response([idahoGis], 11475);
        if (endpoint.endsWith('/listChallengeData/2024-06-30')) return response(challenges, 258);
        throw new Error(`Unexpected FCC endpoint ${endpoint}`);
      }),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it('retains both December 2022 data types in filing discovery', async () => {
    const result = await runToolContract(listFilingPeriodsTool, { include_bdc: true });
    expect(result.structuredContent).toMatchObject({
      bdcCount: 5,
      periods: expect.arrayContaining([
        { source: 'bdc', asOfDate: '2022-12-31', dataType: 'availability' },
        { source: 'bdc', asOfDate: '2022-12-31', dataType: 'challenge' },
      ]),
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain('| 2022-12-31 | BDC (availability) |');
    expect(text).toContain('| 2022-12-31 | BDC (challenge) |');
  });

  it('lists the Idaho GIS row under the USPS filter with a credential-free download URL', async () => {
    const result = await runToolContract(listDownloadsTool, {
      as_of_date: '2024-06-30',
      state: 'ID',
    });
    const downloadUrl =
      'https://bdc.fcc.gov/api/public/map/downloads/downloadFile/availability/970177/1';
    expect(result.structuredContent).toMatchObject({
      totalFiles: 1,
      files: [
        { fileId: '970177', stateFips: '16', stateAbbr: 'ID', recordCount: 18401, downloadUrl },
      ],
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain(downloadUrl);
    expect(text).toContain('970177');
    expect(text).toContain('Idaho (ID)');
    expect(text).toContain('State FIPS:** 16');
    expect(text).toContain((18401).toLocaleString());
  });

  it('filters Alabama challenge rows by category and state and identifies the omitted file name', async () => {
    const result = await runToolContract(listDownloadsTool, {
      as_of_date: '2024-06-30',
      data_type: 'challenge',
      category: 'Fabric Challenge - In Progress',
      state: 'AL',
    });
    const downloadUrl = 'https://bdc.fcc.gov/api/public/map/downloads/downloadFile/challenge/5779';
    expect(result.structuredContent).toMatchObject({
      totalFiles: 1,
      files: [
        {
          fileId: '5779',
          fileName: '',
          stateFips: '01',
          stateAbbr: 'AL',
          recordCount: 790,
          downloadUrl,
        },
      ],
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain('File name not provided');
    expect(text).toContain('5779');
    expect(text).toContain('Alabama (AL)');
    expect(text).toContain('State FIPS:** 01');
    expect(text).toContain('Records:** 790');
    expect(text).toContain(downloadUrl);
  });

  it('applies the cap before manifest paging and resumes after the last returned file', async () => {
    const manifest = Array.from({ length: 2_201 }, (_, i) => ({
      ...idahoGis,
      file_id: 970177 + i,
    }));
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Response.json({
          status: 'successful',
          status_code: 200,
          data: url.endsWith('/listAsOfDates') ? dates : manifest,
        }),
      ),
    );
    const args = { as_of_date: '2024-06-30', state: 'ID', limit: 2_201 };
    const first = await runToolContract(listDownloadsTool, args);
    expect(first.structuredContent).toMatchObject({
      count: 2_200,
      nextOffset: 2_200,
      totalFiles: 2_201,
      notice: expect.stringContaining('offset=2200'),
    });
    expect(JSON.stringify(first.content)).toContain('offset=2200');

    const rest = await runToolContract(listDownloadsTool, { ...args, offset: 2_200 });
    expect(rest.structuredContent).toMatchObject({
      count: 1,
      totalFiles: 2_201,
      files: [{ fileId: '972377' }],
    });
    expect(rest.structuredContent).not.toHaveProperty('nextOffset');
    expect(JSON.stringify(rest.content)).toContain('this is the last page');
  });
});
