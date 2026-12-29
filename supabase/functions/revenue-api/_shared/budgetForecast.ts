/**
 * Budget, atterrissage et écarts. Pur : aucune lecture, aucune horloge.
 * Règles : sommes puis ratios (jamais de moyenne de ratios) ; une nuit inconnue rend le mois
 * incomplet, elle n'est jamais comptée à zéro. Méthode : docs/BUDGET_FORECAST.md.
 */
import { calculateAdr, calculateOccupancyPct, calculateRevpar, calculateVariationPct, calculateVariationPoints } from "./kpi.ts";

export const daysInMonth = (month: string): number => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
export const shiftMonth = (month: string, n: number): string => {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 10);
};
export const monthEnd = (month: string): string => `${month.slice(0, 7)}-${String(daysInMonth(month)).padStart(2, "0")}`;
export const monthsBetween = (first: string, count: number): string[] => Array.from({ length: count }, (_, i) => shiftMonth(first, i));
const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------
export type BudgetLine = { month: string; segment: string; rooms_sold: number; room_revenue: number };
export type Totals = { rooms: number; revenue: number };
/** Total mensuel, somme des segments le cas échéant. */
export function budgetByMonth(lines: BudgetLine[]): Map<string, Totals> {
  const m = new Map<string, Totals>();
  for (const l of lines) {
    const t = m.get(l.month) ?? { rooms: 0, revenue: 0 };
    m.set(l.month, { rooms: t.rooms + Number(l.rooms_sold), revenue: round2(t.revenue + Number(l.room_revenue)) });
  }
  return m;
}
/** Contrôle avant enregistrement. Renvoie des phrases ; vide = valide. */
export function validateBudgetLines(lines: BudgetLine[], year: number, bySegment: boolean, roomCount: number | null): string[] {
  const errors: string[] = [], seen = new Set<string>();
  const label = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
  for (const l of lines) {
    if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(l.month ?? "") || Number(l.month.slice(0, 4)) !== year) { errors.push(`Mois hors de l'exercice ${year} : ${l.month}`); continue; }
    if (typeof l.segment !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N} _./'-]{0,39}$/u.test(l.segment)) errors.push(`${label(l.month)} : nom de segment invalide`);
    else if ((l.segment === "total") === bySegment) errors.push(`${label(l.month)} : ligne ${bySegment ? "globale dans un budget par segment" : "par segment dans un budget global"}`);
    if (!Number.isInteger(l.rooms_sold) || l.rooms_sold < 0) errors.push(`${label(l.month)} : nuitées invalides (entier positif attendu)`);
    if (typeof l.room_revenue !== "number" || !Number.isFinite(l.room_revenue) || l.room_revenue < 0) errors.push(`${label(l.month)} : chiffre d'affaires invalide`);
    if (l.rooms_sold === 0 && l.room_revenue > 0) errors.push(`${label(l.month)} : chiffre d'affaires sans nuitée`);
    const k = `${l.month}|${l.segment}`;
    if (seen.has(k)) errors.push(`${label(l.month)} : ligne en double (${l.segment})`);
    seen.add(k);
  }
  if (!errors.length && roomCount) for (const [m, t] of budgetByMonth(lines)) {
    const cap = roomCount * daysInMonth(m);
    if (t.rooms > cap) errors.push(`${label(m)} : ${t.rooms} nuitées dépassent la capacité (${cap})`);
  }
  return errors;
}

export type BaseMonth = { rooms: number | null; revenue: number | null; basis: string; days: number };
export type GrowthAssumptions = { roomsPct: number; adrPct: number };
/**
 * Proposition de budget depuis un mois de référence : nuitées ramenées au nombre de jours du mois
 * visé (29 février compris), puis croissances. Hypothèse, jamais un fait. null = base inconnue.
 */
export function generateBudget(year: number, base: Map<string, BaseMonth>, growth: GrowthAssumptions, roomCount: number | null) {
  return monthsBetween(`${year}-01-01`, 12).map((month) => {
    const b = base.get(month);
    if (!b || b.rooms === null || b.revenue === null) return { month, rooms: null, revenue: null, capped: false, basis: b?.basis ?? "aucune donnée" };
    const days = daysInMonth(month), cap = roomCount ? roomCount * days : Infinity;
    const wanted = Math.round(b.rooms * days / b.days * (1 + growth.roomsPct / 100));
    const rooms = Math.max(0, Math.min(cap, wanted));
    const adr = calculateAdr(b.revenue, b.rooms);
    return { month, rooms, revenue: adr === null ? 0 : round2(rooms * round2(adr * (1 + growth.adrPct / 100))), capped: wanted > cap, basis: b.basis };
  });
}

