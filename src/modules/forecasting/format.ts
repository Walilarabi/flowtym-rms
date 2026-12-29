import type { ForecastNight } from '../../../supabase/functions/revenue-api/_shared/demandForecast.ts';

const n = (digits: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits, minimumFractionDigits: digits });
const n0 = n(0), n1 = n(1);
export const DASH = '–';
export const rooms = (v: number | null | undefined) => (v === null || v === undefined ? DASH : n0.format(v));
export const rooms1 = (v: number | null | undefined) => (v === null || v === undefined ? DASH : n1.format(v));
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? DASH : `${n1.format(v)} %`);
export const signed = (v: number | null | undefined, unit: string) => (v === null || v === undefined ? DASH : `${v > 0 ? '+' : ''}${n1.format(v)} ${unit}`);
export const money = (v: number | null | undefined, currency: string, digits = 0) =>
  v === null || v === undefined ? DASH : new Intl.NumberFormat('fr-FR', { style: 'currency', currency, maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v);
const fmt = (o: Intl.DateTimeFormatOptions) => (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', ...o }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
export const day = fmt({ weekday: 'short', day: '2-digit', month: 'short', year: '2-digit' });
export const shortDay = fmt({ day: '2-digit', month: 'short' });
export const fullDay = fmt({ day: 'numeric', month: 'long', year: 'numeric' });
export const month = (key: string) => fmt({ month: 'long', year: 'numeric' })(`${key}-01`);
export const dateTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'inconnue');
export const ADR_BASIS: Record<NonNullable<ForecastNight['adrBasis']>, string> = {
  carnet: 'Prix moyen des chambres déjà vendues',
  carnet_et_reference: 'Chambres vendues à leur prix, le reste au prix saisonnier N-1 ajusté',
  reference: 'Prix saisonnier N-1 ajusté de l’évolution des 8 dernières semaines',
};
export const BUCKET_LABELS = { '0-7': '0 à 7 jours', '8-30': '8 à 30 jours', '31-90': '31 à 90 jours', '91-180': '91 à 180 jours', '181-365': '181 à 365 jours' } as const;
