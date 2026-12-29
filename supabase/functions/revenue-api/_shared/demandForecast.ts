/**
 * Prévision de demande par nuit (chambres vendues), 1 à 365 jours. Pur et déterministe.
 * CONTRAT STABLE : les modules budget, groupes, alertes, tarifs, centre de commande et
 * assistant n'utilisent que `forecastDemand` et ces types.
 * Méthode, formules et limites : docs/FORECASTING.md.
 */
import { calculateAdr } from "./kpi.ts";
import { buildSeries, dayNumber, MODEL_PARAMETERS, predict, quantile, referenceAdr, type DemandSeries, type ModelKey } from "./forecastModels.ts";
import { backtest, bucketOf, type BacktestDiagnostics, type BucketDiagnostics, type BucketKey } from "./forecastBacktest.ts";

export type HistoryNight = { date: string; sold: number; capacity: number; revenue: number | null };
export type OnTheBooksNight = { date: string; rooms: number; revenue: number | null; expectedRooms: number | null };
/** Carnet observé par le passé, à un délai donné avant l'arrivée. */
export type PickupObservation = { arrivalDate: string; leadDays: number; rooms: number };
export type DemandForecastInput = {
  /** Dernière date civile connue (exclue de l'historique réalisé). Rien d'observé après n'est utilisé. */
  originDate: string;
  from: string;
  to: string;
  capacityByDate: Map<string, number>;
  history: HistoryNight[];
  onTheBooks: OnTheBooksNight[];
  pickup: PickupObservation[];
};
export type ForecastNight = {
  date: string; leadDays: number; capacity: number;
  /** Chambres vendues attendues, bornées par la capacité. null = indisponible, voir `reason`. */
  p10: number | null; p50: number | null; p90: number | null;
  /** Demande non contrainte (peut dépasser la capacité). null si non estimable. */
  unconstrained: number | null;
  adr: number | null; revenue: number | null;
  /** Clé du modèle utilisé ; libellé français : `modelLabel` de forecastModels.ts. */
  model: string | null;
  /** Niveau de preuve de l'intervalle : mesuré par backtest ou simple hypothèse. */
  intervalBasis: "backtest" | "samples" | null;
  reason: string | null;
  bucket?: BucketKey | null;
  /** Le carnet attendu dépasse la prévision du modèle : c'est lui qui est affiché. */
  floored?: boolean;
  /** D'où vient l'ADR : chambres déjà vendues à leur prix, le reste à la référence saisonnière. */
  adrBasis?: "carnet" | "carnet_et_reference" | "reference" | null;
};
export type DemandForecast = {
  modelVersion: string; originDate: string; historyNights: number; nights: ForecastNight[];
  historyFrom?: string | null; historyThrough?: string | null; censoredNights?: number; onTheBooksHistory?: number;
  diagnostics?: BacktestDiagnostics;
};

export const DEMAND_MODEL_VERSION = "demand_v1_backtested_ensemble";
const DAY = 86_400_000;
export const shiftDate = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

/** Part de capacité attendue par `key`, NaN si le modèle ne peut pas répondre. */
function pointOf(s: DemandSeries, key: ModelKey, d: BucketDiagnostics, t: number, booked: number): number {
  if (key !== "ensemble") return predict(s, key, t, s.origin, booked);
  let total = 0;
  for (const [member, weight] of Object.entries(d.weights)) total += (weight as number) * predict(s, member as Exclude<ModelKey, "ensemble">, t, s.origin, booked);
  return total;
}

/** Dispersion des 12 derniers mêmes jours de semaine : ordre de grandeur, pas un intervalle mesuré. */
function sampleSpread(s: DemandSeries, t: number): { q10: number; q90: number } | null {
  const values: number[] = [];
  const last = t - 7 * Math.ceil((t - s.origin + 1) / 7);
  for (let k = 0; k < MODEL_PARAMETERS.weekdayLookbackWeeks && values.length < 12; k++) { const v = s.share[last - 7 * k - s.first]; if (v !== undefined && !Number.isNaN(v)) values.push(v); }
  if (values.length < 5) return null;
  values.sort((a, b) => a - b);
  const mid = quantile(values, 0.5);
  return { q10: quantile(values, 0.1) - mid, q90: quantile(values, 0.9) - mid };
}

/**
 * Prévision en service. Les poids, le modèle retenu par délai et les intervalles sont appris dans
 * l'appel, sur l'historique fourni : mêmes entrées, mêmes sorties, aucun état caché.
 */