// ---------------------------------------------------------------------------
// Atterrissage
// ---------------------------------------------------------------------------
export type LandingNight = {
  date: string; past: boolean; capacity: number | null;
  /** Réalisé (passé) ou carnet (avenir). */
  rooms: number | null; revenue: number | null;
  p10: number | null; p50: number | null; p90: number | null;
  forecastRevenue: number | null; forecastAdr: number | null;
  /** Carnet N-1 au même délai avant l'arrivée. */
  sameLeadRooms: number | null; sameLeadRevenue: number | null;
};
export type Shock = { occupancyPoints: number; adrPct: number; from: string; to: string };
export type Performance = { rooms: number; revenue: number | null; capacity: number | null; occupancyPct: number | null; adr: number | null; revpar: number | null };
export type Landing = {
  month: string; nights: number; knownNights: number;
  /** Faux dès qu'une nuit manque : les comparaisons sont alors refusées. */
  complete: boolean;
  capacity: number | null;
  realised: Totals; onTheBooks: Totals; toCome: Totals;
  landing: Performance;
  /** Somme par nuit des écarts P50−P10 et P90−P50, et de leurs carrés (voir totalInterval). */
  spread: { lowSum: number; lowSq: number; highSum: number; highSq: number; lowRevSum: number; lowRevSq: number; highRevSum: number; highRevSq: number };
  custom: Performance;
  pace: { nights: number; futureNights: number; rooms: number; revenue: number | null; lastYearRooms: number; lastYearRevenue: number | null } | null;
  missing: string[];
};

export function performance(value: number, revenue: number | null, capacity: number | null): Performance {
  // Erreur d'arrondi flottant sur une période complète : on reste à la capacité.
  const rooms = capacity !== null && value > capacity && value - capacity < 1e-6 ? capacity : value;
  return {
    rooms: round2(rooms), revenue: revenue === null ? null : round2(revenue), capacity,
    occupancyPct: capacity === null ? null : calculateOccupancyPct(rooms, capacity),
    adr: revenue === null ? null : calculateAdr(revenue, rooms), revpar: revenue === null || capacity === null ? null : calculateRevpar(revenue, capacity),
  };
}

/** Choc appliqué à une nuit future : jamais sous le carnet, jamais au-dessus de la capacité ; le prix ne change que pour les chambres encore à vendre. */
export function shockedNight(n: LandingNight, shock: Shock | null): { rooms: number; revenue: number | null } {
  const p50 = n.p50 as number;
  if (!shock || n.date < shock.from || n.date > shock.to) return { rooms: p50, revenue: n.forecastRevenue };
  const cap = n.capacity ?? Infinity, floor = Math.min(n.rooms ?? 0, p50);
  const rooms = Math.min(cap, Math.max(floor, p50 + (n.capacity ?? 0) * shock.occupancyPoints / 100));
  if (n.forecastRevenue === null || n.forecastAdr === null) return { rooms, revenue: null };
  const open = Math.max(0, p50 - (n.rooms ?? 0));
  const factor = 1 + shock.adrPct / 100;
  const delta = rooms - p50, sellable = Math.max(0, open + delta);
  // Chambres à venir : revenu central, plus ou moins les chambres du choc, puis variation de prix sur ce qui reste à vendre.
  return { rooms, revenue: Math.max(0, n.forecastRevenue + delta * n.forecastAdr + sellable * n.forecastAdr * (factor - 1)) };
}

