/**
 * Centre de commande : horizons, position, atterrissage de période et comparaisons. Pur.
 * Règles : sommes puis ratios ; une nuit inconnue rend le total inconnu (null + motif), jamais
 * minoré ; une comparaison ne porte que sur les nuits connues des DEUX côtés.
 * L'atterrissage est celui du module budget (landMonth) : aucun second calcul.
 * Définitions : docs/KPI_DEFINITIONS.md.
 */
import { daysInMonth, landMonth, monthEnd, scenarioTotals, shiftMonth, sumLandings, type LandingNight, type Performance, type Totals } from "./budgetForecast.ts";
import { daysBetween, shiftDate } from "./demandForecast.ts";
import { calculateAdr, calculateOccupancyPct, calculateRevpar, calculateVariationPct, calculateVariationPoints } from "./kpi.ts";

// ---------------------------------------------------------------------------
// Horizon
// ---------------------------------------------------------------------------
export const HORIZONS = {
  today: "Aujourd'hui", tomorrow: "Demain", d7: "7 jours", d14: "14 jours", d30: "30 jours", d60: "60 jours", d90: "90 jours",
  month: "Mois", quarter: "Trimestre", year: "Année", custom: "Personnalisé",
} as const;
export type HorizonKey = keyof typeof HORIZONS;
export type Period = { horizon: HorizonKey; from: string; to: string; nights: number };
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
export const MAX_NIGHTS = 366;

/** Mois, trimestre et année sont civils, nuits passées comprises ; les autres horizons partent d'aujourd'hui. */
export function resolvePeriod(horizon: string, today: string, from?: string | null, to?: string | null): { ok: true; value: Period } | { ok: false; error: string } {
  const make = (a: string, b: string) => ({ ok: true as const, value: { horizon: horizon as HorizonKey, from: a, to: b, nights: daysBetween(a, b) + 1 } });
  const month = `${today.slice(0, 7)}-01`;
  switch (horizon) {
    case "today": return make(today, today);
    case "tomorrow": return make(shiftDate(today, 1), shiftDate(today, 1));
    case "d7": case "d14": case "d30": case "d60": case "d90": return make(today, shiftDate(today, Number(horizon.slice(1)) - 1));
    case "month": return make(month, monthEnd(month));
    case "quarter": { const first = shiftMonth(month, -((Number(today.slice(5, 7)) - 1) % 3)); return make(first, monthEnd(shiftMonth(first, 2))); }
    case "year": return make(`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`);
    case "custom":
      if (!isDate(from) || !isDate(to)) return { ok: false, error: "Indiquez une date de début et une date de fin" };
      if (from > to) return { ok: false, error: "La date de fin précède la date de début" };
      if (daysBetween(from, to) + 1 > MAX_NIGHTS) return { ok: false, error: `Période limitée à ${MAX_NIGHTS} nuits` };
      if (daysBetween(today, to) > 365) return { ok: false, error: "La prévision s'arrête à 365 jours : choisissez une date de fin plus proche" };
      return make(from, to);
    default: return { ok: false, error: "Horizon inconnu" };
  }
}

// ---------------------------------------------------------------------------
// Chiffres d'une période
// ---------------------------------------------------------------------------
export type CommandNight = LandingNight & {
  expectedRooms: number | null;
  /** Chambres tenues par des réservations écartées de la demande : hors carnet, mais pas à vendre. */
  heldRooms?: number;
  pickup1: number | null; pickup7: number | null; pickup30: number | null;
  /** N-1 définitif, 364 jours plus tôt (même jour de semaine). */
  lastYear: { date: string; rooms: number; revenue: number | null; capacity: number | null } | null;
};
export type Figures = { rooms: number | null; revenue: number | null; capacity: number | null; occupancyPct: number | null; adr: number | null; revpar: number | null };

/** Somme stricte : null si la liste est vide ou si un seul terme est inconnu. */
export function sumKnown<T>(list: T[], pick: (x: T) => number | null | undefined): number | null {
  if (!list.length) return null;
  let total = 0;
  for (const x of list) { const v = pick(x); if (v === null || v === undefined || !Number.isFinite(v)) return null; total += v; }
  return total;
}
const cents = (v: number) => Math.round(v * 100) / 100;
export function figures(rooms: number | null, revenue: number | null, capacity: number | null): Figures {
  return {
    rooms: rooms === null ? null : cents(rooms), revenue: revenue === null ? null : cents(revenue), capacity,
    occupancyPct: rooms === null || capacity === null ? null : calculateOccupancyPct(rooms, capacity),
    adr: rooms === null || revenue === null ? null : calculateAdr(revenue, rooms),
    revpar: revenue === null || capacity === null ? null : calculateRevpar(revenue, capacity),
  };
}
const fromPerformance = (p: Performance): Figures => ({ ...p });

