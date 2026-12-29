/**
 * Modèles de prévision de la demande : purs, déterministes, sans horloge ni hasard.
 *
 * Tout se calcule en PART DE CAPACITÉ (chambres vendues / chambres vendables), sur un axe de
 * jours entiers (jours UTC depuis 1970) : aucun fuseau, aucun changement d'heure, et le
 * 29 février n'est qu'un jour comme un autre.
 *
 * Règle anti-fuite : `predict(modèle, cible, origine)` ne lit que des nuits < origine et des
 * photos de carnet prises au plus tard à l'origine. Voir docs/FORECASTING.md.
 */
import type { HistoryNight, PickupObservation } from "./demandForecast.ts";

export type ModelKey = "seasonal_naive_364" | "weekday_ma" | "pickup_additive" | "pickup_multiplicative" | "smoothing_weekly_annual" | "ensemble";
export type ModelDefinition = { key: ModelKey; label: string; kind: "reference" | "complex"; description: string };
export const FORECAST_MODELS: ModelDefinition[] = [
  { key: "seasonal_naive_364", label: "N-1 même jour", kind: "reference", description: "Occupation de la nuit située 364 jours avant (même jour de semaine)." },
  { key: "weekday_ma", label: "Moyenne du même jour", kind: "reference", description: "Moyenne des 8 dernières nuits du même jour de semaine." },
  { key: "pickup_additive", label: "Carnet + remontée", kind: "reference", description: "Carnet actuel plus la remontée moyenne des nuits comparables au même délai." },
  { key: "pickup_multiplicative", label: "Carnet × ratio", kind: "complex", description: "Carnet actuel divisé par la part habituellement déjà réservée au même délai." },
  { key: "smoothing_weekly_annual", label: "Lissage saisonnier", kind: "complex", description: "Lissage exponentiel : niveau, saison hebdomadaire et saison annuelle (Holt-Winters multiplicatif)." },
  { key: "ensemble", label: "Combinaison pondérée", kind: "complex", description: "Moyenne des modèles ci-dessus, pondérée par leur précision passée sur le même délai." },
];
export const MODEL_KEYS = FORECAST_MODELS.map((m) => m.key);
export const MEMBER_KEYS = MODEL_KEYS.filter((k): k is Exclude<ModelKey, "ensemble"> => k !== "ensemble");
export const REFERENCE_KEYS = FORECAST_MODELS.filter((m) => m.kind === "reference").map((m) => m.key);
export const modelLabel = (key: string | null) => FORECAST_MODELS.find((m) => m.key === key)?.label ?? "Aucun";

/** Constantes choisies a priori (pas ajustées sur les hôtels synthétiques). */
export const MODEL_PARAMETERS = {
  maxHistoryDays: 1100, minHistoryNights: 60, annualHistoryNights: 370, coldStartMaxLeadDays: 90,
  weekdaySamples: 8, weekdayLookbackWeeks: 16, pickupSamples: 10,
  levelAlpha: 0.15, annualLevelAlpha: 0.04, weekdayGamma: 0.05, growthHalfLifeDays: 180,
  censoringMaxFactor: 1.5, fullNightShare: 1,
} as const;
const P = MODEL_PARAMETERS;
const DAY = 86_400_000;
export const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
export const dayIso = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
export const weekdayOf = (n: number) => (((n + 4) % 7) + 7) % 7;

export type DemandSeries = {
  first: number; origin: number; length: number;
  /** Nuits connues avant l'origine. */
  known: number; lastKnown: number | null; censoredNights: number;
  sold: Float64Array; capacity: Float64Array;
  /** Part vendue observée, et part non contrainte estimée (égale à l'observée hors nuits complètes). */
  share: Float64Array; demand: Float64Array;
  revenuePrefix: Float64Array; roomsPrefix: Float64Array;
  adrRevenue: Float64Array;
  demandPrefix: Float64Array; countPrefix: Float64Array;
  leads: number[]; otb: Map<number, Float64Array>;
  state: { plainLevel: Float64Array; plainWeek: Float64Array; annualLevel: Float64Array; annualWeek: Float64Array };
};

