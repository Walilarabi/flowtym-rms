/**
 * Backtest à origine glissante, apprentissage des poids et choix du modèle par délai.
 *
 * Chaque paire (origine, nuit cible) est rejouée dans l'ordre chronologique. À l'origine o, les
 * poids, le modèle retenu et l'intervalle ne dépendent que des erreurs des nuits DÉJÀ réalisées
 * avant o. La ligne « procédure » mesure donc ce que l'hôtel aurait réellement reçu.
 */
import { dayIso, MEMBER_KEYS, MODEL_KEYS, MODEL_PARAMETERS, predict, quantile, referenceAdr, REFERENCE_KEYS, type DemandSeries, type ModelKey } from "./forecastModels.ts";

export type BucketKey = "0-7" | "8-30" | "31-90" | "91-180" | "181-365";
export const HORIZON_BUCKETS: Array<{ key: BucketKey; from: number; to: number; leads: number[] }> = [
  { key: "0-7", from: 0, to: 7, leads: [1, 3, 7] },
  { key: "8-30", from: 8, to: 30, leads: [14, 21, 30] },
  { key: "31-90", from: 31, to: 90, leads: [45, 60, 90] },
  { key: "91-180", from: 91, to: 180, leads: [105, 135, 165] },
  { key: "181-365", from: 181, to: 365, leads: [200, 245, 290, 335, 365] },
];
export const bucketOf = (lead: number) => HORIZON_BUCKETS.find((b) => lead >= b.from && lead <= b.to) ?? null;
/** Sous cet effectif de nuits distinctes, aucune conclusion n'est tirée. */
export const MIN_EVALUATED_NIGHTS = 30;
/** Un modèle complexe doit réduire l'erreur d'au moins 1 % face à la meilleure référence. */
export const MIN_GAIN = 0.01;
const MAX_LEADS_PER_BUCKET = 4, EVALUATION_DAYS = 760, INTERVAL_REFRESH_DAYS = 28;
/** Couverture visée de l'intervalle P10-P90. */
export const TARGET_COVERAGE = 0.8;
const MAX_LEVEL = 0.96;

export type ErrorMetrics = {
  pairs: number; nights: number;
  mae: number | null; rmse: number | null; /** % */ wape: number | null; /** % signé : positif = prévision trop haute. */ biasPct: number | null;
};
export type BucketDiagnostics = {
  bucket: BucketKey; leadsTested: number[]; withOnTheBooks: boolean;
  evaluatedFrom: string | null; evaluatedTo: string | null;
  conclusive: boolean;
  chosen: ModelKey; chosenReason: string;
  bestReference: ModelKey | null;
  /** Ordre de repli quand le modèle retenu n'est pas calculable pour une nuit. */
  ranking: ModelKey[];
  weights: Partial<Record<ModelKey, number>>;
  metrics: Partial<Record<ModelKey, ErrorMetrics>>;
  /** Performance de la procédure complète, choix du modèle compris, rejouée sans regarder l'avenir. */
  procedure: ErrorMetrics & { coveragePct: number | null; coveragePairs: number; revenueWape: number | null; meanWidthRooms: number | null };
  /** Quantiles 10 % et 90 % des erreurs passées (part de capacité), par modèle. */
  residuals: Partial<Record<ModelKey, { q10: number; q90: number }>>;
};
export type BacktestDiagnostics = { evaluatedPairs: number; buckets: BucketDiagnostics[] };

type Pair = { t: number; o: number; lead: number; booked: number; actual: number; cap: number; u: number[]; err: number[]; hit: number };
const DEFAULT_ORDER: ModelKey[] = ["pickup_additive", "seasonal_naive_364", "weekday_ma", "smoothing_weekly_annual", "pickup_multiplicative"];
const ENSEMBLE = MODEL_KEYS.indexOf("ensemble");
const clip = (u: number) => Math.min(1, Math.max(0, u));

