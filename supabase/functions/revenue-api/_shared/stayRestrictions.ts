/**
 * Restrictions de séjour : évaluation d'un séjour complet (arrivée, durée), nuits invendables,
 * compression, propositions et simulation sur les séjours réellement réservés. Pur, sans horloge.
 *
 * Portée de chaque restriction (docs/BUSINESS_RULES.md §1) :
 * - durée minimale à l'arrivée, durée maximale, fermé à l'arrivée : lues à la DATE D'ARRIVÉE ;
 * - durée minimale sur séjour, fermé à la vente : lues sur CHAQUE NUIT passée ;
 * - fermé au départ : lu à la DATE DE DÉPART, qui n'est pas une nuit du séjour.
 */
import { daysBetween, shiftDate } from "./demandForecast.ts";

export type RestrictionRule = {
  id: string; source: "calendar" | "rule";
  dateFrom: string; dateTo: string;
  /** 0 = dimanche … 6 = samedi ; null = tous. */
  weekdays: number[] | null;
  /** null = toutes les typologies, tous les plans, tous les canaux. */
  roomTypeId: string | null; ratePlanId: string | null; channel: string | null;
  minStayArrival: number | null; minStayThrough: number | null; maxStay: number | null;
  closedToArrival: boolean; closedToDeparture: boolean; stopSell: boolean;
};
export type StayContext = { roomTypeId: string | null; ratePlanId: string | null; channel: string | null };
export type Stay = StayContext & { arrival: string; nights: number };
export type ViolationCode = "stop_sell" | "closed_to_arrival" | "closed_to_departure" | "min_stay_arrival" | "min_stay_through" | "max_stay";
export type Violation = { code: ViolationCode; date: string; ruleId: string; limit: number | null; message: string };
export type DayRestrictions = {
  minStayArrival: number | null; minStayThrough: number | null; maxStay: number | null;
  closedToArrival: boolean; closedToDeparture: boolean; stopSell: boolean; ruleIds: string[];
};
export type StayDecision = { sellable: boolean; violations: Violation[] };