const pdf = (z: number) => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
/** Queue supérieure de la loi normale (Abramowitz et Stegun 26.2.17). */
function upperTail(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const p = pdf(z) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? p : 1 - p;
}
/** Espérance d'une demande normale sachant qu'elle dépasse le plafond observé. */
export function expectedDemandAbove(mean: number, sd: number, cap: number): number {
  if (!(sd > 0)) return Math.max(cap, mean);
  const z = (cap - mean) / sd, tail = upperTail(z);
  const e = tail > 1e-6 ? mean + sd * pdf(z) / tail : cap + sd * 0.2;
  return Math.min(cap * P.censoringMaxFactor, Math.max(cap, e));
}

/** Construit les séries à partir de ce qui était connu à `originDate`. Tout le reste est écarté ici. */
export function buildSeries(originDate: string, history: HistoryNight[], pickup: PickupObservation[]): DemandSeries {
  const origin = dayNumber(originDate), oldest = origin - P.maxHistoryDays;
  const usable = history.map((h) => ({ h, d: dayNumber(h.date) }))
    .filter(({ h, d }) => d < origin && d >= oldest && h.capacity > 0 && Number.isFinite(h.sold) && h.sold >= 0);
  const first = usable.reduce((m, x) => Math.min(m, x.d), origin), length = origin - first;
  const nan = () => new Float64Array(length).fill(NaN);
  const sold = nan(), capacity = nan(), share = nan(), demand = nan(), adrRevenue = nan();
  for (const { h, d } of usable) {
    const i = d - first;
    sold[i] = h.sold; capacity[i] = h.capacity; share[i] = Math.min(1, h.sold / h.capacity);
    adrRevenue[i] = h.revenue !== null && Number.isFinite(h.revenue) ? h.revenue : NaN;
  }
  // Nuit complète = demande censurée. Estimation causale : seules les nuits antérieures servent.
  let known = 0, censored = 0, lastKnown: number | null = null;
  for (let i = 0; i < length; i++) {
    if (Number.isNaN(share[i])) continue;
    known++; lastKnown = first + i; demand[i] = share[i];
    if (share[i] < P.fullNightShare) continue;
    censored++;
    const near: number[] = [];
    for (const lag of [7, 14, 21, 28, 35, 42, 49, 56, 357, 364, 371]) { const v = demand[i - lag]; if (v !== undefined && !Number.isNaN(v)) near.push(v); }
    if (near.length < 4) continue;
    const mean = near.reduce((a, b) => a + b, 0) / near.length;
    demand[i] = expectedDemandAbove(mean, Math.sqrt(near.reduce((a, b) => a + (b - mean) ** 2, 0) / (near.length - 1)), 1);
  }
  const demandPrefix = new Float64Array(length + 1), countPrefix = new Float64Array(length + 1), revenuePrefix = new Float64Array(length + 1), roomsPrefix = new Float64Array(length + 1);
  for (let i = 0; i < length; i++) {
    const ok = !Number.isNaN(demand[i]), priced = !Number.isNaN(adrRevenue[i]) && sold[i] > 0;
    demandPrefix[i + 1] = demandPrefix[i] + (ok ? demand[i] : 0); countPrefix[i + 1] = countPrefix[i] + (ok ? 1 : 0);
    revenuePrefix[i + 1] = revenuePrefix[i] + (priced ? adrRevenue[i] : 0); roomsPrefix[i + 1] = roomsPrefix[i] + (priced ? sold[i] : 0);
  }
  const otb = new Map<number, Float64Array>();
  for (const p of pickup) {
    const d = dayNumber(p.arrivalDate), i = d - first;
    // Photo d'une nuit non réalisée ou prise après l'origine : inconnue, donc ignorée.
    if (!(i >= 0 && i < length) || !Number.isInteger(p.leadDays) || p.leadDays < 0 || p.leadDays > 365 || !Number.isFinite(p.rooms) || p.rooms < 0 || Number.isNaN(capacity[i])) continue;
    let a = otb.get(p.leadDays);
    if (!a) otb.set(p.leadDays, a = nan());
    a[i] = p.rooms / capacity[i];
  }
  const series: DemandSeries = {
    first, origin, length, known, lastKnown, censoredNights: censored, sold, capacity, share, demand, adrRevenue, revenuePrefix, roomsPrefix, demandPrefix, countPrefix,
    leads: [...otb.keys()].sort((a, b) => a - b), otb,
    state: { plainLevel: new Float64Array(length + 1).fill(NaN), plainWeek: new Float64Array((length + 1) * 7).fill(NaN), annualLevel: new Float64Array(length + 1).fill(NaN), annualWeek: new Float64Array((length + 1) * 7).fill(NaN) },
  };
  runSmoothing(series);
  return series;
}

