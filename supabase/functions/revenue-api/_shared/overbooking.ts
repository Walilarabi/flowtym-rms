/**
 * Surréservation contrôlée et protection des dernières chambres. Pur et déterministe.
 * Règle de sûreté : sans taux mesuré sur un effectif suffisant ET coût de délogement saisi, la
 * réponse est 0 avec son motif. Documentation : docs/BUSINESS_RULES.md §3 et §4.
 */
import { wilson } from "./restrictionAdvisor.ts";
import { shiftDate } from "./demandForecast.ts";

const DAY = 86_400_000;
export type BookingRow = {
  status: string; booked_at?: string | null; cancelled_at?: string | null; arrival_date: string; departure_date: string;
  rooms_count?: number | string | null; room_revenue?: number | string | null;
};
export type NoShowEstimate = {
  judged: number; lost: number; noShows: number; lateCancellations: number;
  rate: number | null; low: number | null; high: number | null; from: string | null; to: string | null; undated: number;
};
const rooms = (r: BookingRow) => { const n = Number(r.rooms_count ?? 1); return Number.isFinite(n) && n > 0 ? n : 1; };

/**
 * Part des chambres encore réservées la veille de l'arrivée qui ne sont finalement pas occupées :
 * absences (no-show) et annulations tombées après la veille, trop tard pour revendre.
 */
export function estimateNoShow(rows: BookingRow[], options: { asOfDate: string; historyDays?: number; cutoffDays?: number }): NoShowEstimate {
  const first = shiftDate(options.asOfDate, -(options.historyDays ?? 365)), cutoffDays = options.cutoffDays ?? 1;
  let judged = 0, noShows = 0, late = 0, undated = 0, from: string | null = null, to: string | null = null;
  for (const r of rows) {
    if (r.arrival_date >= options.asOfDate || r.arrival_date < first) continue;
    const cutoff = Date.parse(`${r.arrival_date}T00:00:00Z`) - cutoffDays * DAY;
    if (!r.booked_at || Date.parse(r.booked_at) > cutoff) continue;
    if (!["confirmed", "checked_out", "no_show", "cancelled"].includes(r.status)) continue;
    if (r.status === "cancelled") {
      if (!r.cancelled_at) { undated++; continue; }
      if (Date.parse(r.cancelled_at) <= cutoff) continue;
      late += rooms(r);
    }
    if (r.status === "no_show") noShows += rooms(r);
    judged += rooms(r);
    if (from === null || r.arrival_date < from) from = r.arrival_date;
    if (to === null || r.arrival_date > to) to = r.arrival_date;
  }
  const lost = noShows + late, ci = wilson(lost, judged);
  return { judged, lost, noShows, lateCancellations: late, rate: judged ? lost / judged : null, low: ci?.low ?? null, high: ci?.high ?? null, from, to, undated };
}

export type OverbookingResult = { rooms: number; reason: string; criticalRatio: number | null; expectedWalked: number | null; walkProbability: number | null; expectedGain: number | null; cappedByLimit: boolean };

/** P(X = k) pour X ~ Binomiale(n, p), par récurrence en logarithmes (stable jusqu'à plusieurs milliers). */
function binomial(n: number, p: number): number[] {
  if (p <= 0) return Array.from({ length: n + 1 }, (_, k) => k === 0 ? 1 : 0);
  if (p >= 1) return Array.from({ length: n + 1 }, (_, k) => k === n ? 1 : 0);
  let log = n * Math.log(1 - p);
  const out = [Math.exp(log)];
  for (let k = 1; k <= n; k++) { log += Math.log((n - k + 1) / k) + Math.log(p / (1 - p)); out.push(Math.exp(log)); }
  return out;
}

/**
 * Vendeur de journaux : chaque chambre vendue en plus évite une chambre vide (marge `margin`) si
 * assez de clients manquent, et coûte `walkCost` sinon. Le taux retenu est la borne BASSE mesurée.
 */
export function optimalOverbooking(input: { capacity: number; lossRate: number; margin: number; walkCost: number; maxRooms: number }): Omit<OverbookingResult, "reason"> {
  const { capacity, lossRate, margin, walkCost } = input;
  const value = (x: number) => {
    const missing = binomial(capacity + x, lossRate);
    let occupied = 0, walked = 0, pWalk = 0;
    missing.forEach((p, k) => { const show = capacity + x - k; occupied += p * Math.min(show, capacity); if (show > capacity) { walked += p * (show - capacity); pWalk += p; } });
    return { profit: margin * occupied - walkCost * walked, walked, pWalk };
  };
  const base = value(0).profit;
  let best = 0, bestValue = value(0);
  for (let x = 1; x <= Math.max(0, Math.floor(input.maxRooms)) + 1; x++) {
    const v = value(x);
    if (v.profit <= bestValue.profit + 1e-9) break; // profit concave en x
    best = x; bestValue = v;
  }
  const capped = best > Math.floor(input.maxRooms);
  if (capped) { best = Math.floor(input.maxRooms); bestValue = value(best); }
  return { rooms: best, criticalRatio: margin / (margin + walkCost), expectedWalked: bestValue.walked, walkProbability: bestValue.pWalk, expectedGain: bestValue.profit - base, cappedByLimit: capped };
}