export function forecastDemand(input: DemandForecastInput): DemandForecast {
  const s = buildSeries(input.originDate, input.history, input.pickup);
  const P = MODEL_PARAMETERS;
  const cold = s.known < P.minHistoryNights, young = s.known < P.annualHistoryNights;
  const diagnostics = cold ? undefined : backtest(s);
  const otb = new Map(input.onTheBooks.map((o) => [o.date, o]));
  const nights: ForecastNight[] = [];
  for (let date = input.from; date <= input.to; date = shiftDate(date, 1)) {
    const capacity = input.capacityByDate.get(date), leadDays = daysBetween(input.originDate, date), bucket = bucketOf(leadDays);
    const base = { date, leadDays, capacity: capacity ?? 0, bucket: bucket?.key ?? null };
    const unavailable = (reason: string) => nights.push({ ...base, p10: null, p50: null, p90: null, unconstrained: null, adr: null, revenue: null, model: null, intervalBasis: null, reason, floored: false, adrBasis: null });
    if (capacity === undefined || !Number.isFinite(capacity)) { unavailable("capacité inconnue"); continue; }
    if (capacity <= 0) { unavailable("aucune chambre vendable cette nuit-là"); continue; }
    if (!bucket) { unavailable("délai hors du champ de la prévision (0 à 365 jours)"); continue; }
    if (cold) { unavailable(`historique insuffisant : ${s.known} nuit(s) connue(s), ${P.minHistoryNights} au minimum`); continue; }
    if (young && leadDays > P.coldStartMaxLeadDays) { unavailable(`moins d'un an d'historique (${s.known} nuits) : la saison est inconnue au-delà de ${P.coldStartMaxLeadDays} jours`); continue; }
    const t = dayNumber(date), d = diagnostics!.buckets.find((b) => b.bucket === bucket.key)!;
    const booked = otb.get(date), bookedShare = booked && Number.isFinite(booked.rooms) ? booked.rooms / capacity : NaN;
    let model: ModelKey | null = null, u = NaN;
    for (const key of d.ranking) { u = pointOf(s, key, d, t, bookedShare); if (!Number.isNaN(u)) { model = key; break; } }
    if (!model) { unavailable("historique insuffisant : aucune nuit comparable"); continue; }
    const floor = Math.max(0, booked?.expectedRooms ?? booked?.rooms ?? 0);
    const bound = (x: number) => Math.min(capacity, Math.max(floor, x));
    const raw = u * capacity, p50 = bound(raw);
    const measured = d.residuals[model], spread = measured ?? sampleSpread(s, t);
    const centre = Math.min(capacity, Math.max(0, raw));
    const p10 = spread ? Math.min(p50, bound(centre + Math.min(0, spread.q10) * capacity)) : null;
    const p90 = spread ? Math.max(p50, bound(centre + Math.max(0, spread.q90) * capacity)) : null;
    // Recette : les chambres déjà vendues gardent leur prix moyen, les suivantes prennent la référence.
    const bookedAdr = booked?.revenue !== null && booked?.revenue !== undefined ? calculateAdr(booked.revenue, booked.rooms) : null;
    const reference = referenceAdr(s, t, s.origin);
    const sure = bookedAdr === null ? 0 : Math.min(booked!.rooms, p50), rest = p50 - sure;
    const priced = rest <= 1e-9 || reference !== null;
    const revenue = p50 <= 0 ? 0 : priced ? sure * (bookedAdr ?? 0) + (rest > 1e-9 ? rest * (reference as number) : 0) : null;
    nights.push({
      ...base, p10, p50, p90, unconstrained: Math.max(floor, raw), adr: revenue === null ? null : calculateAdr(revenue, p50), revenue,
      model, intervalBasis: spread ? (measured ? "backtest" : "samples") : null, reason: null, floored: floor > raw,
      adrBasis: revenue === null || p50 <= 0 ? null : sure <= 0 ? "reference" : rest <= 1e-9 ? "carnet" : "carnet_et_reference",
    });
  }
  return {
    modelVersion: DEMAND_MODEL_VERSION, originDate: input.originDate, historyNights: s.known, nights,
    historyFrom: s.known ? shiftDate(input.originDate, s.first - s.origin) : null,
    historyThrough: s.lastKnown === null ? null : shiftDate(input.originDate, s.lastKnown - s.origin),
    censoredNights: s.censoredNights, onTheBooksHistory: s.leads.length, ...(diagnostics ? { diagnostics } : {}),
  };
}
