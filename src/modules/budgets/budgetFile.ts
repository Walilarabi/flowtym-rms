/** Import et export du budget (CSV, Excel). Pur, hors lecture du classeur. */
import * as XLSX from 'xlsx';
import { DATASETS } from '../../domain/ingestion/datasets';
import { headerScore } from '../../domain/ingestion/columnMapping';
import { readTabularFile, type RawTable } from '../../domain/ingestion/tabularReader';
import { isBlank, normalizeToken, parseDateValue, parseIntegerValue, parseMonthValue, parseNumberValue } from '../../domain/ingestion/valueParsers';
import { daysInMonth, type BudgetLine } from '../../../supabase/functions/revenue-api/_shared/budgetForecast';

/** Un texte qui commence par = + - @ ou une tabulation est exécuté comme formule par un tableur : on le neutralise. */
export const safeCell = (v: string | number): string | number => typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
const HEADERS = ['Mois', 'Segment', 'Nuitées', 'ADR', 'CA hébergement'];
const matrix = (lines: BudgetLine[]): Array<Array<string | number>> => [HEADERS, ...lines.map((l) => [l.month.slice(0, 7), l.segment === 'total' ? 'Total' : l.segment, l.rooms_sold, l.rooms_sold ? Math.round(l.room_revenue / l.rooms_sold * 100) / 100 : '', l.room_revenue].map(safeCell))];
export function budgetCsv(lines: BudgetLine[]): string {
  const cell = (v: string | number) => { const s = typeof v === 'number' ? String(v).replace('.', ',') : v; return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return `\ufeff${matrix(lines).map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}
export function budgetXlsx(lines: BudgetLine[]): Uint8Array {
  const sheet = XLSX.utils.aoa_to_sheet(matrix(lines));
  sheet['!cols'] = [{ wch: 10 }, { wch: 20 }, { wch: 10 }, { wch: 10 }, { wch: 16 }];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Budget');
  return new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

export type BudgetImport = { lines: BudgetLine[]; bySegment: boolean; errors: string[]; notes: string[] };
/** Lit un tableau : mois obligatoire, puis deux valeurs parmi nuitées (ou occupation), ADR et CA. Une ligne douteuse est refusée avec son numéro. */
export function parseBudget(raw: RawTable, year: number, roomCount: number | null): BudgetImport {
  const out: BudgetImport = { lines: [], bySegment: false, errors: [], notes: [...raw.notes] };
  const sheet = raw.sheets[0];
  if (!sheet) return { ...out, errors: ['Fichier vide'] };
  if (raw.sheets.length > 1) out.notes.push(`Seule la première feuille (« ${sheet.name} ») est lue.`);
  const column = (key: string) => {
    const field = DATASETS.budget_targets.fields.find((f) => f.key === key)!;
    const scored = sheet.headers.map((h, i) => ({ i, s: headerScore(h, field) })).sort((a, b) => b.s - a.s)[0];
    return scored && scored.s >= 0.8 ? scored.i : -1;
  };
  const c = { month: column('period'), rooms: column('rooms_sold_target'), occ: column('occupancy_target_pct'), adr: column('adr_target'), revenue: column('room_revenue_target'), segment: sheet.headers.findIndex((h) => ['segment', 'segment client', 'marche'].includes(normalizeToken(h))) };
  if (c.month < 0) return { ...out, errors: ['Colonne « Mois » introuvable'] };
  if ([c.rooms, c.occ, c.adr, c.revenue].filter((i) => i >= 0).length < 2) return { ...out, errors: ['Deux colonnes au moins sont attendues parmi Nuitées, Occupation, ADR et CA hébergement'] };
  let ignored = 0;
  sheet.rows.forEach((row, i) => {
    const where = `Ligne ${sheet.rowNumbers[i]}`, at = (k: number) => k < 0 ? null : row[k];
    const read = (k: number, label: string, integer = false): number | null => {
      const v = at(k);
      if (isBlank(v)) return null;
      const p = integer ? parseIntegerValue(v) : parseNumberValue(v);
      if (p.ok) { if (p.value < 0) { out.errors.push(`${where} : ${label} négatif`); return NaN; } return p.value; }
      out.errors.push(`${where} : ${label}, ${'reason' in p ? p.reason : 'illisible'}`); return NaN;
    };
    const asMonth = parseMonthValue(at(c.month)), asDate = asMonth.ok ? asMonth : parseDateValue(at(c.month));
    if (!asDate.ok) { if (/^(total|annee|année|cumul)/.test(normalizeToken(at(c.month)))) ignored++; else out.errors.push(`${where} : mois non reconnu`); return; }
    const month = `${asDate.value.slice(0, 7)}-01`;
    if (Number(month.slice(0, 4)) !== year) { out.errors.push(`${where} : ${month.slice(0, 7)} est hors de l'exercice ${year}`); return; }
    const label = String(at(c.segment) ?? '').trim();
    const segment = c.segment < 0 || label === '' || normalizeToken(label) === 'total' ? 'total' : label;
    let rooms = read(c.rooms, 'nuitées', true);
    const occ = read(c.occ, 'occupation'), adr = read(c.adr, 'ADR'), revenue = read(c.revenue, 'CA hébergement');
    if ([rooms, occ, adr, revenue].some((v) => Number.isNaN(v))) return;
    if (rooms === null && occ !== null && roomCount && segment === 'total') rooms = Math.round(roomCount * daysInMonth(month) * occ / 100);
    if (rooms === null && adr && revenue !== null) rooms = Math.round(revenue / adr);
    const amount = revenue ?? (rooms !== null && adr !== null ? Math.round(rooms * adr * 100) / 100 : null);
    if (rooms === null || amount === null) { out.errors.push(`${where} : il manque les nuitées ou le chiffre d'affaires (ou de quoi les calculer)`); return; }
    // Trois valeurs données et contradictoires : on refuse plutôt que d'en choisir une en silence.
    if (revenue !== null && adr !== null && rooms > 0 && Math.abs(rooms * adr - revenue) > Math.max(1, revenue * 0.01)) { out.errors.push(`${where} : nuitées × ADR ne correspond pas au CA`); return; }
    if (out.lines.some((l) => l.month === month && l.segment === segment)) { out.errors.push(`${where} : ${month.slice(0, 7)} déjà lu${segment === 'total' ? '' : ` pour ${segment}`}`); return; }
    out.lines.push({ month, segment, rooms_sold: rooms, room_revenue: amount });
  });
  if (ignored) out.notes.push(`${ignored} ligne(s) de total ignorée(s).`);
  out.bySegment = out.lines.some((l) => l.segment !== 'total');
  if (out.bySegment && out.lines.some((l) => l.segment === 'total')) { out.lines = out.lines.filter((l) => l.segment !== 'total'); out.notes.push('Lignes « Total » ignorées : le total se calcule depuis les segments.'); }
  if (!out.lines.length && !out.errors.length) out.errors.push('Aucune ligne exploitable');
  return out;
}
export const importBudget = (bytes: Uint8Array, fileName: string, year: number, roomCount: number | null): BudgetImport => parseBudget(readTabularFile(bytes, fileName), year, roomCount);