export type Position = Figures & {
  nights: number; pastNights: number; futureNights: number; unknownNights: number; overCapacityNights: number;
  /** Chambres vendables encore libres, nuits à venir seulement. */
  remaining: number | null;
};
/** Réalisé des nuits passées + carnet des nuits à venir. */
export function positionOf(nights: CommandNight[]): Position {
  const future = nights.filter((n) => !n.past);
  return {
    ...figures(sumKnown(nights, (n) => n.rooms), sumKnown(nights, (n) => n.revenue), sumKnown(nights, (n) => n.capacity)),
    nights: nights.length, pastNights: nights.length - future.length, futureNights: future.length,
    unknownNights: nights.filter((n) => n.rooms === null).length,
    overCapacityNights: nights.filter((n) => n.rooms !== null && n.capacity !== null && n.rooms > n.capacity).length,
    remaining: sumKnown(future, (n) => n.rooms === null || n.capacity === null ? null : Math.max(0, n.capacity - n.rooms - (n.heldRooms ?? 0))),
  };
}

export type PeriodLanding = {
  /** Réalisé + prévision P50 (qui contient le carnet). Vide dès qu'une nuit manque. */
  figures: Figures; realised: Totals; onTheBooks: Totals; toCome: Totals;
  low: Figures | null; high: Figures | null;
  knownNights: number; nights: number; missing: string[];
};
/** Même hypothèse de corrélation entre nuits que le module budget. */
export const NIGHT_CORRELATION = 0.5;
const EMPTY_FIGURES = figures(null, null, null);
export function landPeriod(nights: CommandNight[]): PeriodLanding {
  const months = [...new Set(nights.map((n) => `${n.date.slice(0, 7)}-01`))].sort();
  const total = sumLandings(months.map((m) => landMonth(m, nights)));
  const complete = nights.length > 0 && total.knownNights === nights.length;
  const capacity = sumKnown(nights, (n) => n.capacity);
  const all = complete ? figures(total.landing.rooms, total.landing.revenue, capacity) : EMPTY_FIGURES;
  const hasFuture = nights.some((n) => !n.past);
  const scenarios = complete && hasFuture && nights.every((n) => n.past || (n.p10 !== null && n.p90 !== null))
    ? scenarioTotals({ ...(all as Performance), capacity }, total.spread, NIGHT_CORRELATION) : null;
  const pastMissing = nights.filter((n) => n.past && (n.rooms === null || n.revenue === null)).length;
  const futureMissing = nights.filter((n) => !n.past && (n.p50 === null || n.forecastRevenue === null)).length;
  return {
    figures: all, realised: total.realised, onTheBooks: total.onTheBooks, toCome: total.toCome,
    low: scenarios ? fromPerformance(scenarios.pessimistic) : null, high: scenarios ? fromPerformance(scenarios.optimistic) : null,
    knownNights: total.knownNights, nights: nights.length,
    missing: [...(pastMissing ? [pastMissing === 1 ? "1 nuit passée sans réalisé importé" : `${pastMissing} nuits passées sans réalisé importé`] : []), ...(futureMissing ? [futureMissing === 1 ? "1 nuit à venir sans prévision" : `${futureMissing} nuits à venir sans prévision`] : [])],
  };
}

/** Remontée nette d'une période : nuits à venir seulement, null si une nuit n'est pas comparable. */
export const pickupOf = (nights: CommandNight[], window: 1 | 7 | 30): number | null =>
  sumKnown(nights.filter((n) => !n.past), (n) => window === 1 ? n.pickup1 : window === 7 ? n.pickup7 : n.pickup30);