function pickLeads(s: DemandSeries, bucket: typeof HORIZON_BUCKETS[number], windowStart: number): { leads: number[]; withOtb: boolean } {
  const photographed = s.leads.filter((l) => {
    if (l < Math.max(1, bucket.from) || l > bucket.to) return false;
    const a = s.otb.get(l)!; let n = 0;
    for (let i = Math.max(0, windowStart - s.first); i < a.length; i++) if (!Number.isNaN(a[i])) n++;
    return n >= MIN_EVALUATED_NIGHTS;
  });
  if (!photographed.length) return { leads: bucket.leads, withOtb: false };
  if (photographed.length <= MAX_LEADS_PER_BUCKET) return { leads: photographed, withOtb: true };
  return { withOtb: true, leads: [...new Set(Array.from({ length: MAX_LEADS_PER_BUCKET }, (_, k) => photographed[Math.round(k * (photographed.length - 1) / (MAX_LEADS_PER_BUCKET - 1))]))] };
}

/** Poids ∝ 1/EQM² : un membre deux fois moins précis ne pèse presque plus. Égaux tant que l'effectif est faible. */
function weightsFrom(sq: Float64Array, n: number, members: number[], learned: boolean): number[] {
  if (!learned || n === 0) return members.map(() => 1 / members.length);
  const raw = members.map((m) => 1 / Math.max(1e-9, sq[m] / n) ** 2), total = raw.reduce((a, b) => a + b, 0);
  return raw.map((w) => w / total);
}

function choose(abs: Float64Array, candidates: number[], conclusive: boolean): { ranking: number[]; bestReference: number | null } {
  const isRef = (m: number) => REFERENCE_KEYS.includes(MODEL_KEYS[m]);
  if (!conclusive) return { ranking: DEFAULT_ORDER.map((k) => MODEL_KEYS.indexOf(k)).filter((m) => candidates.includes(m)), bestReference: null };
  const sorted = [...candidates].sort((a, b) => abs[a] - abs[b] || a - b);
  const reference = sorted.find(isRef) ?? null, best = sorted[0];
  const winner = reference === null || isRef(best) || abs[best] < abs[reference] * (1 - MIN_GAIN) ? best : reference;
  return { ranking: [winner, ...sorted.filter((m) => m !== winner)], bestReference: reference };
}

const summarize = (abs: number, sq: number, signed: number, actual: number, pairs: number, nights: number): ErrorMetrics => ({
  pairs, nights, mae: pairs ? abs / pairs : null, rmse: pairs ? Math.sqrt(sq / pairs) : null,
  wape: actual > 0 ? abs / actual * 100 : null, biasPct: actual > 0 ? signed / actual * 100 : null,
});

/** Trace d'une prévision rejouée, pour prouver l'absence de fuite. */
export type ReplayedForecast = { bucket: BucketKey; origin: number; target: number; model: ModelKey; share: number; low: number | null; high: number | null };