export function landMonth(month: string, nights: LandingNight[], shock: Shock | null = null): Landing {
  const total = daysInMonth(month);
  const out: Landing = {
    month, nights: total, knownNights: 0, complete: false, capacity: null,
    realised: { rooms: 0, revenue: 0 }, onTheBooks: { rooms: 0, revenue: 0 }, toCome: { rooms: 0, revenue: 0 },
    landing: performance(0, null, null), custom: performance(0, null, null),
    spread: { lowSum: 0, lowSq: 0, highSum: 0, highSq: 0, lowRevSum: 0, lowRevSq: 0, highRevSum: 0, highRevSq: 0 },
    pace: null, missing: [],
  };
  let rooms = 0, revenue = 0, capacity = 0, cRooms = 0, cRevenue = 0, capacityKnown = true;
  let pastMissing = 0, forecastMissing = 0, futureNights = 0;
  let pace: Landing["pace"] = null;
  for (const n of nights) {
    if (n.date.slice(0, 7) !== month.slice(0, 7)) continue;
    if (n.capacity === null) capacityKnown = false; else capacity += n.capacity;
    if (n.past) {
      if (n.rooms === null || n.revenue === null) { pastMissing++; continue; }
      out.realised.rooms += n.rooms; out.realised.revenue += n.revenue;
      rooms += n.rooms; revenue += n.revenue; cRooms += n.rooms; cRevenue += n.revenue; out.knownNights++;
      continue;
    }
    futureNights++;
    if (n.rooms !== null && n.sameLeadRooms !== null) {
      const p: NonNullable<Landing["pace"]> = pace ?? { nights: 0, futureNights: 0, rooms: 0, revenue: 0, lastYearRooms: 0, lastYearRevenue: 0 };
      pace = {
        ...p, nights: p.nights + 1, rooms: p.rooms + n.rooms, lastYearRooms: p.lastYearRooms + n.sameLeadRooms,
        revenue: p.revenue === null || n.revenue === null ? null : p.revenue + n.revenue,
        lastYearRevenue: p.lastYearRevenue === null || n.sameLeadRevenue === null ? null : p.lastYearRevenue + n.sameLeadRevenue,
      };
    }
    if (n.rooms !== null) { out.onTheBooks.rooms += n.rooms; out.onTheBooks.revenue += n.revenue ?? 0; }
    if (n.p50 === null || n.forecastRevenue === null) { forecastMissing++; continue; }
    out.toCome.rooms += n.p50 - (n.rooms ?? 0); out.toCome.revenue += n.forecastRevenue - (n.revenue ?? 0);
    rooms += n.p50; revenue += n.forecastRevenue; out.knownNights++;
    const s = shockedNight(n, shock); cRooms += s.rooms; cRevenue += s.revenue ?? 0;
    const low = Math.max(0, n.p50 - (n.p10 ?? n.p50)), high = Math.max(0, (n.p90 ?? n.p50) - n.p50), adr = n.forecastAdr ?? 0;
    const x = out.spread;
    x.lowSum += low; x.lowSq += low ** 2; x.highSum += high; x.highSq += high ** 2;
    x.lowRevSum += low * adr; x.lowRevSq += (low * adr) ** 2; x.highRevSum += high * adr; x.highRevSq += (high * adr) ** 2;
  }
  out.complete = out.knownNights === total;
  out.capacity = capacityKnown && out.complete ? capacity : null;
  for (const t of [out.realised, out.onTheBooks, out.toCome]) { t.rooms = round2(t.rooms); t.revenue = round2(t.revenue); }
  const any = out.knownNights > 0;
  out.landing = performance(rooms, any ? revenue : null, out.capacity);
  out.custom = performance(cRooms, any ? cRevenue : null, out.capacity);
  if (pace) out.pace = { ...pace, futureNights, revenue: pace.revenue === null ? null : round2(pace.revenue), lastYearRevenue: pace.lastYearRevenue === null ? null : round2(pace.lastYearRevenue) };
  if (pastMissing) out.missing.push(`${pastMissing} nuit(s) passée(s) sans réalisé importé`);
  if (forecastMissing) out.missing.push(`${forecastMissing} nuit(s) future(s) sans prévision`);
  return out;
}

/** Somme de plusieurs mois ; complète seulement si chaque mois l'est. */
export function sumLandings(items: Landing[]) {
  const add = (f: (l: Landing) => number | null) => items.reduce((s: number | null, l) => { const v = f(l); return s === null || v === null ? null : s + v; }, 0);
  const complete = items.length > 0 && items.every((l) => l.complete);
  const capacity = complete ? add((l) => l.capacity) : null;
  const spread = { lowSum: 0, lowSq: 0, highSum: 0, highSq: 0, lowRevSum: 0, lowRevSq: 0, highRevSum: 0, highRevSq: 0 } as Landing["spread"];
  for (const l of items) for (const k of Object.keys(spread) as Array<keyof typeof spread>) spread[k] += l.spread[k];
  const totals = (f: (l: Landing) => Totals): Totals => ({ rooms: round2(items.reduce((s, l) => s + f(l).rooms, 0)), revenue: round2(items.reduce((s, l) => s + f(l).revenue, 0)) });
  const known = items.filter((l) => l.knownNights > 0);
  const sum = (f: (l: Landing) => Performance) => performance(known.reduce((s, l) => s + f(l).rooms, 0), known.length ? known.reduce((s, l) => s + (f(l).revenue ?? 0), 0) : null, capacity);
  return {
    complete, knownNights: items.reduce((s, l) => s + l.knownNights, 0), nights: items.reduce((s, l) => s + l.nights, 0), capacity,
    realised: totals((l) => l.realised), onTheBooks: totals((l) => l.onTheBooks), toCome: totals((l) => l.toCome),
    landing: sum((l) => l.landing), custom: sum((l) => l.custom), spread,
  };
}

