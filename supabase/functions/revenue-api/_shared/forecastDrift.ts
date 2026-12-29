/** Contrôle des prévisions ÉMISES face au réalisé, et synthèse mensuelle d'une prévision. Pur. */
import { calculateAdr, calculateOccupancyPct, calculateVariationPct, calculateVariationPoints } from "./kpi.ts";
import { bucketOf, HORIZON_BUCKETS, type BucketKey } from "./forecastBacktest.ts";

export type IssuedNight = { stayDate: string; leadDays: number; p10: number | null; p50: number | null; p90: number | null };
export type DriftStatus = "normal" | "derive" | "effectif_insuffisant" | "reference_absente";
export type DriftBucket = {
  bucket: BucketKey; pairs: number; nights: number;
  wape: number | null; biasPct: number | null; mae: number | null; coveragePct: number | null;
  referenceWape: number | null; ratio: number | null; status: DriftStatus; explanation: string;
};
export const DRIFT_RULE = { windowDays: 30, minNights: 20, ratio: 1.5 } as const;
const fr = (n: number) => n.toFixed(1).replace(".", ",");

/** Règle : dérive si l'erreur dépasse 1,5 fois celle du backtest, sur 20 nuits réalisées au moins. */
export function evaluateDrift(issued: IssuedNight[], realised: Map<string, number>, referenceWape: Partial<Record<BucketKey, number | null>>): { status: DriftStatus; buckets: DriftBucket[] } {
  const buckets = HORIZON_BUCKETS.map((b): DriftBucket => {
    let abs = 0, signed = 0, actual = 0, pairs = 0, covered = 0, intervals = 0;
    const nights = new Set<string>();
    for (const x of issued) {
      const a = realised.get(x.stayDate);
      if (a === undefined || x.p50 === null || bucketOf(x.leadDays)?.key !== b.key) continue;
      pairs++; nights.add(x.stayDate); abs += Math.abs(x.p50 - a); signed += x.p50 - a; actual += a;
      if (x.p10 !== null && x.p90 !== null) { intervals++; if (a >= x.p10 - 1e-9 && a <= x.p90 + 1e-9) covered++; }
    }
    const wape = actual > 0 ? abs / actual * 100 : null, reference = referenceWape[b.key] ?? null;
    const ratio = wape !== null && reference ? wape / reference : null;
    const base = { bucket: b.key, pairs, nights: nights.size, wape, biasPct: actual > 0 ? signed / actual * 100 : null, mae: pairs ? abs / pairs : null,
      coveragePct: intervals ? covered / intervals * 100 : null, referenceWape: reference, ratio };
    if (nights.size < DRIFT_RULE.minNights || wape === null) return { ...base, status: "effectif_insuffisant", explanation: `${nights.size} nuit(s) réalisée(s) avec une prévision émise à ce délai, ${DRIFT_RULE.minNights} au minimum.` };
    if (ratio === null) return { ...base, status: "reference_absente", explanation: "Aucun backtest concluant à ce délai : rien à quoi comparer." };
    return ratio > DRIFT_RULE.ratio
      ? { ...base, status: "derive", explanation: `Erreur ${fr(ratio)} fois supérieure à celle du backtest (seuil ${fr(DRIFT_RULE.ratio)}).` }
      : { ...base, status: "normal", explanation: `Erreur à ${fr(ratio)} fois celle du backtest (seuil ${fr(DRIFT_RULE.ratio)}).` };
  });
  const any = (s: DriftStatus) => buckets.some((b) => b.status === s);
  return { buckets, status: any("derive") ? "derive" : any("normal") ? "normal" : any("reference_absente") ? "reference_absente" : "effectif_insuffisant" };
}

export type ForecastRow = {
  date: string; capacity: number | null; onTheBooks: number | null; expectedOnTheBooks: number | null;
  p10: number | null; p50: number | null; p90: number | null; adr: number | null; revenue: number | null;
  lastYear: { rooms: number; revenue: number | null; capacity: number } | null;
};
export type ForecastSummary = {
  key: string; nights: number; forecastNights: number; roomNights: number | null; capacity: number | null; occupancyPct: number | null;
  adr: number | null; revenue: number | null; onTheBooks: number | null;
  /** Comparaison sur les seules nuits connues des deux côtés. */
  comparedNights: number; lastYearRoomNights: number | null; lastYearRevenue: number | null;
  roomNightsVariationPct: number | null; occupancyVariationPoints: number | null; adrVariationPct: number | null; revenueVariationPct: number | null;
};
const sum = (rows: ForecastRow[], f: (r: ForecastRow) => number | null | undefined): number | null => {
  if (!rows.length) return null;
  let total = 0;
  for (const r of rows) { const v = f(r); if (v === null || v === undefined) return null; total += v; }
  return total;
};
export function summarizeForecast(key: string, rows: ForecastRow[]): ForecastSummary {
  const known = rows.filter((r) => r.p50 !== null), both = known.filter((r) => r.lastYear !== null);
  const roomNights = sum(known, (r) => r.p50), capacity = sum(known, (r) => r.capacity), revenue = sum(known, (r) => r.revenue);
  const occ = (a: number | null, c: number | null) => a === null || c === null ? null : calculateOccupancyPct(Math.min(a, c), c);
  const adr = (rev: number | null, r: number | null) => rev === null || r === null ? null : calculateAdr(rev, r);
  const bRooms = sum(both, (r) => r.p50), bRevenue = sum(both, (r) => r.revenue), lRooms = sum(both, (r) => r.lastYear?.rooms), lRevenue = sum(both, (r) => r.lastYear?.revenue);
  return {
    key, nights: rows.length, forecastNights: known.length, roomNights, capacity, occupancyPct: occ(roomNights, capacity), adr: adr(revenue, roomNights), revenue,
    onTheBooks: sum(rows, (r) => r.onTheBooks), comparedNights: both.length, lastYearRoomNights: lRooms, lastYearRevenue: lRevenue,
    roomNightsVariationPct: calculateVariationPct(bRooms, lRooms),
    occupancyVariationPoints: calculateVariationPoints(occ(bRooms, sum(both, (r) => r.capacity)), occ(lRooms, sum(both, (r) => r.lastYear?.capacity))),
    adrVariationPct: calculateVariationPct(adr(bRevenue, bRooms), adr(lRevenue, lRooms)), revenueVariationPct: calculateVariationPct(bRevenue, lRevenue),
  };
}
export function summarizeByMonth(rows: ForecastRow[]): ForecastSummary[] {
  const months = new Map<string, ForecastRow[]>();
  for (const r of rows) { const k = r.date.slice(0, 7), l = months.get(k); if (l) l.push(r); else months.set(k, [r]); }
  return [...months].map(([k, l]) => summarizeForecast(k, l));
}
