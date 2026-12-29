/**
 * Prévision de demande par nuit (chambres vendues), 1 à 365 jours. Pur et déterministe.
 * CONTRAT STABLE : les modules budget, groupes, alertes, tarifs, centre de commande et
 * assistant n'utilisent que `forecastDemand` et ces types.
 */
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
  model: string | null;
  /** Niveau de preuve de l'intervalle : mesuré par backtest ou simple hypothèse. */
  intervalBasis: "backtest" | "samples" | null;
  reason: string | null;
};
export type DemandForecast = { modelVersion: string; originDate: string; historyNights: number; nights: ForecastNight[] };

export const DEMAND_MODEL_VERSION = "demand_v0_seasonal_reference";
const DAY = 86_400_000;
export const shiftDate = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

/** Version de départ : nuits comparables à 364 jours (±3 semaines, même jour), jamais sous le carnet. */
export function forecastDemand(input: DemandForecastInput): DemandForecast {
  const history = input.history.filter((h) => h.date < input.originDate && h.capacity > 0);
  const byDate = new Map(history.map((h) => [h.date, h]));
  const otb = new Map(input.onTheBooks.map((o) => [o.date, o]));
  const nights: ForecastNight[] = [];
  for (let date = input.from; date <= input.to; date = shiftDate(date, 1)) {
    const capacity = input.capacityByDate.get(date) ?? 0;
    const samples = [364, 728].flatMap((y) => [-21, -14, -7, 0, 7, 14, 21].map((w) => byDate.get(shiftDate(date, -y + w)))).filter((h): h is HistoryNight => !!h);
    const base = { date, leadDays: daysBetween(input.originDate, date), capacity };
    if (samples.length < 5 || capacity <= 0) {
      nights.push({ ...base, p10: null, p50: null, p90: null, unconstrained: null, adr: null, revenue: null, model: null, intervalBasis: null, reason: capacity <= 0 ? "capacité inconnue" : "historique insuffisant (moins de 5 nuits comparables)" });
      continue;
    }
    const share = samples.map((s) => s.sold / s.capacity).sort((a, b) => a - b);
    const q = (p: number) => { const x = (share.length - 1) * p, i = Math.floor(x); return share[i] + ((share[i + 1] ?? share[i]) - share[i]) * (x - i); };
    const booked = otb.get(date), floor = booked?.expectedRooms ?? booked?.rooms ?? 0;
    const bound = (p: number) => Math.min(capacity, Math.max(floor, q(p) * capacity));
    const priced = samples.filter((s) => s.revenue !== null && s.sold > 0);
    const adr = priced.length ? priced.reduce((s, h) => s + (h.revenue as number), 0) / priced.reduce((s, h) => s + h.sold, 0) : null;
    const p50 = bound(0.5);
    nights.push({ ...base, p10: bound(0.1), p50, p90: bound(0.9), unconstrained: Math.max(floor, q(0.5) * capacity), adr, revenue: adr === null ? null : adr * p50, model: "seasonal_364", intervalBasis: "samples", reason: null });
  }
  return { modelVersion: DEMAND_MODEL_VERSION, originDate: input.originDate, historyNights: history.length, nights };
}
