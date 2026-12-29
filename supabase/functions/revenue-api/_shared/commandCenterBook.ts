/**
 * Centre de commande : lecture des réservations par typologie, segment et canal. Pur.
 * Entrée = état des réservations à un instant (currentStates), source de référence seulement.
 */
import { shiftDate } from "./demandForecast.ts";
import type { ReservationEventRow } from "./importedData.ts";
import { calculateAdr, safeDivide } from "./kpi.ts";
import { sumKnown } from "./commandCenter.ts";

export type BookFilter = { roomTypeId: string | null; segment: string | null; channel: string | null };
export type Dimension = "segment" | "channel";
/** Valeur affichée quand l'export ne renseigne ni segment ni canal. */
export const UNKNOWN = "Non renseigné";
const label = (v: string | null | undefined) => (v ?? "").trim() || UNKNOWN;
export const isFiltered = (f: BookFilter) => f.roomTypeId !== null || f.segment !== null || f.channel !== null;
export const matches = (s: ReservationEventRow, f: BookFilter) =>
  (f.roomTypeId === null || s.room_type_id === f.roomTypeId) && (f.segment === null || label(s.segment) === f.segment) && (f.channel === null || label(s.channel) === f.channel);

const HELD = new Set(["confirmed", "checked_out"]);
const time = (v: string | null | undefined) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
const roomsOf = (s: ReservationEventRow) => { const n = Number(s.rooms_count ?? 1); return Number.isFinite(n) && n > 0 ? n : 1; };
const nightsBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
/** CA net par nuit et pour toutes les chambres ; null si base fiscale ou devise non exploitable. */
export function nightlyRevenue(s: ReservationEventRow, currency: string): number | null {
  const total = s.room_revenue === null || s.room_revenue === undefined || s.room_revenue === "" ? NaN : Number(s.room_revenue), n = nightsBetween(s.arrival_date, s.departure_date);
  if (s.revenue_basis !== "net_of_tax" || !Number.isFinite(total) || n <= 0 || (s.currency ?? currency).trim().toUpperCase() !== currency.trim().toUpperCase()) return null;
  return total / n;
}
const byKey = (a: ReservationEventRow, b: ReservationEventRow) => a.reservation_key < b.reservation_key ? -1 : a.reservation_key > b.reservation_key ? 1 : 0;

export type DayBook = { rooms: number; revenue: number | null };
/** Chambres et CA par nuit pour les réservations retenues par `keep`. */
export function dailyBook(states: ReservationEventRow[], from: string, to: string, currency: string, keep: (s: ReservationEventRow, night: string) => boolean = (s) => HELD.has(s.status)): Map<string, DayBook> {
  const out = new Map<string, DayBook>();
  for (let d = from; d <= to; d = shiftDate(d, 1)) out.set(d, { rooms: 0, revenue: 0 });
  for (const s of [...states].sort(byKey)) {
    if (s.departure_date <= from || s.arrival_date > to) continue;
    const perNight = nightlyRevenue(s, currency), n = roomsOf(s);
    for (let d = s.arrival_date < from ? from : s.arrival_date; d < s.departure_date && d <= to; d = shiftDate(d, 1)) {
      if (!keep(s, d)) continue;
      const x = out.get(d)!;
      x.rooms += n; x.revenue = x.revenue === null || perNight === null ? null : x.revenue + perNight;
    }
  }
  for (const x of out.values()) if (x.revenue !== null) x.revenue = Math.round(x.revenue * 100) / 100;
  return out;
}

// ---------------------------------------------------------------------------
// N-1 à la même date de réservation, reconstitué
// ---------------------------------------------------------------------------
/** Réservation présente au carnet à l'instant `at`, d'après ses dates de réservation et d'annulation. */
export function wasBookedAt(s: ReservationEventRow, at: number): boolean {
  const booked = time(s.booked_at);
  if (booked === null || booked > at) return false;
  if (HELD.has(s.status) || s.status === "no_show") return true;
  const cancelled = time(s.cancelled_at);
  return s.status === "cancelled" && cancelled !== null && cancelled > at;
}
/** Garde pour une nuit N-1 : séjournée si la nuit d'origine est passée, sinon présente au carnet il y a 364 jours. */
export const lastYearKeeper = (today: string, nowMs: number) => {
  const cutoff = nowMs - 364 * 86_400_000;
  return (s: ReservationEventRow, night: string) => shiftDate(night, 364) < today ? HELD.has(s.status) : wasBookedAt(s, cutoff);
};
/**
 * La reconstitution n'est acceptée que si les séjours N-1 trouvés dans l'export redonnent le
 * réalisé importé, à 3 % près. Sinon la part N-1 serait celle d'un export incomplet.
 */