/** Moyenne sur 21 jours (3 semaines entières) centrée sur `c`, reculée si elle dépasse l'origine. */
function centredMean(s: DemandSeries, c: number, origin: number): number {
  let hi = c + 11, lo = c - 10;
  if (hi > origin) { lo -= hi - origin; hi = origin; }
  const a = lo - s.first, b = hi - s.first;
  if (a < 0 || b > s.length) return NaN;
  const n = s.countPrefix[b] - s.countPrefix[a];
  return n >= 14 ? (s.demandPrefix[b] - s.demandPrefix[a]) / n : NaN;
}
/** Profil annuel de la nuit `t` vu de `origin` : N-1 (60 %) et N-2 (40 %) lissés. */
function annualProfile(s: DemandSeries, t: number, origin: number): number {
  const a = centredMean(s, t - 364, origin), b = centredMean(s, t - 728, origin);
  if (Number.isNaN(a)) return NaN;
  return Math.max(0.02, Number.isNaN(b) ? a : 0.6 * a + 0.4 * b);
}

/** État du lissage AVANT chaque jour : une seule passe chronologique, relue ensuite par origine. */
function runSmoothing(s: DemandSeries) {
  const { plainLevel, plainWeek, annualLevel, annualWeek } = s.state;
  let level = NaN, growth = NaN, week = new Array(7).fill(1), weekA: number[] | null = null;
  const seed: number[][] = [[], [], [], [], [], [], []];
  let seeded = 0;
  for (let i = 0; i <= s.length; i++) {
    plainLevel[i] = level; annualLevel[i] = growth;
    for (let k = 0; k < 7; k++) { plainWeek[i * 7 + k] = week[k]; annualWeek[i * 7 + k] = weekA ? weekA[k] : NaN; }
    if (i === s.length) break;
    const x = s.demand[i], d = s.first + i, w = weekdayOf(d);
    if (Number.isNaN(x)) continue;
    if (Number.isNaN(level)) {
      seed[w].push(x); seeded++;
      if (seeded >= 28 && seed.every((v) => v.length >= 2)) {
        const means = seed.map((v) => v.reduce((a, b) => a + b, 0) / v.length);
        level = Math.max(0.01, means.reduce((a, b) => a + b, 0) / 7);
        week = means.map((m) => Math.max(0.05, m / level));
      }
      continue;
    }
    level = Math.max(0.01, level + P.levelAlpha * (x / week[w] - level));
    week[w] = Math.max(0.05, week[w] + P.weekdayGamma * (x / level - week[w]));
    const a = annualProfile(s, d, d);
    if (Number.isNaN(a)) continue;
    if (!weekA) { weekA = [...week]; growth = 1; }
    growth = Math.min(2, Math.max(0.5, growth + P.annualLevelAlpha * (x / (a * weekA[w]) - growth)));
    weekA[w] = Math.max(0.05, weekA[w] + P.weekdayGamma * (x / (a * growth) - weekA[w]));
  }
}

const at = (a: Float64Array, i: number) => i >= 0 && i < a.length ? a[i] : NaN;

/** Carnet d'une nuit RÉALISÉE au délai `lead` (interpolé entre deux photos ; jamais au-delà de la plus ancienne). */
function bookedShareAt(s: DemandSeries, i: number, lead: number): number {
  const l = Math.max(lead, 1);
  const exact = s.otb.get(l);
  if (exact) return at(exact, i);
  let below = -1, above = -1;
  for (const x of s.leads) { if (x < 1) continue; if (x < l) below = x; else { above = x; break; } }
  if (above < 0) return NaN;
  const hi = at(s.otb.get(above)!, i);
  if (below < 0) return hi;
  return hi + (at(s.otb.get(below)!, i) - hi) * (above - l) / (above - below);
}