const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const same = (a: string | null, b: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
const frDate = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** Index par date : le coût d'une évaluation ne dépend plus du nombre total de règles. */
export function indexRules(rules: RestrictionRule[]) {
  const byDate = new Map<string, RestrictionRule[]>();
  const wide: RestrictionRule[] = [];
  for (const r of rules) {
    if (r.dateFrom !== r.dateTo) { wide.push(r); continue; }
    const l = byDate.get(r.dateFrom); if (l) l.push(r); else byDate.set(r.dateFrom, [r]);
  }
  return (date: string, ctx: StayContext): RestrictionRule[] => [...(byDate.get(date) ?? []), ...wide].filter((r) =>
    r.dateFrom <= date && date <= r.dateTo && (r.weekdays === null || r.weekdays.includes(weekday(date))) &&
    (r.roomTypeId === null || r.roomTypeId === ctx.roomTypeId) && (r.ratePlanId === null || r.ratePlanId === ctx.ratePlanId) &&
    (r.channel === null || same(r.channel, ctx.channel)));
}
export type RuleIndex = ReturnType<typeof indexRules>;

export function evaluateStay(stay: Stay, index: RuleIndex): StayDecision {
  if (!Number.isInteger(stay.nights) || stay.nights < 1) throw new Error("Durée de séjour entière et positive requise");
  const v: Violation[] = [];
  const add = (code: ViolationCode, date: string, r: RestrictionRule, limit: number | null, message: string) => v.push({ code, date, ruleId: r.id, limit, message });
  for (const r of index(stay.arrival, stay)) {
    if (r.closedToArrival) add("closed_to_arrival", stay.arrival, r, null, `Arrivée fermée le ${frDate(stay.arrival)}`);
    if (r.minStayArrival !== null && stay.nights < r.minStayArrival) add("min_stay_arrival", stay.arrival, r, r.minStayArrival, `Arrivée le ${frDate(stay.arrival)} : ${r.minStayArrival} nuits minimum`);
    if (r.maxStay !== null && stay.nights > r.maxStay) add("max_stay", stay.arrival, r, r.maxStay, `Arrivée le ${frDate(stay.arrival)} : ${r.maxStay} nuit(s) maximum`);
  }
  for (let i = 0; i < stay.nights; i++) {
    const night = shiftDate(stay.arrival, i);
    for (const r of index(night, stay)) {
      if (r.stopSell) add("stop_sell", night, r, null, `Nuit du ${frDate(night)} fermée à la vente`);
      if (r.minStayThrough !== null && stay.nights < r.minStayThrough) add("min_stay_through", night, r, r.minStayThrough, `Tout séjour couvrant le ${frDate(night)} : ${r.minStayThrough} nuits minimum`);
    }
  }
  const departure = shiftDate(stay.arrival, stay.nights);
  for (const r of index(departure, stay)) if (r.closedToDeparture) add("closed_to_departure", departure, r, null, `Départ fermé le ${frDate(departure)}`);
  return { sellable: v.length === 0, violations: v };
}

export function dayRestrictions(date: string, ctx: StayContext, index: RuleIndex): DayRestrictions {
  const rules = index(date, ctx);
  const max = (f: (r: RestrictionRule) => number | null) => rules.reduce<number | null>((m, r) => f(r) === null ? m : Math.max(m ?? 0, f(r) as number), null);
  const active = rules.filter((r) => r.minStayArrival !== null || r.minStayThrough !== null || r.maxStay !== null || r.closedToArrival || r.closedToDeparture || r.stopSell);
  return {
    minStayArrival: max((r) => r.minStayArrival), minStayThrough: max((r) => r.minStayThrough),
    maxStay: rules.reduce<number | null>((m, r) => r.maxStay === null ? m : Math.min(m ?? Infinity, r.maxStay), null),
    closedToArrival: rules.some((r) => r.closedToArrival), closedToDeparture: rules.some((r) => r.closedToDeparture), stopSell: rules.some((r) => r.stopSell),
    ruleIds: active.map((r) => r.id),
  };
}

// ------------------------------------------------------------------ nuits orphelines

export type StrandedNight = { date: string; gapFrom: string; gapNights: number; cause: "restrictions" | "gap"; shortestNeeded: number | null; ruleIds: string[] };
/**
 * Nuits encore libres qu'aucun séjour ne peut acheter (cause « restrictions »), et trous d'une ou
 * deux nuits entre deux nuits complètes (« gap »), difficiles à remplir même sans restriction.
 * `remaining` absent pour une date = inconnu : la date est supposée libre, elle n'accuse personne.
 */
export function findStrandedNights(input: { from: string; to: string; remaining: Map<string, number>; ctx: StayContext; index: RuleIndex; maxLos?: number }): StrandedNight[] {
  const maxLos = input.maxLos ?? 14;
  const free = (d: string) => (input.remaining.get(d) ?? 1) > 0;
  const covered = new Set<string>();
  for (let arrival = shiftDate(input.from, 1 - maxLos); arrival <= input.to; arrival = shiftDate(arrival, 1)) {
    for (let los = 1; los <= maxLos && free(shiftDate(arrival, los - 1)); los++) {
      if (evaluateStay({ ...input.ctx, arrival, nights: los }, input.index).sellable) for (let i = 0; i < los; i++) covered.add(shiftDate(arrival, i));
    }
  }
  const out: StrandedNight[] = [];
  for (let d = input.from; d <= input.to; d = shiftDate(d, 1)) {
    if (!input.remaining.has(d) || !free(d)) continue;
    let gapFrom = d, end = d;
    while (daysBetween(gapFrom, d) < maxLos && free(shiftDate(gapFrom, -1))) gapFrom = shiftDate(gapFrom, -1);
    while (daysBetween(d, end) < maxLos && free(shiftDate(end, 1))) end = shiftDate(end, 1);
    const gapNights = daysBetween(gapFrom, end) + 1, day = dayRestrictions(d, input.ctx, input.index);
    const base = { date: d, gapFrom, gapNights, shortestNeeded: Math.max(day.minStayArrival ?? 1, day.minStayThrough ?? 1), ruleIds: day.ruleIds };
    // Une fermeture à la vente est voulue : la nuit n'est pas « orpheline ».
    if (!covered.has(d)) { if (!day.stopSell) out.push({ ...base, cause: "restrictions" }); }
    else if (gapNights <= 2 && input.remaining.has(shiftDate(gapFrom, -1)) && input.remaining.has(shiftDate(end, 1))) out.push({ ...base, cause: "gap" });
  }
  return out;
}

// ------------------------------------------------------------------ compression et propositions

export type DemandNight = { date: string; capacity: number | null; booked: number | null; p50: number | null; unconstrained: number | null };
export type Pressure = "compression" | "tight" | "normal" | "low" | "unknown";
/** Seuils de pression, en part de la capacité (demande non contrainte prévue). */
export const PRESSURE = { compression: 0.95, tight: 0.85, low: 0.6 } as const;
export function pressureOf(n: DemandNight | undefined): Pressure {
  if (!n || !n.capacity || n.unconstrained === null) return "unknown";
  const load = n.unconstrained / n.capacity;
  return load >= PRESSURE.compression ? "compression" : load >= PRESSURE.tight ? "tight" : load < PRESSURE.low ? "low" : "normal";
}
export type RestrictionDraft = Omit<RestrictionRule, "id" | "source"> & {
  label: string; origin: "compression" | "orphan_night" | "late_cancellation" | "room_protection" | "manual"; reason: string; reviewDate: string;
};
export type RestrictionSuggestion =
  | { action: "create"; key: string; draft: RestrictionDraft }
  | { action: "lift"; key: string; ruleId: string; reason: string }
  | { action: "review_calendar"; key: string; dates: string[]; reason: string };

/** Réexamen au tiers du délai restant, entre 1 et 14 jours, jamais après la période. */
export const reviewDateFor = (today: string, from: string, to: string) => {
  const d = shiftDate(today, Math.min(14, Math.max(1, Math.floor(daysBetween(today, from) / 3))));
  return d > to ? to : d;
};
const EMPTY = { weekdays: null, roomTypeId: null, ratePlanId: null, channel: null, minStayArrival: null, minStayThrough: null, maxStay: null, closedToArrival: false, closedToDeparture: false, stopSell: false };

export function suggestRestrictions(input: { nights: DemandNight[]; rules: RestrictionRule[]; ctx: StayContext; today: string; stranded: StrandedNight[] }): RestrictionSuggestion[] {
  const { nights, today } = input, index = indexRules(input.rules);
  const out: RestrictionSuggestion[] = [];
  const pressure = nights.map(pressureOf), weak = (i: number) => pressure[i] === "normal" || pressure[i] === "low";
  const pct = (n: DemandNight) => Math.round(100 * (n.unconstrained as number) / (n.capacity as number));
  for (let i = 0; i < nights.length; i++) {
    if (pressure[i] !== "compression") continue;
    let j = i;
    while (pressure[j + 1] === "compression") j++;
    const length = j - i + 1, from = nights[i].date, to = nights[j].date;
    const next = weak(j + 1), prev = weak(i - 1);
    const already = nights.slice(i, j + 1).every((n) => { const d = dayRestrictions(n.date, input.ctx, index); return Math.max(d.minStayArrival ?? 1, d.minStayThrough ?? 1) > 1 || d.stopSell || d.closedToArrival; });
    // Nuits déjà complètes : plus rien à orienter.
    const sellable = nights.slice(i, j + 1).some((n) => n.booked === null || n.booked < (n.capacity as number));
    if (length <= 2 && (next || prev) && !already && sellable) {
      const min = next ? length + 1 : 2;
      out.push({ action: "create", key: `compression:${from}:${to}`, draft: {
        ...EMPTY, dateFrom: from, dateTo: to, ...(next ? { minStayArrival: min } : { minStayThrough: min }),
        label: next ? `${min} nuits minimum à l'arrivée` : `${min} nuits minimum sur séjour`, origin: "compression", reviewDate: reviewDateFor(today, from, to),
        reason: `Demande prévue à ${nights.slice(i, j + 1).map(pct).join(" et ")} % de la capacité, nuit ${next ? "suivante" : "précédente"} à ${pct(nights[next ? j + 1 : i - 1])} % : une durée minimale oriente les séjours courts vers la nuit d'épaule.`,
      } });
    }
    i = j;
  }
  // Une restriction sans compression se lève.
  const byDate = new Map(nights.map((n) => [n.date, n]));
  for (const r of input.rules.filter((r) => r.source === "rule" && r.channel === null)) {
    const own = nights.filter((n) => r.dateFrom <= n.date && n.date <= r.dateTo && (r.weekdays === null || r.weekdays.includes(weekday(n.date))));
    const p = own.map(pressureOf);
    if (own.length && !p.includes("unknown") && !p.includes("compression") && !p.includes("tight")) {
      out.push({ action: "lift", key: `lift:${r.id}`, ruleId: r.id, reason: `Plus aucune nuit sous tension sur la période : demande prévue à ${Math.max(...own.map(pct))} % de la capacité au plus.` });
    }
  }
  const quiet = nights.filter((n) => {
    if (pressureOf(n) !== "low") return false;
    const rules = index(n.date, input.ctx).filter((r) => r.source === "calendar");
    return rules.some((r) => (r.minStayArrival ?? 1) > 1 || r.closedToArrival || r.closedToDeparture || r.stopSell);
  });
  if (quiet.length) out.push({ action: "review_calendar", key: "calendar:low", dates: quiet.map((n) => n.date), reason: `${quiet.length} nuit(s) à demande faible portent une restriction dans le calendrier tarifaire.` });
  const orphan = input.stranded.filter((s) => s.cause === "restrictions" && byDate.has(s.date));
  if (orphan.length) out.push({ action: "review_calendar", key: "calendar:orphan", dates: orphan.map((s) => s.date), reason: `${orphan.length} nuit(s) libres qu'aucun séjour ne peut acheter : la durée exigée dépasse le trou disponible ou les arrivées et départs sont fermés.` });
  return out;
}

// ------------------------------------------------------------------ simulation sur les séjours réels

export type ObservedStay = Stay & { rooms: number; /** Revenu hébergement par chambre et par nuit. null = inconnu. */ nightlyRevenue: number | null };
export type ComparableStays = { stays: ObservedStay[]; weeks: number; sourceFrom: string | null; sourceTo: string | null };
/**
 * Séjours de l'an passé ramenés aux dates étudiées, même jour de semaine (364 jours), élargis à
 * ±3 semaines quand elles sont observées. Chaque semaine compte comme une réalisation possible.
 */
export function comparableStays(stays: ObservedStay[], from: string, to: string, today: string): ComparableStays {
  if (!stays.length) return { stays: [], weeks: 0, sourceFrom: null, sourceTo: null };
  const first = stays.reduce((m, s) => s.arrival < m ? s.arrival : m, stays[0].arrival);
  const out: ObservedStay[] = [], used: string[] = [];
  for (let w = -3; w <= 3; w++) {
    const back = 364 + 7 * w, a = shiftDate(from, -back), b = shiftDate(to, -back);
    if (a < first || b >= today) continue;
    used.push(a, b);
    for (const s of stays) if (s.arrival <= b && shiftDate(s.arrival, s.nights) > a) out.push({ ...s, arrival: shiftDate(s.arrival, back) });
  }
  used.sort();
  return { stays: out, weeks: used.length / 2, sourceFrom: used[0] ?? null, sourceTo: used[used.length - 1] ?? null };
}

export type RestrictionSimulation = {
  nature: "hypothesis";
  /** Séjours réellement observés dans l'échantillon (avant moyenne par semaine). */
  sample: number; weeks: number; conclusive: boolean;
  /** Tous les chiffres suivants sont des moyennes par semaine comparable. */
  requests: number; refusedStays: number; keptStays: number; refusedNights: number; keptNights: number;
  refusedNightsOnTight: number; refusedNightsOnShoulder: number;
  netRevenue: { refused: number | null; low: number | null; high: number | null; revenueUnknownStays: number };
  byLos: Array<{ nights: number; requests: number; refused: number }>;
  notes: string[];
};
export const MIN_SIMULATION_SAMPLE = 30;

export function simulateRestriction(input: {
  comparable: ComparableStays; baseline: RestrictionRule[]; candidate: RestrictionRule[]; nights: DemandNight[]; commissionPct: number | null;
}): RestrictionSimulation {
  const before = indexRules(input.baseline), after = indexRules([...input.baseline, ...input.candidate]);
  const { stays, weeks } = input.comparable, per = (n: number) => weeks ? Math.round(n / weeks * 100) / 100 : 0;
  const net = input.commissionPct === null ? null : 1 - input.commissionPct / 100;
  const pressure = new Map(input.nights.map((n) => [n.date, pressureOf(n)]));
  const freed = new Map<string, { rooms: number; revenue: number }>(), byLos = new Map<number, { requests: number; refused: number }>();
  let sample = 0, refusedStays = 0, requests = 0, refusedNights = 0, keptNights = 0, tight = 0, shoulder = 0, refusedRevenue = 0, unknownRevenue = 0;
  for (const s of stays) {
    if (!evaluateStay(s, before).sellable) continue; // déjà refusé aujourd'hui : pas un effet de la proposition
    sample++; requests += s.rooms;
    const refused = !evaluateStay(s, after).sellable;
    const l = byLos.get(s.nights) ?? { requests: 0, refused: 0 };
    l.requests += s.rooms; if (refused) l.refused += s.rooms; byLos.set(s.nights, l);
    if (!refused) { keptNights += s.rooms * s.nights; continue; }
    refusedStays += s.rooms; refusedNights += s.rooms * s.nights;
    if (s.nightlyRevenue === null) unknownRevenue++;
    for (let i = 0; i < s.nights; i++) {
      const d = shiftDate(s.arrival, i), p = pressure.get(d);
      if (p === "compression" || p === "tight") tight += s.rooms; else shoulder += s.rooms;
      const f = freed.get(d) ?? { rooms: 0, revenue: 0 };
      f.rooms += s.rooms; f.revenue += s.rooms * (s.nightlyRevenue ?? 0); freed.set(d, f);
      refusedRevenue += s.rooms * (s.nightlyRevenue ?? 0);
    }
  }
  // Récupération possible : seule la demande prévue au-delà de la capacité peut reprendre une chambre libérée.
  let recovered = 0;
  for (const n of input.nights) {
    const f = freed.get(n.date);
    if (!f || !f.rooms || n.unconstrained === null || n.capacity === null) continue;
    const excess = Math.max(0, n.unconstrained - n.capacity) * weeks;
    recovered += Math.min(f.rooms, excess) * f.revenue / f.rooms;
  }
  const money = (n: number) => net === null || unknownRevenue || !weeks ? null : per(n * net) + 0;
  return {
    nature: "hypothesis", sample, weeks, conclusive: sample >= MIN_SIMULATION_SAMPLE,
    requests: per(requests), refusedStays: per(refusedStays), keptStays: per(requests - refusedStays), refusedNights: per(refusedNights), keptNights: per(keptNights),
    refusedNightsOnTight: per(tight), refusedNightsOnShoulder: per(shoulder),
    netRevenue: { refused: money(refusedRevenue), low: money(-refusedRevenue), high: money(recovered - refusedRevenue), revenueUnknownStays: unknownRevenue },
    byLos: [...byLos].sort((a, b) => a[0] - b[0]).map(([nights, x]) => ({ nights, requests: per(x.requests), refused: per(x.refused) })),
    notes: [
      ...(weeks ? [] : ["Aucune période comparable de l'an passé dans les réservations importées : simulation impossible."]),
      ...(weeks && sample < MIN_SIMULATION_SAMPLE ? [`Échantillon de ${sample} séjour(s), moins de ${MIN_SIMULATION_SAMPLE} : non concluant.`] : []),
      ...(net === null ? ["Commission inconnue : revenu net indisponible."] : []),
      ...(unknownRevenue ? [`${unknownRevenue} séjour(s) sans montant : revenu net indisponible.`] : []),
      "Borne basse : aucun séjour refusé n'est remplacé ni allongé. Borne haute : les chambres libérées sont reprises par la demande prévue au-delà de la capacité, au même prix. L'allongement des séjours refusés n'est pas mesuré.",
    ],
  };
}