export function lastYearCoverage(finalBook: Map<string, DayBook>, realised: Map<string, number | null>): { ok: boolean; reason: string | null } {
  const nights = [...finalBook.keys()], known = sumKnown(nights, (d) => realised.get(d) ?? null);
  if (known === null) return { ok: false, reason: "Réalisé N-1 incomplet : la reconstitution par réservation ne peut pas être vérifiée." };
  const found = nights.reduce((s, d) => s + finalBook.get(d)!.rooms, 0);
  if (Math.abs(found - known) <= Math.max(1, known * 0.03)) return { ok: true, reason: null };
  return { ok: false, reason: `Réservations N-1 incomplètes dans l'export PMS : ${Math.round(found)} nuitées retrouvées pour ${Math.round(known)} réalisées.` };
}

// ---------------------------------------------------------------------------
// Canaux, commissions, répartition
// ---------------------------------------------------------------------------
const plain = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const DIRECT = /\b(direct(e|s|es)?|brand|site (officiel|web|internet|hotel)|website|walk[- ]?ins?|telephone|phone|comptoir|reception)\b/;
/** Vente directe d'après le nom du canal : la règle est écrite dans docs/KPI_DEFINITIONS.md. */
export const isDirectChannel = (channel: string) => DIRECT.test(plain(channel));

export type Commission = { code: string; label: string; pct: number; basis: "ttc" | "ht" };
export type CommissionRate = { pct: number | null; reason: string | null };
const compact = (v: string) => plain(v).replace(/[^a-z0-9]/g, "");
/** Taux de commission rapporté au CA HORS TAXES. Une commission assise sur le TTC exige la TVA. */
export function commissionOnNet(channel: string, commissions: Commission[], vatPct: number | null): CommissionRate {
  if (channel === UNKNOWN) return { pct: null, reason: "Canal non renseigné dans l'export" };
  const c = commissions.find((x) => compact(x.code) === compact(channel) || compact(x.label) === compact(channel));
  if (!c) return isDirectChannel(channel) ? { pct: 0, reason: null } : { pct: null, reason: "Commission du canal non saisie" };
  if (c.basis === "ht") return { pct: c.pct, reason: null };
  return vatPct === null ? { pct: null, reason: "Commission assise sur le TTC : TVA non réglée" } : { pct: c.pct * (1 + vatPct / 100), reason: null };
}

export type MixRow = {
  key: string; rooms: number; sharePct: number | null; revenue: number | null; adr: number | null;
  /** Coût de commission sur le CA hors taxes ; null si le taux d'un canal manque. */
  commission: number | null; netAdr: number | null; netReason: string | null;
  lastYearRooms: number | null; lastYearSharePct: number | null; sharePoints: number | null;
};
/** Répartition des nuitées de la période. `lastYear` : nuitées N-1 par clé, ou null si non fiable. */
export function mixBy(dimension: Dimension, states: ReservationEventRow[], from: string, to: string, currency: string, rate: (channel: string) => CommissionRate, lastYear: Map<string, number> | null): MixRow[] {
  type Acc = { rooms: number; revenue: number | null; commission: number | null; reason: string | null };
  const acc = new Map<string, Acc>();
  for (const s of [...states].sort(byKey)) {
    if (!HELD.has(s.status)) continue;
    const a = s.arrival_date < from ? from : s.arrival_date, last = shiftDate(s.departure_date, -1), b = last > to ? to : last;
    if (a > b) continue;
    const nights = nightsBetween(a, b) + 1, k = label(s[dimension]), x = acc.get(k) ?? { rooms: 0, revenue: 0, commission: 0, reason: null };
    const perNight = nightlyRevenue(s, currency), revenue = perNight === null ? null : perNight * nights, r = rate(label(s.channel));
    x.rooms += nights * roomsOf(s);
    x.revenue = x.revenue === null || revenue === null ? null : x.revenue + revenue;
    x.commission = x.commission === null || revenue === null || r.pct === null ? null : x.commission + revenue * r.pct / 100;
    if (r.reason && !x.reason) x.reason = dimension === "channel" ? r.reason : `${r.reason} (${label(s.channel)})`;
    acc.set(k, x);
  }
  if (lastYear) for (const k of lastYear.keys()) if (!acc.has(k)) acc.set(k, { rooms: 0, revenue: 0, commission: 0, reason: null });
  const total = [...acc.values()].reduce((s, x) => s + x.rooms, 0), lyTotal = lastYear ? [...lastYear.values()].reduce((s, v) => s + v, 0) : 0;
  const pct = (a: number, b: number) => { const r = safeDivide(a, b); return r === null ? null : r * 100; };
  return [...acc.entries()].map(([key, x]) => {
    const ly = lastYear ? lastYear.get(key) ?? 0 : null, share = pct(x.rooms, total), lyShare = ly === null ? null : pct(ly, lyTotal);
    return {
      key, rooms: x.rooms, sharePct: share, revenue: x.revenue === null ? null : Math.round(x.revenue * 100) / 100, adr: x.revenue === null ? null : calculateAdr(x.revenue, x.rooms),
      commission: x.commission === null ? null : Math.round(x.commission * 100) / 100,
      netAdr: x.revenue === null || x.commission === null ? null : calculateAdr(x.revenue - x.commission, x.rooms),
      netReason: x.commission === null ? x.reason ?? "Chiffre d'affaires hors taxes non exploitable" : null,
      lastYearRooms: ly, lastYearSharePct: lyShare, sharePoints: share === null || lyShare === null ? null : share - lyShare,
    };
  }).sort((a, b) => b.rooms - a.rooms || (a.key < b.key ? -1 : 1));
}
export function roomsBy(dimension: Dimension, states: ReservationEventRow[], from: string, to: string, keep: (s: ReservationEventRow, night: string) => boolean): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of states) {
    if (s.departure_date <= from || s.arrival_date > to) continue;
    for (let d = s.arrival_date < from ? from : s.arrival_date; d < s.departure_date && d <= to; d = shiftDate(d, 1)) if (keep(s, d)) out.set(label(s[dimension]), (out.get(label(s[dimension])) ?? 0) + roomsOf(s));
  }
  return out;
}