export function decideOverbooking(input: {
  capacity: number | null; unconstrained: number | null; estimate: NoShowEstimate; minSample: number;
  netRoomMargin: number | null; walkCost: number | null; maxPct: number;
}): OverbookingResult {
  const none = (reason: string): OverbookingResult => ({ rooms: 0, reason, criticalRatio: null, expectedWalked: null, walkProbability: null, expectedGain: null, cappedByLimit: false });
  if (input.walkCost === null) return none("Coût de délogement non saisi.");
  if (input.estimate.judged < input.minSample) return none(`Effectif insuffisant : ${input.estimate.judged} chambre(s) jugée(s) pour ${input.minSample} exigées.`);
  if (input.netRoomMargin === null || input.netRoomMargin <= 0) return none("Marge nette par chambre inconnue (prix moyen, commission ou coût variable manquant).");
  if (!input.capacity || input.capacity <= 0) return none("Capacité inconnue.");
  if (input.unconstrained === null) return none("Prévision de demande indisponible.");
  if (input.unconstrained < input.capacity) return none("Demande prévue inférieure à la capacité : surréserver n'apporte rien.");
  const r = optimalOverbooking({ capacity: input.capacity, lossRate: input.estimate.low as number, margin: input.netRoomMargin, walkCost: input.walkCost, maxRooms: input.capacity * input.maxPct / 100 });
  return { ...r, reason: r.rooms ? (r.cappedByLimit ? `Limité par le plafond de ${input.maxPct} % de la capacité.` : "Au-delà, le risque de délogement coûte plus que la chambre vide évitée.")
    : Math.floor(input.capacity * input.maxPct / 100) < 1 ? `Le plafond de ${input.maxPct} % représente moins d'une chambre.` : "Le risque de délogement coûte plus que la chambre vide évitée." };
}

// ------------------------------------------------------------------ protection des dernières chambres

/** Quantile de la loi normale centrée réduite (Acklam, erreur relative < 1,2e-9). */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) return p <= 0 ? -Infinity : Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const tail = (q: number) => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

export type Protection = {
  weekday: number; rooms: number; reason: string; sampleNights: number;
  lateMean: number | null; lateSd: number | null; lateNet: number | null; earlyNet: number | null;
};
export const PROTECTION_LEAD_DAYS = 7, PROTECTION_MIN_NIGHTS = 12;
/**
 * Règle de Littlewood à deux classes : ventes des 7 derniers jours contre ventes plus anciennes.
 * On garde y chambres tant que P(demande tardive > y) × valeur tardive ≥ valeur d'aujourd'hui.
 */
export function protectionByWeekday(rows: BookingRow[], options: { asOfDate: string; commissionPct: number | null; capacity: number | null; weeks?: number }): Protection[] {
  const weeks = options.weeks ?? 26, first = shiftDate(options.asOfDate, -7 * weeks);
  type Night = { late: number };
  const nights = new Map<string, Night>();
  for (let d = first; d < options.asOfDate; d = shiftDate(d, 1)) nights.set(d, { late: 0 });
  const value = Array.from({ length: 7 }, () => ({ late: { rooms: 0, revenue: 0 }, early: { rooms: 0, revenue: 0 } }));
  let observedFrom: string | null = null;
  for (const r of rows) {
    if (!["confirmed", "checked_out"].includes(r.status) || !r.booked_at) continue;
    const stay = Math.round((Date.parse(r.departure_date) - Date.parse(r.arrival_date)) / DAY), n = rooms(r);
    if (stay < 1 || r.arrival_date >= options.asOfDate) continue;
    if (observedFrom === null || r.arrival_date < observedFrom) observedFrom = r.arrival_date;
    const late = Date.parse(`${r.arrival_date}T00:00:00Z`) - Date.parse(r.booked_at) < PROTECTION_LEAD_DAYS * DAY;
    const nightly = r.room_revenue === null || r.room_revenue === undefined ? null : Number(r.room_revenue) / stay / n;
    for (let i = 0; i < stay; i++) {
      const d = shiftDate(r.arrival_date, i), night = nights.get(d);
      if (!night) continue;
      if (late) night.late += n;
      if (nightly !== null) { const v = value[new Date(`${d}T00:00:00Z`).getUTCDay()][late ? "late" : "early"]; v.rooms += n; v.revenue += n * nightly; }
    }
  }
  const net = options.commissionPct === null ? null : 1 - options.commissionPct / 100;
  return value.map((v, weekday) => {
    const list = [...nights].filter(([d]) => observedFrom !== null && d >= observedFrom && new Date(`${d}T00:00:00Z`).getUTCDay() === weekday).map(([, x]) => x.late);
    const lateNet = net === null || !v.late.rooms ? null : net * v.late.revenue / v.late.rooms, earlyNet = net === null || !v.early.rooms ? null : net * v.early.revenue / v.early.rooms;
    const mean = list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
    const sd = mean === null || list.length < 2 ? null : Math.sqrt(list.reduce((a, b) => a + (b - mean) ** 2, 0) / (list.length - 1));
    const out = (n: number, reason: string): Protection => ({ weekday, rooms: n, reason, sampleNights: list.length, lateMean: mean, lateSd: sd, lateNet, earlyNet });
    if (list.length < PROTECTION_MIN_NIGHTS || mean === null || sd === null) return out(0, `Moins de ${PROTECTION_MIN_NIGHTS} nuits observées pour ce jour.`);
    if (net === null) return out(0, "Commission inconnue : valeurs nettes non comparables.");
    if (lateNet === null || earlyNet === null) return out(0, "Montants de réservation manquants.");
    if (lateNet <= earlyNet) return out(0, "Les ventes des 7 derniers jours ne valent pas plus que les ventes anticipées : rien à protéger.");
    const y = Math.max(0, Math.min(options.capacity ?? Infinity, Math.floor(mean + sd * normalQuantile(1 - earlyNet / lateNet))));
    return out(y, y ? "Dernières chambres à garder pour la demande tardive, mieux payée." : "Écart de valeur trop faible pour garder des chambres.");
  });
}
