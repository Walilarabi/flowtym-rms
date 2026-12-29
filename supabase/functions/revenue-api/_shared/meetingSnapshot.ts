/** Ordre du jour d'un Revenue Meeting : photo figée des chiffres, pure et déterministe. */
import { calculateAdr, calculateOccupancyPct, calculateRevpar, calculateVariationPct, calculateVariationPoints } from "./kpi.ts";
import { shiftDate } from "./demandForecast.ts";

export type MeetingCadence = "daily" | "weekly" | "monthly";
export type PeriodDef = { key: string; label: string; from: string; to: string };
export type SnapshotNight = {
  date: string; past: boolean; capacity: number | null; rooms: number | null; revenue: number | null; pickup1: number | null; pickup7: number | null;
  lastYear: { rooms: number; revenue: number | null; capacity: number } | null; lastYearSameLead: { rooms: number; revenue: number | null } | null;
};
export type PeriodFigures = PeriodDef & {
  nature: "observed" | "on_the_books" | "mixed"; nights: number; knownNights: number;
  rooms: number | null; revenue: number | null; occupancyPct: number | null; adr: number | null; revpar: number | null;
  pickup1: number | null; pickup7: number | null;
  /** Passé : réalisé N-1. Avenir : carnet N-1 à la même date de réservation. Mêmes nuits des deux côtés. */
  comparison: { nights: number; rooms: number; occupancyPct: number | null; revenue: number | null; occupancyPoints: number | null; roomsPct: number | null; revenuePct: number | null } | null;
  reason: string | null;
};

const monthStart = (d: string) => d.slice(0, 8) + "01";
const nextMonth = (d: string) => monthStart(shiftDate(monthStart(d), 32));
const monthLabel = (d: string) => new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

export function meetingPeriods(cadence: MeetingCadence, date: string): PeriodDef[] {
  const month = (start: string): PeriodDef => ({ key: `month:${start}`, label: monthLabel(start), from: start, to: shiftDate(nextMonth(start), -1) });
  const m0 = monthStart(date), m1 = nextMonth(m0), m2 = nextMonth(m1), m3 = nextMonth(m2);
  if (cadence === "daily") return [
    { key: "yesterday", label: "Hier", from: shiftDate(date, -1), to: shiftDate(date, -1) }, { key: "today", label: "Ce soir", from: date, to: date },
    { key: "next7", label: "7 prochaines nuits", from: date, to: shiftDate(date, 6) }, { key: "next30", label: "30 prochaines nuits", from: date, to: shiftDate(date, 29) }];
  if (cadence === "weekly") return [
    { key: "last7", label: "7 dernières nuits", from: shiftDate(date, -7), to: shiftDate(date, -1) }, { key: "next7", label: "7 prochaines nuits", from: date, to: shiftDate(date, 6) },
    { key: "next30", label: "30 prochaines nuits", from: date, to: shiftDate(date, 29) }, month(m0), month(m1), month(m2)];
  return [month(monthStart(shiftDate(m0, -1))), month(m0), month(m1), month(m2), month(m3)];
}

const total = <T>(rows: T[], f: (r: T) => number | null): number | null => {
  let s = 0;
  for (const r of rows) { const v = f(r); if (v === null) return null; s += v; }
  return rows.length ? s : null;
};
/** Occupation d'un total ; une surcapacité est bornée à 100 %. */
const occupancy = (rooms: number | null, capacity: number | null) => rooms === null || capacity === null ? null : calculateOccupancyPct(Math.min(rooms, capacity), capacity);

