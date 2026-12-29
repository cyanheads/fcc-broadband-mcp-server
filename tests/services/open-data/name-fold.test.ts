/**
 * @fileoverview Unit and linear-time scaling tests for foldSearchName.
 * @module tests/services/open-data/name-fold.test
 */

import { describe, expect, it } from 'vitest';
import { foldSearchName } from '@/services/open-data/name-fold.js';

describe('foldSearchName', () => {
  it.each([
    ['Doña Ana County, NM', 'DONA ANA COUNTY, NM'],
    ['Dona Ana', 'DONA ANA'],
    ['Mayagüez Municipio, PR', 'MAYAGUEZ MUNICIPIO, PR'],
    ['Mayaguez', 'MAYAGUEZ'],
    ['América Móvil', 'AMERICA MOVIL'],
    ['America Movil', 'AMERICA MOVIL'],
    ['Casper, WY', 'CASPER, WY'],
    ['AT&T', 'AT&T'],
    ['Lørenskog', 'LORENSKOG'],
    ['Øresund', 'ORESUND'],
    ['Łódź', 'LODZ'],
    ['Đakovo', 'DAKOVO'],
    ['Ðurđevac', 'DURDEVAC'],
    ['Ægir', 'AEGIR'],
    ['Cœur', 'COEUR'],
    ['Þórshöfn', 'THORSHOFN'],
    ['Straße', 'STRASSE'],
  ])('folds case and diacritics for %j -> %j', (input, expected) => {
    expect(foldSearchName(input)).toBe(expected);
  });

  it.each([
    ['\u2018', 'Coeur d\u2018Alene'],
    ['\u2019', 'Coeur d\u2019Alene'],
    ['\u201B', 'Coeur d\u201BAlene'],
    ['\u02BB', 'Coeur d\u02BBAlene'],
    ['\u02BC', 'Coeur d\u02BCAlene'],
    ['\u2032', 'Coeur d\u2032Alene'],
  ])('maps curly quote %j to straight ASCII apostrophe', (_quote, input) => {
    expect(foldSearchName(input)).toBe("COEUR D'ALENE");
  });

  it.each([
    ['\u2010', 'Winston\u2010Salem'],
    ['\u2011', 'Winston\u2011Salem'],
    ['\u2012', 'Winston\u2012Salem'],
    ['\u2013', 'Winston\u2013Salem'],
    ['\u2014', 'Winston\u2014Salem'],
    ['\u2015', 'Winston\u2015Salem'],
    ['\u2212', 'Winston\u2212Salem'],
  ])('maps dash variant %j to ASCII hyphen-minus', (_dash, input) => {
    expect(foldSearchName(input)).toBe('WINSTON-SALEM');
  });

  it('collapses internal whitespace runs while preserving outer boundary space', () => {
    expect(foldSearchName('Dona   Ana')).toBe('DONA ANA');
    expect(foldSearchName("Burke's\t\r\n  Garden")).toBe("BURKE'S GARDEN");
    expect(foldSearchName('  Comcast  ')).toBe(' COMCAST ');
    expect(foldSearchName(' Comcast')).toBe(' COMCAST');
    expect(foldSearchName('   ')).toBe(' ');
    expect(foldSearchName('a  \u0301  é')).toBe('A  E');
  });

  it('preserves ASCII and fullwidth wildcards without NFKD compatibility folding', () => {
    expect(foldSearchName('%_')).toBe('%_');
    expect(foldSearchName('\uFF05\uFF3F')).toBe('\uFF05\uFF3F');
  });

  it('does not expand abbreviations', () => {
    expect(foldSearchName('Saint Louis')).toBe('SAINT LOUIS');
    expect(foldSearchName('St. Louis')).toBe('ST. LOUIS');
    expect(foldSearchName('Saint Louis')).not.toBe(foldSearchName('St. Louis'));
  });

  describe('linear-time scaling', () => {
    const SMALL_N = 5_000;
    const LARGE_N = 320_000; // 64x span
    const BATCH_PAIRS = 5;

    function cpuUs(fn: () => void): number {
      const start = process.threadCpuUsage();
      fn();
      const delta = process.threadCpuUsage(start);
      return delta.user + delta.system;
    }

    it('bounds CPU growth for Unicode input', () => {
      const input = (n: number) => '\u0301\u0327'.repeat(n / 2);
      const small = input(SMALL_N);
      foldSearchName(small);
      for (let n = SMALL_N * 2; n <= LARGE_N; n *= 2) {
        const large = input(n);
        let growth = Infinity;
        let cost = Infinity;
        for (let pair = 0; pair < BATCH_PAIRS; pair++) {
          const baseline =
            cpuUs(() => {
              for (let i = 0; i < 8; i++) foldSearchName(small);
            }) / 8;
          const elapsed = cpuUs(() => foldSearchName(large));
          cost = Math.min(cost, elapsed);
          growth = Math.min(growth, elapsed / baseline);
        }
        expect(cost).toBeLessThan(50_000);
        expect(growth).toBeLessThan((4 * n) / SMALL_N);
      }
    }, 0);

    const shapes: ReadonlyArray<[string, (n: number) => string]> = [
      ['line-break section shape', (n) => `${'§1 x'.repeat(n)}\ny`],
      ['CRLF whitespace run', (n) => '  \r\n'.repeat(n)],
      ['curly-quote alternating', (n) => 'a\u2019\u2018\u02BC'.repeat(n)],
      ['dash-variant alternating', (n) => 'a\u2013\u2014\u2212'.repeat(n)],
      ['accented unicode combining marks', (n) => 'e\u0301n\u0303u\u0308 '.repeat(n)],
      ['non-NFD Latin characters', (n) => 'øłđðæœþ'.repeat(n)],
      ['mixed worst-case', (n) => 'Doña\u2019s\u2013  \t\r\n'.repeat(n)],
    ];

    it('scales linearly over a 64x span (5k -> 320k) across worst-case shapes', () => {
      // Warm up JIT / ICU normalization tables once before measuring.
      for (const [, build] of shapes) {
        foldSearchName(build(1_000));
      }

      for (const [label, build] of shapes) {
        const smallInput = build(SMALL_N);
        const largeInput = build(LARGE_N);

        // Scale iterations at SMALL_N so both measurements exceed timer quantization
        // (~1 ms floor) while measuring per-call CPU time at each size.
        const smallReps = 16;
        let minSmallPerCall = Number.POSITIVE_INFINITY;
        let minLargePerCall = Number.POSITIVE_INFINITY;

        for (let pair = 0; pair < BATCH_PAIRS; pair++) {
          const smallUs = cpuUs(() => {
            for (let i = 0; i < smallReps; i++) {
              foldSearchName(smallInput);
            }
          });
          const largeUs = cpuUs(() => {
            foldSearchName(largeInput);
          });
          minSmallPerCall = Math.min(minSmallPerCall, smallUs / smallReps);
          minLargePerCall = Math.min(minLargePerCall, largeUs);
        }

        // Linear O(n) across 64x input growth expects ~64x CPU; O(n^2) would be ~4,096x.
        // Floor denominator at 10 us to guard against coarse thread-CPU ticks on fast shapes.
        const ratio = minLargePerCall / Math.max(minSmallPerCall, 10);
        expect(
          ratio,
          `${label}: 64x growth ratio ${ratio.toFixed(1)}x (small=${minSmallPerCall.toFixed(1)}us, large=${minLargePerCall.toFixed(1)}us)`,
        ).toBeLessThan(300);
      }
    }, 0);
  });
});