/** Part des nuitées vendues en direct. Au-delà de 5 % de nuitées sans canal, elle serait trompeuse : null. */
export function directShare(channels: MixRow[]): { pct: number | null; reason: string | null; note: string | null } {
  const total = channels.reduce((s, r) => s + r.rooms, 0), unknown = channels.find((r) => r.key === UNKNOWN)?.rooms ?? 0;
  if (!total) return { pct: null, reason: "Aucune nuitée sur la période", note: null };
  if (unknown / total > 0.05) return { pct: null, reason: `${Math.round(100 * unknown / total)} % des nuitées n'ont pas de canal dans l'export.`, note: null };
  const direct = channels.filter((r) => r.key !== UNKNOWN && isDirectChannel(r.key)), rooms = direct.reduce((s, r) => s + r.rooms, 0);
  return { pct: (safeDivide(rooms, total - unknown) ?? 0) * 100, reason: null, note: direct.length ? `Canaux comptés : ${direct.map((r) => r.key).join(", ")}${unknown ? ` ; ${unknown} nuitée(s) sans canal exclues` : ""}` : "Aucun canal direct reconnu dans l'export" };
}

/** Nuitées no-show / (séjournées + no-show). Un export sans aucun statut no-show ne prouve pas un taux nul. */
export function noShowRate(states: ReservationEventRow[], from: string, to: string): { pct: number | null; reason: string | null; noShow: number; stayed: number } {
  const seen = states.some((s) => s.status === "no_show");
  const count = (status: string[]) => [...dailyBook(states, from, to, "", (s) => status.includes(s.status)).values()].reduce((s, d) => s + d.rooms, 0);
  const noShow = count(["no_show"]), stayed = count(["checked_out"]);
  if (!seen) return { pct: null, reason: "L'export PMS ne contient aucun statut no-show : le taux ne peut pas être distingué de zéro.", noShow, stayed };
  const r = safeDivide(noShow, noShow + stayed);
  return { pct: r === null ? null : r * 100, reason: r === null ? "Aucun séjour terminé sur la période" : null, noShow, stayed };
}

export type DistributionNight = { past: boolean; revenue: number | null; cost: number | null };
export type DistributionCost = { cost: number | null; nature: "observed" | "computed" | "hypothesis"; reason: string | null; note: string };
/**
 * Coût de distribution : importé pour les nuits passées ; pour les autres, commissions par canal si
 * toutes sont connues, sinon taux général de l'hôtel (hypothèse). Sans l'un ni l'autre : null.
 */
export function distributionCost(nights: DistributionNight[], openCommission: number | null, openReason: string | null, hotelPct: number | null): DistributionCost {
  const observed = nights.filter((n) => n.past && n.cost !== null), open = nights.filter((n) => !(n.past && n.cost !== null));
  const base = sumKnown(observed, (n) => n.cost) ?? 0;
  if (!nights.length) return { cost: null, nature: "observed", reason: "Aucune nuit sur la période", note: "" };
  if (!open.length) return { cost: base, nature: "observed", reason: null, note: "Coût importé avec le réalisé" };
  if (openCommission !== null) return { cost: base + openCommission, nature: "computed", reason: null, note: "Commissions saisies, appliquées canal par canal au chiffre d'affaires réservé" };
  const revenue = sumKnown(open, (n) => n.revenue);
  if (hotelPct === null) return { cost: null, nature: "hypothesis", reason: `${openReason ?? "Commissions inconnues"} et aucun taux général dans les paramètres de l'hôtel.`, note: "" };
  if (revenue === null) return { cost: null, nature: "hypothesis", reason: "Chiffre d'affaires inconnu sur une partie des nuits.", note: "" };
  return { cost: base + revenue * hotelPct / 100, nature: "hypothesis", reason: null, note: `Taux général de ${String(hotelPct).replace(".", ",")} % saisi dans les paramètres (${(openReason ?? "commissions par canal inconnues").toLowerCase()})` };
}
