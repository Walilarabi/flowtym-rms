/**
 * Export CSV pour tableur français (séparateur « ; », virgule décimale, BOM).
 * Un texte commençant par = + - @, tabulation ou retour chariot serait exécuté comme formule
 * par Excel : il est neutralisé par une apostrophe. Les nombres, eux, sont écrits tels quels.
 */
export type CsvValue = string | number | null | undefined;
export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(Math.round(value * 100) / 100).replace('.', ',') : '';
  const safe = /^[\s\uFEFF]*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export const toCsv = (rows: CsvValue[][]) => `\uFEFF${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;
