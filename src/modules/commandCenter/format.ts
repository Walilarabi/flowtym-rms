import { KPIS, type KpiKey } from '../../../supabase/functions/revenue-api/_shared/commandCenterKpis.ts';

type N = number | null | undefined;
const cache = new Map<string, Intl.NumberFormat>();
const nf = (key: string, o: Intl.NumberFormatOptions) => { let f = cache.get(key); if (!f) { f = new Intl.NumberFormat('fr-FR', o); cache.set(key, f); } return f; };
/** Arrondi d'abord : ni « −0 », ni « +0 ». Signe moins typographique. */
const clean = (v: number, digits: number) => { const k = 10 ** digits; return Math.round(v * k) / k || 0; };
/** L'espace fine insécable est presque invisible dans la police de l'application. */
const minus = (s: string) => s.replace('-', '−').replace(/\u202f/g, '\u00a0');
export const NA = 'n. d.';
export const num = (v: N, digits = 0) => v === null || v === undefined ? NA : minus(nf(`n${digits}`, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(clean(v, digits)));
export const money = (v: N, currency: string, digits = 0) => v === null || v === undefined ? NA : minus(nf(`m${currency}${digits}`, { style: 'currency', currency: currency.trim(), maximumFractionDigits: digits, minimumFractionDigits: digits }).format(clean(v, digits)));
export const pct = (v: N, digits = 1) => v === null || v === undefined ? NA : `${num(v, digits)}\u00a0%`;
export const signed = (v: N, format: (n: number) => string) => v === null || v === undefined ? NA : `${format(v).startsWith('−') || /^[0,.\s\u00a0\u202f]*(\D*)$/.test(format(v)) ? '' : '+'}${format(v)}`;
export const signedNum = (v: N, digits = 0) => signed(v, (n) => num(n, digits));
export const signedPct = (v: N) => signed(v, (n) => pct(n));
export const points = (v: N) => signed(v, (n) => `${num(n, 1)}\u00a0pt`);
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)}\u00a0${Math.abs(n) >= 2 ? many : one}`;

const d = (o: Intl.DateTimeFormatOptions) => { const f = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', ...o }); return (iso: string) => f.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)); };
export const dayLong = d({ weekday: 'long', day: 'numeric', month: 'long' });
export const dayShort = d({ weekday: 'short', day: 'numeric', month: 'short' });
export const dayTick = d({ day: 'numeric', month: 'short' });
const full = d({ day: 'numeric', month: 'long', year: 'numeric' });
export const dayFull = (iso: string) => full(iso).replace(/^1 /, '1er ');
export const monthLong = d({ month: 'long', year: 'numeric' });
const time = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const stamp = (iso: string | null | undefined) => iso ? time.format(new Date(iso)) : 'date inconnue';
export const age = (hours: number) => hours < 1 ? 'il y a moins d’une heure' : hours < 48 ? `il y a ${Math.floor(hours)}\u00a0h` : `il y a ${Math.floor(hours / 24)}\u00a0jours`;
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function kpiText(key: KpiKey, v: N, currency: string): string {
  switch (KPIS[key].unit) {
    case 'pct': return pct(v);
    case 'money': return money(v, currency);
    case 'money2': return money(v, currency, 2);
    case 'days': return v === null || v === undefined ? NA : plural(Math.round(v), 'jour');
    case 'nights': return v === null || v === undefined ? NA : `${num(v, 1)}\u00a0${v >= 2 ? 'nuits' : 'nuit'}`;
    default: return num(v);
  }
}
/** Couleur d'un écart : toujours accompagnée d'un signe, jamais seule. */
export const deltaTone = (v: N, higherIsBetter: boolean | null = true) => v === null || v === undefined || Math.abs(v) < 0.05 || higherIsBetter === null ? 'text-slate-600 dark:text-slate-300'
  : (v > 0) === higherIsBetter ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300';
