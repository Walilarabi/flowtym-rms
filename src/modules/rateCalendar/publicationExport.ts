import type { PublicationLine } from '../../../supabase/functions/revenue-api/_shared/rateCalendar.ts';

/** Un texte qui commence par = + - @ serait exécuté comme formule par un tableur : on le neutralise. */
export const safeText = (v: string) => /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
type Value = string | number | null;
const yes = (v: boolean) => v ? 'oui' : 'non';
export function publicationRows(lines: PublicationLine[]): Value[][] {
  const head = ['Nuit', 'Typologie', 'Plan', 'Devise', 'Tarif', 'Séjour minimum', 'Séjour maximum', 'Arrivée interdite', 'Départ interdit', 'Vente fermée', 'Tarif PMS observé', 'Observé le', 'Écart', 'Statut', 'Contrôles'];
  return [head, ...lines.map((l): Value[] => [l.stayDate, safeText(l.roomTypeCode), safeText(l.ratePlanCode), l.currency, l.rate, l.minStay, l.maxStay, yes(l.cta), yes(l.ctd), yes(l.stop), l.pmsRate, l.pmsObservedAt, l.delta, l.errors.length ? 'exclu' : 'prêt à publier (simulation)', safeText([...l.errors, ...l.warnings, ...l.info].join(' ; '))])];
}
/** CSV français : point-virgule, virgule décimale, BOM pour Excel. */
export const toCsv = (rows: Value[][]) => '\uFEFF' + rows.map((r) => r.map((v) => v === null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : `"${v.replace(/"/g, '""')}"`).join(';')).join('\r\n');

export async function download(lines: PublicationLine[], name: string, format: 'csv' | 'xlsx'): Promise<void> {
  const rows = publicationRows(lines);
  let blob: Blob;
  if (format === 'csv') blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
  else {
    const XLSX = await import('xlsx');
    const sheet = XLSX.utils.aoa_to_sheet(rows), book = XLSX.utils.book_new();
    sheet['!cols'] = rows[0].map((h, i) => ({ wch: i === rows[0].length - 1 ? 60 : Math.max(12, String(h).length + 2) }));
    XLSX.utils.book_append_sheet(book, sheet, 'Simulation');
    blob = new Blob([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = `${name}.${format}`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
