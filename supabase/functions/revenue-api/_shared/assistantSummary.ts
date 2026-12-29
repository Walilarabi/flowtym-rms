/** Agrégats d'une période pour l'assistant : uniquement des sommes de nuits et les formules de kpi.ts. Pur. */
import { calculateOccupancyPct, calculatePace, calculateVariationPct, calculateVariationPoints, summarizePerformance, type PerformanceSummary } from "./kpi.ts";

type Night = {
  date: string; capacity: number | null; rooms: number | null; revenue: number | null;
  pickup1: number | null; pickup7: number | null; pickup30: number | null; pickupRevenue7: number | null;
  lastYear: { rooms: number; revenue: number | null; capacity: number } | null; lastYearSameLead: { rooms: number } | null;
};
const perf = (rows: Array<{ date: string; rooms: number; capacity: number; revenue: number }>): PerformanceSummary | null =>
  rows.length ? summarizePerformance(rows.map((n) => ({ stayDate: n.date, roomNightsSold: n.rooms, availableRoomNights: n.capacity, roomRevenueNet: n.revenue }))) : null;
type Known = Night & { rooms: number; capacity: number; revenue: number };
const isKnown = (n: Night): n is Known => n.rooms !== null && n.capacity !== null && n.revenue !== null;

export type PeriodSummary = {
  nights: number; known: number; oversold: number; current: PerformanceSummary | null;
  /** Mêmes nuits des deux côtés : une nuit sans N-1 est exclue de la comparaison, des deux côtés. */
  compared: number; comparable: PerformanceSummary | null; lastYear: PerformanceSummary | null;
  variation: { occupancyPoints: number | null; adrPct: number | null; revenuePct: number | null };
};
export function summarizeNights(nights: Night[]): PeriodSummary {
  const known = nights.filter(isKnown), both = known.filter((n) => n.lastYear !== null && n.lastYear.revenue !== null);
  const current = perf(known), comparable = perf(both);
  const lastYear = perf(both.map((n) => ({ date: n.date, rooms: n.lastYear!.rooms, capacity: n.lastYear!.capacity, revenue: n.lastYear!.revenue as number })));
  return {
    nights: nights.length, known: known.length, oversold: known.filter((n) => n.rooms > n.capacity).length, current, compared: both.length, comparable, lastYear,
    variation: {
      occupancyPoints: calculateVariationPoints(comparable?.occupancyPct ?? null, lastYear?.occupancyPct ?? null),
      adrPct: calculateVariationPct(comparable?.adr ?? null, lastYear?.adr ?? null), revenuePct: calculateVariationPct(comparable?.roomRevenueNet ?? null, lastYear?.roomRevenueNet ?? null),
    },
  };
}
export const occupancyOf = (n: Pick<Night, "rooms" | "capacity">): number | null => n.rooms === null || !n.capacity ? null : calculateOccupancyPct(n.rooms, n.capacity);

/** Somme des nuits où la valeur est connue ; null si aucune ne l'est. */
export const sumKnown = (values: Array<number | null>): { total: number | null; known: number } => {
  const v = values.filter((x): x is number => x !== null);
  return { total: v.length ? v.reduce((a, b) => a + b, 0) : null, known: v.length };
};
export function summarizePace(nights: Night[]) {
  const both = nights.filter((n) => n.rooms !== null && n.lastYearSameLead !== null), rooms = sumKnown(both.map((n) => n.rooms)).total, reference = sumKnown(both.map((n) => n.lastYearSameLead!.rooms)).total;
  return { compared: both.length, rooms, reference, ...(rooms === null || reference === null ? { roomsDelta: null, pct: null } : calculatePace(rooms, reference)) };
}
/** Classement stable : à valeur égale, la date la plus proche d'abord. */
export const rankBy = <T extends { date: string }>(items: T[], value: (t: T) => number | null, order: "asc" | "desc", limit: number): T[] =>
  items.filter((t) => value(t) !== null).sort((a, b) => (order === "asc" ? 1 : -1) * ((value(a) as number) - (value(b) as number)) || a.date.localeCompare(b.date)).slice(0, limit);