export function periodFigures(def: PeriodDef, all: SnapshotNight[]): PeriodFigures {
  const nights = all.filter((n) => n.date >= def.from && n.date <= def.to), known = nights.filter((n) => n.rooms !== null && n.capacity !== null);
  const expected = Math.round((Date.parse(def.to) - Date.parse(def.from)) / 86_400_000) + 1;
  const complete = known.length === expected;
  // Un total incomplet n'est pas un total : indisponible plutôt que sous-estimé.
  const rooms = complete ? total(known, (n) => n.rooms) : null, capacity = complete ? total(known, (n) => n.capacity) : null, revenue = complete ? total(known, (n) => n.revenue) : null;
  const pairs = known.flatMap((n) => {
    const ref = n.past ? n.lastYear : n.lastYearSameLead;
    return ref && n.lastYear ? [{ rooms: n.rooms as number, capacity: n.capacity as number, revenue: n.revenue, refRooms: ref.rooms, refCapacity: n.lastYear.capacity, refRevenue: ref.revenue }] : [];
  });
  const past = nights.filter((n) => n.past).length, future = nights.filter((n) => !n.past);
  const c = pairs.length ? {
    cur: total(pairs, (p) => p.rooms) as number, ref: total(pairs, (p) => p.refRooms) as number, curRev: total(pairs, (p) => p.revenue), refRev: total(pairs, (p) => p.refRevenue),
    curOcc: occupancy(total(pairs, (p) => p.rooms), total(pairs, (p) => p.capacity)), refOcc: occupancy(total(pairs, (p) => p.refRooms), total(pairs, (p) => p.refCapacity)) } : null;
  return {
    ...def, nature: past === nights.length ? "observed" : past === 0 ? "on_the_books" : "mixed", nights: expected, knownNights: known.length,
    rooms, revenue, occupancyPct: occupancy(rooms, capacity), adr: revenue === null || rooms === null ? null : calculateAdr(revenue, rooms),
    revpar: revenue === null || capacity === null ? null : calculateRevpar(revenue, capacity),
    pickup1: complete && future.length ? total(future, (n) => n.pickup1) : null, pickup7: complete && future.length ? total(future, (n) => n.pickup7) : null,
    comparison: c ? { nights: pairs.length, rooms: c.ref, occupancyPct: c.refOcc, revenue: c.refRev, occupancyPoints: calculateVariationPoints(c.curOcc, c.refOcc),
      roomsPct: calculateVariationPct(c.cur, c.ref), revenuePct: calculateVariationPct(c.curRev, c.refRev) } : null,
    reason: complete ? null : `${expected - known.length} nuit(s) sur ${expected} sans donnée`,
  };
}

export type MeetingSnapshot = {
  schema: 1; cadence: MeetingCadence; meetingDate: string; preparedAt: string; currency: string;
  sources: { reservations: string | null; reservationsAsOf: string | null; historyAsOf: string | null };
  periods: PeriodFigures[];
  budget: Array<{ month: string; label: string; target: number; landing: number | null; gapPct: number | null; reason: string | null }>;
  alerts: { evaluatedAt: string | null; total: number; items: Array<{ id: string; priority: string; score: number; title: string; summary: string; suggestedAction: string }> };
  recommendations: { pending: number; changes: number; items: Array<{ id: string; stayDate: string; roomType: string; current: number | null; suggested: number | null; deltaPct: number | null; confidence: number | null }> };
  events: Array<{ title: string; from: string; to: string; score: number | null }>;
  followUp: Array<{ id: string; title: string; owner: string | null; dueDate: string | null; status: string; late: boolean; meetingTitle: string }>;
  unavailable: Array<{ field: string; reason: string }>;
};
export function buildMeetingSnapshot(input: Omit<MeetingSnapshot, "schema" | "periods" | "budget"> & {
  nights: SnapshotNight[]; budget: Array<{ month: string; label: string; target: number; landing: number | null; reason: string | null }>;
}): MeetingSnapshot {
  const { nights, budget, ...rest } = input;
  return { schema: 1, ...rest, periods: meetingPeriods(input.cadence, input.meetingDate).map((p) => periodFigures(p, nights)),
    budget: budget.map((b) => ({ ...b, gapPct: calculateVariationPct(b.landing, b.target) })) };
}
