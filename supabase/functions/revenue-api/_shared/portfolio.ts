/** Consolidation multi-hôtels. Pur. Sommes puis ratios ; aucune conversion sans taux saisi. */
import { calculateVariationPct } from "./kpi.ts";
import { performance, type Performance } from "./budgetForecast.ts";

export type FxRate = { base_currency: string; quote_currency: string; rate: number; rate_date: string; source: string; created_at?: string };
export type FxUsed = { rate: number; rateDate: string | null; source: string; inverted: boolean };
/** Dernier taux daté au plus tard à `asOf`, direct ou inversé. Jamais de taux croisé par une tierce devise. */
export function findRate(rates: FxRate[], from: string, to: string, asOf: string): FxUsed | null {
  if (from === to) return { rate: 1, rateDate: null, source: "même devise", inverted: false };
  const best = rates
    .filter((r) => r.rate_date <= asOf && Number(r.rate) > 0 && ((r.base_currency === from && r.quote_currency === to) || (r.base_currency === to && r.quote_currency === from)))
    .sort((a, b) => b.rate_date.localeCompare(a.rate_date) || (b.created_at ?? "").localeCompare(a.created_at ?? ""))[0];
  if (!best) return null;
  const inverted = best.base_currency !== from;
  return { rate: inverted ? 1 / Number(best.rate) : Number(best.rate), rateDate: best.rate_date, source: best.source, inverted };
}

/** Composantes additives d'un hôtel sur la période, dans sa devise. null = inconnu. */
export type Components = { rooms: number | null; revenue: number | null; capacity: number | null };
export type HotelSummary = {
  hotelId: string; name: string; currency: string; roomCount: number | null;
  /** Réalisé + carnet à ce jour. */
  current: Components; landing: Components; lastYear: Components; budget: Components;
  pickup7: number | null; pickupRevenue7: number | null;
  freshness: { reservationsAsOf: string | null; historyAsOf: string | null };
  alerts: string[];
};
export type Block = "current" | "landing" | "lastYear" | "budget";
export const kpis = (c: Components): Performance | null => c.rooms === null ? null : performance(c.rooms, c.revenue, c.capacity);

export type Consolidation = {
  currency: string; hotels: number;
  /** Total par bloc ; `hotels` = nombre d'hôtels comptés, `excluded` = hôtels sans donnée. */
  blocks: Record<Block, { value: Performance | null; hotels: number; excluded: string[] }>;
  /** Écarts calculés sur les seuls hôtels qui ont les deux termes. */
  landingVsBudgetPct: { value: number | null; hotels: number }; landingVsLastYearPct: { value: number | null; hotels: number };
  pickup7: number | null; ratesUsed: Array<FxUsed & { currency: string }>;
};
const complete = (c: Components) => c.rooms !== null && c.revenue !== null && c.capacity !== null;

function consolidateGroup(hotels: HotelSummary[], currency: string, rateOf: (currency: string) => FxUsed): Consolidation {
  const sum = (list: HotelSummary[], b: Block) => list.length ? performance(
    list.reduce((s, h) => s + (h[b].rooms as number), 0), list.reduce((s, h) => s + (h[b].revenue as number) * rateOf(h.currency).rate, 0),
    list.reduce((s, h) => s + (h[b].capacity as number), 0)) : null;
  const block = (b: Block) => {
    const known = hotels.filter((h) => complete(h[b]));
    return { value: sum(known, b), hotels: known.length, excluded: hotels.filter((h) => !complete(h[b])).map((h) => h.name) };
  };
  const versus = (b: Block) => {
    const both = hotels.filter((h) => complete(h.landing) && h[b].revenue !== null);
    const revenue = (k: Block) => both.reduce((s, h) => s + (h[k].revenue as number) * rateOf(h.currency).rate, 0);
    return { value: both.length ? calculateVariationPct(revenue("landing"), revenue(b)) : null, hotels: both.length };
  };
  const pickups = hotels.filter((h) => h.pickup7 !== null);
  return {
    currency, hotels: hotels.length, blocks: { current: block("current"), landing: block("landing"), lastYear: block("lastYear"), budget: block("budget") },
    landingVsBudgetPct: versus("budget"), landingVsLastYearPct: versus("lastYear"),
    pickup7: pickups.length ? pickups.reduce((s, h) => s + (h.pickup7 as number), 0) : null,
    ratesUsed: [...new Set(hotels.map((h) => h.currency))].filter((c) => c !== currency).map((c) => ({ currency: c, ...rateOf(c) })),
  };
}

/** Total unique dans `target` si chaque devise a son taux ; sinon refus et un total par devise. */
export function consolidate(hotels: HotelSummary[], target: string, rates: FxRate[], asOf: string):
  { status: "consolidated"; total: Consolidation; byCurrency: Consolidation[]; missing: [] } | { status: "per_currency"; total: null; byCurrency: Consolidation[]; missing: string[] } {
  const currencies = [...new Set(hotels.map((h) => h.currency))].sort();
  const same: FxUsed = { rate: 1, rateDate: null, source: "même devise", inverted: false };
  const byCurrency = currencies.map((c) => consolidateGroup(hotels.filter((h) => h.currency === c), c, () => same));
  const found = new Map(currencies.map((c) => [c, findRate(rates, c, target, asOf)]));
  const missing = currencies.filter((c) => !found.get(c));
  if (missing.length) return { status: "per_currency", total: null, byCurrency, missing };
  return { status: "consolidated", total: consolidateGroup(hotels, target, (c) => found.get(c) as FxUsed), byCurrency, missing: [] };
}