/**
 * Intervalle à 80 % d'un TOTAL de nuits. Additionner les P10 suppose que toutes les nuits sont
 * mauvaises en même temps (corrélation 1) et noircit le tableau. On suppose ici une corrélation
 * `rho` identique entre toutes les paires de nuits : l'écart du total vaut
 * √( (1−ρ)·Σe² + ρ·(Σe)² ), où e est l'écart de chaque nuit à sa médiane.
 * ρ = 1 redonne la somme des P10 ; ρ = 0 suppose des nuits indépendantes.
 */
export function totalDeviation(sum: number, sumSq: number, rho: number): number {
  const r = Math.min(1, Math.max(0, rho));
  return Math.sqrt((1 - r) * sumSq + r * sum ** 2);
}
export function scenarioTotals(central: Performance, spread: Landing["spread"], rho: number) {
  const at = (sign: -1 | 1): Performance => {
    const [r, r2, v, v2] = sign < 0 ? [spread.lowSum, spread.lowSq, spread.lowRevSum, spread.lowRevSq] : [spread.highSum, spread.highSq, spread.highRevSum, spread.highRevSq];
    return performance(Math.max(0, central.rooms + sign * totalDeviation(r, r2, rho)),
      central.revenue === null ? null : Math.max(0, central.revenue + sign * totalDeviation(v, v2, rho)), central.capacity);
  };
  return { pessimistic: at(-1), central, optimistic: at(1) };
}

// ---------------------------------------------------------------------------
// Écarts
// ---------------------------------------------------------------------------
export type Variance = {
  rooms: number; revenue: number; revenuePct: number | null; adrPct: number | null; occupancyPoints: number | null;
  /** volume + price = revenue, au centime près, par construction. */
  volumeEffect: number; priceEffect: number;
  /** occupancy + capacity = volume ; null si une capacité est inconnue. */
  occupancyEffect: number | null; capacityEffect: number | null;
};
/** Volume = (nuitées − référence) × prix de référence ; prix = le reste, soit (prix − référence) × nuitées. */
export function decomposeVariance(actual: { rooms: number; revenue: number; capacity?: number | null }, reference: { rooms: number; revenue: number; capacity?: number | null }): Variance {
  const revenue = round2(actual.revenue - reference.revenue);
  const adrRef = calculateAdr(reference.revenue, reference.rooms);
  const adr = calculateAdr(actual.revenue, actual.rooms);
  // Référence sans nuitée : aucun prix de référence, tout l'écart est du volume.
  const volumeEffect = adrRef === null || actual.rooms === 0 ? revenue : round2((actual.rooms - reference.rooms) * adrRef);
  const c1 = actual.capacity ?? null, c0 = reference.capacity ?? null;
  const capacityEffect = c1 === null || c0 === null || c0 <= 0 || adrRef === null ? null : round2((c1 - c0) * (reference.rooms / c0) * adrRef);
  return {
    rooms: round2(actual.rooms - reference.rooms), revenue, revenuePct: calculateVariationPct(actual.revenue, reference.revenue), adrPct: calculateVariationPct(adr, adrRef),
    occupancyPoints: c1 === null || c0 === null ? null : calculateVariationPoints(calculateOccupancyPct(actual.rooms, c1), calculateOccupancyPct(reference.rooms, c0)),
    volumeEffect, priceEffect: round2(revenue - volumeEffect),
    capacityEffect, occupancyEffect: capacityEffect === null ? null : round2(volumeEffect - capacityEffect),
  };
}
/** Écart d'une période = somme des écarts mensuels : l'effet de calendrier entre mois n'est pas masqué. */
export function sumVariances(items: Variance[], actual: { rooms: number; revenue: number; capacity?: number | null }, reference: { rooms: number; revenue: number; capacity?: number | null }): Variance {
  const add = (f: (v: Variance) => number | null) => items.reduce((s: number | null, v) => { const x = f(v); return s === null || x === null ? null : round2(s + x); }, 0);
  const total = decomposeVariance(actual, reference);
  const volumeEffect = add((v) => v.volumeEffect) as number;
  return { ...total, volumeEffect, priceEffect: round2(total.revenue - volumeEffect), capacityEffect: add((v) => v.capacityEffect), occupancyEffect: add((v) => v.occupancyEffect) };
}