function evaluateBucket(s: DemandSeries, bucket: typeof HORIZON_BUCKETS[number], trace?: (r: ReplayedForecast) => void): BucketDiagnostics {
  const windowStart = s.origin - EVALUATION_DAYS;
  const { leads, withOtb } = pickLeads(s, bucket, windowStart);
  const need = bucket.from > MODEL_PARAMETERS.coldStartMaxLeadDays ? MODEL_PARAMETERS.annualHistoryNights : MODEL_PARAMETERS.minHistoryNights;
  let pairs: Pair[] = [];
  for (let t = Math.max(windowStart, s.first + 1); t < s.origin; t++) {
    const i = t - s.first;
    if (Number.isNaN(s.share[i])) continue;
    for (const lead of leads) {
      const o = t - lead;
      if (o < s.first || s.countPrefix[o - s.first] < need) continue;
      const booked = withOtb ? s.otb.get(lead)![i] : NaN;
      const u = MEMBER_KEYS.map((k) => predict(s, k, t, o, booked));
      pairs.push({ t, o, lead, booked, actual: s.share[i], cap: s.capacity[i], u, err: new Array(MODEL_KEYS.length).fill(NaN), hit: NaN });
    }
  }
  // Le ratio s'abstient quand le carnet est maigre. S'il s'abstient souvent, le garder réduirait la
  // comparaison aux nuits faciles : il est alors écarté du délai.
  const answers = (key: Exclude<ModelKey, "ensemble">) => { const m = MEMBER_KEYS.indexOf(key); return pairs.reduce((n, p) => n + (Number.isNaN(p.u[m]) ? 0 : 1), 0); };
  const ratioIsPartial = answers("pickup_multiplicative") < 0.8 * answers("pickup_additive");
  // Mêmes nuits pour tous : on garde les paires où chaque candidat répond ; un modèle trop rarement disponible est écarté.
  let members = MEMBER_KEYS.map((_, m) => m).filter((m) => !(ratioIsPartial && MEMBER_KEYS[m] === "pickup_multiplicative"));
  const nightsOf = (list: Pair[]) => new Set(list.map((p) => p.t)).size;
  let kept: Pair[] = [];
  while (members.length) {
    kept = pairs.filter((p) => members.every((m) => !Number.isNaN(p.u[m])));
    if (nightsOf(kept) >= MIN_EVALUATED_NIGHTS) break;
    const count = members.map((m) => pairs.reduce((n, p) => n + (Number.isNaN(p.u[m]) ? 0 : 1), 0));
    members = members.filter((_, k) => k !== count.indexOf(Math.min(...count)));
  }
  pairs = members.length ? kept : [];
  const candidates = members.length > 1 ? [...members, ENSEMBLE] : members;
  const size = MODEL_KEYS.length;
  const abs = new Float64Array(size), sq = new Float64Array(size), signed = new Float64Array(size), residual: number[][] = MODEL_KEYS.map(() => []);
  let known = 0, knownNights = 0, judged = 0, hits = 0, lastNight = NaN, actualRooms = 0;
  const byOrigin = [...pairs].sort((a, b) => a.o - b.o || a.t - b.t), byTarget = [...pairs].sort((a, b) => a.t - b.t || a.o - b.o);
  const learn = (origin: number) => {
    for (; known < byTarget.length && byTarget[known].t < origin; known++) {
      const p = byTarget[known];
      if (p.t !== lastNight) { knownNights++; lastNight = p.t; }
      actualRooms += p.actual * p.cap;
      if (!Number.isNaN(p.hit)) { judged++; hits += p.hit; }
      for (const m of candidates) { const e = p.err[m] * p.cap; abs[m] += Math.abs(e); sq[m] += e * e; signed[m] += e; residual[m].push(-p.err[m]); }
    }
  };
  const run = { abs: 0, sq: 0, signed: 0, revErr: 0, rev: 0, covered: 0, intervals: 0, width: 0 };
  // Correction adaptative : si les intervalles déjà vérifiés ont trop peu couvert, les suivants sont élargis d'autant.
  let level = TARGET_COVERAGE;
  const adapt = () => { level = judged < 100 ? TARGET_COVERAGE : Math.min(MAX_LEVEL, Math.max(TARGET_COVERAGE, TARGET_COVERAGE + (TARGET_COVERAGE - hits / judged))); };
  let refreshed = -Infinity; const intervals = new Map<number, { q10: number; q90: number }>();
  const intervalOf = (m: number) => {
    let q = intervals.get(m);
    if (!q) { const sorted = Float64Array.from(residual[m]).sort(); q = { q10: Math.min(0, quantile(sorted, (1 - level) / 2)), q90: Math.max(0, quantile(sorted, (1 + level) / 2)) }; intervals.set(m, q); }
    return q;
  };
  let currentOrigin = NaN, weights: number[] = [], pick = 0;
  for (const p of byOrigin) {
    if (p.o !== currentOrigin) {
      currentOrigin = p.o; learn(p.o);
      const conclusive = knownNights >= MIN_EVALUATED_NIGHTS;
      weights = weightsFrom(sq, known, members, conclusive);
      pick = choose(abs, candidates, conclusive).ranking[0];
      if (p.o - refreshed >= INTERVAL_REFRESH_DAYS) { refreshed = p.o; intervals.clear(); adapt(); }
    }
    for (const m of members) p.err[m] = clip(p.u[m]) - p.actual;
    if (candidates.includes(ENSEMBLE)) p.err[ENSEMBLE] = clip(members.reduce((a, m, k) => a + weights[k] * p.u[m], 0)) - p.actual;
    const e = p.err[pick] * p.cap, forecast = p.actual + p.err[pick];
    run.abs += Math.abs(e); run.sq += e * e; run.signed += e;
    let low: number | null = null, high: number | null = null;
    if (knownNights >= MIN_EVALUATED_NIGHTS) {
      const q = intervalOf(pick), lo = clip(forecast + q.q10), hi = clip(forecast + q.q90);
      run.intervals++; run.width += (hi - lo) * p.cap;
      p.hit = p.actual >= lo - 1e-9 && p.actual <= hi + 1e-9 ? 1 : 0; run.covered += p.hit; low = lo; high = hi;
    }
    trace?.({ bucket: bucket.key, origin: p.o, target: p.t, model: MODEL_KEYS[pick], share: forecast, low, high });
    const revenue = s.adrRevenue[p.t - s.first], adr = Number.isNaN(revenue) ? null : referenceAdr(s, p.t, p.o);
    if (adr !== null) { run.revErr += Math.abs(adr * forecast * p.cap - revenue); run.rev += revenue; }
  }
  learn(s.origin);
  const conclusive = knownNights >= MIN_EVALUATED_NIGHTS;
  const picked = choose(abs, candidates, conclusive);
  const chosen = picked.ranking.length ? MODEL_KEYS[picked.ranking[0]] : DEFAULT_ORDER[0];
  const reference = picked.bestReference === null ? null : MODEL_KEYS[picked.bestReference];
  const gain = picked.bestReference !== null && abs[picked.bestReference] > 0 ? (1 - abs[picked.ranking[0]] / abs[picked.bestReference]) * 100 : 0;
  const finalWeights = weightsFrom(sq, known, members, conclusive);
  intervals.clear(); adapt();
  return {
    bucket: bucket.key, leadsTested: pairs.length ? leads : [], withOnTheBooks: withOtb && members.some((m) => MODEL_KEYS[m].startsWith("pickup")),
    evaluatedFrom: byTarget.length ? dayIso(byTarget[0].t) : null, evaluatedTo: byTarget.length ? dayIso(byTarget[byTarget.length - 1].t) : null,
    conclusive, chosen, bestReference: reference,
    chosenReason: !conclusive ? `Non concluant : ${knownNights} nuit(s) évaluée(s), ${MIN_EVALUATED_NIGHTS} au minimum. Méthode de référence par défaut.`
      : chosen === reference ? "Aucun modèle plus complexe ne fait mieux d'au moins 1 % : la référence est gardée."
      : `Erreur réduite de ${gain.toFixed(1).replace(".", ",")} % face à la meilleure référence.`,
    ranking: (picked.ranking.length ? picked.ranking.map((m) => MODEL_KEYS[m]) : DEFAULT_ORDER),
    weights: Object.fromEntries(members.map((m, k) => [MODEL_KEYS[m], finalWeights[k]])),
    metrics: Object.fromEntries(candidates.map((m) => [MODEL_KEYS[m], summarize(abs[m], sq[m], signed[m], actualRooms, known, knownNights)])),
    procedure: {
      ...summarize(run.abs, run.sq, run.signed, actualRooms, known, knownNights),
      coveragePct: run.intervals ? run.covered / run.intervals * 100 : null, coveragePairs: run.intervals,
      revenueWape: run.rev > 0 ? run.revErr / run.rev * 100 : null, meanWidthRooms: run.intervals ? run.width / run.intervals : null,
    },
    residuals: conclusive ? Object.fromEntries(candidates.map((m) => [MODEL_KEYS[m], intervalOf(m)])) : {},
  };
}

export function backtest(series: DemandSeries, trace?: (r: ReplayedForecast) => void): BacktestDiagnostics {
  const buckets = HORIZON_BUCKETS.map((b) => evaluateBucket(series, b, trace));
  return { evaluatedPairs: buckets.reduce((n, b) => n + b.procedure.pairs, 0), buckets };
}