/** Remontée des nuits comparables terminées avant l'origine : 10 dernières du même jour et même saison N-1. */
function pickupComparables(s: DemandSeries, t: number, origin: number, lead: number): { gain: number; booked: number; final: number } | null {
  let n = 0, booked = 0, final = 0;
  const add = (d: number) => {
    const i = d - s.first;
    if (i < 0 || d >= origin) return false;
    const b = bookedShareAt(s, i, lead), f = s.demand[i];
    if (Number.isNaN(b) || Number.isNaN(f)) return false;
    n++; booked += b; final += f; return true;
  };
  const back = Math.ceil((t - origin + 1) / 7);
  let taken = 0;
  const recent = t - 7 * back, seen = new Set<number>();
  for (let k = 0; k < P.weekdayLookbackWeeks && taken < P.pickupSamples; k++) { const d = recent - 7 * k; if (add(d)) { taken++; seen.add(d); } }
  for (let k = -3; k <= 3; k++) { const d = t - 364 + 7 * k; if (!seen.has(d)) add(d); }
  return n >= 5 ? { gain: (final - booked) / n, booked: booked / n, final: final / n } : null;
}

/** Part de capacité attendue, NON bornée par la capacité. NaN = modèle indisponible pour cette nuit. */
export function predict(s: DemandSeries, key: Exclude<ModelKey, "ensemble">, t: number, origin: number, bookedShare: number): number {
  const lead = t - origin, o = origin - s.first;
  if (key === "seasonal_naive_364") return at(s.demand, t - (lead < 364 ? 364 : 371) - s.first);
  if (key === "weekday_ma") {
    let n = 0, sum = 0;
    const last = t - 7 * Math.ceil((lead + 1) / 7);
    for (let k = 0; k < P.weekdayLookbackWeeks && n < P.weekdaySamples; k++) { const v = at(s.demand, last - 7 * k - s.first); if (!Number.isNaN(v)) { n++; sum += v; } }
    return n >= 4 ? sum / n : NaN;
  }
  if (key === "smoothing_weekly_annual") {
    const w = weekdayOf(t), a = annualProfile(s, t, origin), growth = at(s.state.annualLevel, o);
    if (!Number.isNaN(a) && !Number.isNaN(growth)) {
      const damped = 1 + (growth - 1) * Math.pow(0.5, lead / P.growthHalfLifeDays);
      return a * damped * s.state.annualWeek[o * 7 + w];
    }
    if (lead > P.coldStartMaxLeadDays) return NaN;
    return at(s.state.plainLevel, o) * s.state.plainWeek[o * 7 + w];
  }
  if (Number.isNaN(bookedShare)) return NaN;
  const c = pickupComparables(s, t, origin, lead);
  if (!c) return NaN;
  if (key === "pickup_additive") return Math.max(0, bookedShare + c.gain);
  // Carnet trop maigre : le ratio devient instable, le modèle s'abstient.
  if (c.booked < 0.05 || c.final <= 0) return NaN;
  return bookedShare * Math.min(5, c.final / c.booked);
}

/** ADR saisonnier de référence : mêmes jours N-1 (±3 semaines) × évolution récente du prix ; sinon 10 derniers mêmes jours. */
export function referenceAdr(s: DemandSeries, t: number, origin: number): number | null {
  const pool = (days: number[]) => {
    let rev = 0, rooms = 0, n = 0;
    for (const d of days) {
      const i = d - s.first;
      if (d >= origin || i < 0 || Number.isNaN(s.adrRevenue[i]) || !(s.sold[i] > 0)) continue;
      rev += s.adrRevenue[i]; rooms += s.sold[i]; n++;
    }
    return n >= 3 ? rev / rooms : null;
  };
  const seasonal = pool([-3, -2, -1, 0, 1, 2, 3].map((k) => t - 364 + 7 * k));
  if (seasonal === null) {
    const last = t - 7 * Math.ceil((t - origin + 1) / 7);
    return pool(Array.from({ length: 10 }, (_, k) => last - 7 * k));
  }
  const span = (hi: number) => {
    const b = hi - s.first, a = b - 56;
    if (a < 0 || b > s.length) return null;
    const rooms = s.roomsPrefix[b] - s.roomsPrefix[a];
    return rooms > 0 ? (s.revenuePrefix[b] - s.revenuePrefix[a]) / rooms : null;
  };
  const now = span(origin), before = span(origin - 364);
  return seasonal * (now !== null && before ? Math.min(1.25, Math.max(0.8, now / before)) : 1);
}

export function quantile(sorted: ArrayLike<number>, p: number): number {
  const x = (sorted.length - 1) * p, i = Math.floor(x), a = sorted[i], b = sorted[Math.min(sorted.length - 1, i + 1)];
  return a + (b - a) * (x - i);
}