// ---------------------------------------------------------------------------
// Comparaisons
// ---------------------------------------------------------------------------
export const COMPARISONS = {
  pace: { label: "N-1, même date de réservation", short: "N-1 même date", basis: "position",
    explain: "Votre carnet d'aujourd'hui face au carnet d'il y a 364 jours, au même délai avant l'arrivée. Les nuits passées sont comparées au réalisé." },
  last_year: { label: "N-1, même jour de semaine", short: "N-1 final", basis: "landing",
    explain: "Votre atterrissage prévu face au résultat final d'il y a 364 jours. Un carnet en cours n'est pas comparé à un résultat final." },
  budget: { label: "Budget", short: "budget", basis: "landing",
    explain: "Votre atterrissage prévu face au budget. Le budget est mensuel : il n'est jamais réparti par nuit." },
  forecast: { label: "Prévision", short: "prévision", basis: "position",
    explain: "Votre carnet d'aujourd'hui face à la prévision centrale (P50) : l'écart est ce qu'il reste à vendre pour l'atteindre." },
} as const;
export type ComparisonKey = keyof typeof COMPARISONS;
export const isComparison = (v: unknown): v is ComparisonKey => typeof v === "string" && Object.hasOwn(COMPARISONS, v);
export type Variation = { rooms: number | null; roomsPct: number | null; occupancyPoints: number | null; adrPct: number | null; revenue: number | null; revenuePct: number | null; revparPct: number | null };
export type Comparison = {
  key: ComparisonKey; basis: "position" | "landing"; comparedNights: number; nights: number;
  current: Figures; reference: Figures; variation: Variation; reason: string | null;
};
export function variationOf(current: Figures, reference: Figures): Variation {
  const points = (a: number | null, b: number | null) => { const v = calculateVariationPoints(a, b); return v === null ? null : cents(v); };
  return {
    rooms: points(current.rooms, reference.rooms), roomsPct: calculateVariationPct(current.rooms, reference.rooms),
    occupancyPoints: calculateVariationPoints(current.occupancyPct, reference.occupancyPct), adrPct: calculateVariationPct(current.adr, reference.adr),
    revenue: points(current.revenue, reference.revenue), revenuePct: calculateVariationPct(current.revenue, reference.revenue), revparPct: calculateVariationPct(current.revpar, reference.revpar),
  };
}
type Side = { rooms: number | null; revenue: number | null; capacity: number | null };
function sides(key: Exclude<ComparisonKey, "budget">, n: CommandNight): [Side, Side] | null {
  const now: Side = { rooms: n.rooms, revenue: n.revenue, capacity: n.capacity };
  const landed: Side = n.past ? now : { rooms: n.p50, revenue: n.forecastRevenue, capacity: n.capacity };
  const ly: Side | null = n.lastYear && { rooms: n.lastYear.rooms, revenue: n.lastYear.revenue, capacity: n.lastYear.capacity };
  if (key === "forecast") return [now, landed];
  if (key === "last_year") return ly && [landed, ly];
  if (n.past) return ly && [now, ly];
  return n.sameLeadRooms === null ? null : [now, { rooms: n.sameLeadRooms, revenue: n.sameLeadRevenue, capacity: n.lastYear?.capacity ?? null }];
}
const NO_PAIR: Record<Exclude<ComparisonKey, "budget">, string> = {
  pace: "Aucun carnet N-1 au même délai pour ces nuits : importez l'historique des carnets.",
  last_year: "Aucun réalisé N-1, ou aucune prévision, pour ces nuits.",
  forecast: "Aucune prévision pour ces nuits : historique insuffisant.",
};
/** Compare nuit à nuit : une nuit absente d'un côté est retirée des deux. */
export function compareNights(key: Exclude<ComparisonKey, "budget">, nights: CommandNight[]): Comparison {
  const pairs = nights.flatMap((n) => { const s = sides(key, n); return s && s[0].rooms !== null && s[1].rooms !== null ? [s] : []; });
  const side = (i: 0 | 1) => figures(sumKnown(pairs, (p) => p[i].rooms), sumKnown(pairs, (p) => p[i].revenue), sumKnown(pairs, (p) => p[i].capacity));
  const current = side(0), reference = side(1);
  return { key, basis: COMPARISONS[key].basis, comparedNights: pairs.length, nights: nights.length, current, reference, variation: variationOf(current, reference), reason: pairs.length ? null : NO_PAIR[key] };
}
/** Mois civils entiers couverts par la période, ou null si elle en coupe un. */
export function wholeMonths(from: string, to: string): string[] | null {
  if (from.slice(8) !== "01" || shiftDate(to, 1).slice(8) !== "01") return null;
  const out: string[] = [];
  for (let m = from; m <= to; m = shiftMonth(m, 1)) out.push(m);
  return out;
}
export function compareBudget(nights: CommandNight[], period: { from: string; to: string }, budget: Map<string, Performance>): Comparison {
  const months = wholeMonths(period.from, period.to);
  const none = (reason: string): Comparison => ({ key: "budget", basis: "landing", comparedNights: 0, nights: nights.length, current: EMPTY_FIGURES, reference: EMPTY_FIGURES, variation: variationOf(EMPTY_FIGURES, EMPTY_FIGURES), reason });
  if (!months) return none("Le budget est mensuel : choisissez Mois, Trimestre, Année ou des mois entiers.");
  const absent = months.filter((m) => !budget.has(m));
  if (absent.length) return none(`Aucun budget pour ${absent.length === months.length ? "cette période" : `${absent.length} mois sur ${months.length}`} : saisissez-le dans Budget & atterrissage.`);
  const landing = landPeriod(nights);
  if (landing.figures.rooms === null) return none(`Atterrissage incomplet : ${landing.missing.join(", ") || "nuits manquantes"}.`);
  const refs = months.map((m) => budget.get(m) as Performance);
  const reference = figures(sumKnown(refs, (r) => r.rooms), sumKnown(refs, (r) => r.revenue), sumKnown(refs, (r) => r.capacity));
  return { key: "budget", basis: "landing", comparedNights: nights.length, nights: nights.length, current: landing.figures, reference, variation: variationOf(landing.figures, reference), reason: null };
}
/** Contrôle : une période d'un mois entier donne exactement l'atterrissage du module budget. */
export const isWholeMonth = (from: string, to: string) => from.slice(8) === "01" && to === monthEnd(from) && daysBetween(from, to) + 1 === daysInMonth(from);
