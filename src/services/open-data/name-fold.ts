/**
 * @fileoverview Shared name-folding helper for FCC geography and provider substring searches.
 * @module services/open-data/name-fold
 */

const CURLY_QUOTES = /[\u2018\u2019\u201B\u02BB\u02BC\u2032]/g;
const DASH_VARIANTS = /[\u2010-\u2015\u2212]/g;
const WHITESPACE_RUN = /\s+/g;
const COMBINING_MARKS = /\p{M}+/gu;
const NON_NFD_LATIN = /[ØŁĐÐÆŒÞ]/g;
const NON_NFD_LATIN_MAP: Record<string, string> = {
  Ø: 'O',
  Ł: 'L',
  Đ: 'D',
  Ð: 'D',
  Æ: 'AE',
  Œ: 'OE',
  Þ: 'TH',
};

/**
 * Normalizes a geography or provider name fragment for case-, accent-,
 * curly-quote-, dash-variant-, and repeated-whitespace-insensitive matching.
 *
 * Does not trim leading or trailing whitespace so callers that distinguish a
 * padded fragment from an unpadded one keep that single boundary space. Uses
 * NFD (not NFKD) so fullwidth `％`/`＿` never decompose into LIKE wildcards,
 * plus explicit mappings for non-NFD Latin letters folded by PostgreSQL
 * `unaccent()` so live Socrata and local mirror/BDC matching stay aligned.
 */
export function foldSearchName(value: string): string {
  return value
    .replace(CURLY_QUOTES, "'")
    .replace(DASH_VARIANTS, '-')
    .replace(WHITESPACE_RUN, ' ')
    .replace(COMBINING_MARKS, '')
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .toUpperCase()
    .replace(NON_NFD_LATIN, (ch) => NON_NFD_LATIN_MAP[ch] ?? ch);
}
