/**
 * Position nuit par nuit de l'hôtel : LE socle commun du centre de commande, du budget, des
 * alertes, des groupes, de la prévision et de l'assistant. Un seul endroit lit et réconcilie
 * réalisé, carnet, remontée et N-1 ; aucun module ne refait ces lectures.
 */
import { readAllPages, truncatedReadMessage } from "../../_shared/pagedRead.ts";
import { loadDemandWindow } from "../../_shared/demandWindow.ts";
import { heldRooms } from "../../_shared/bookingScreening.ts";
import { summarizeRealisedHistory, summarizeReservationPerformance } from "../../_shared/importedData.ts";
import { summarizeExpectedOnTheBooks } from "../../_shared/expectedOnTheBooks.ts";
import { daysBetween, forecastDemand, shiftDate, type DemandForecast, type HistoryNight, type PickupObservation } from "../../_shared/demandForecast.ts";
import { hotelToday, ko, type HotelContext, type ModuleResult } from "../types.ts";

export type NightPosition = {
  date: string;
  past: boolean;
  /** Chambres vendables (hors service déduites). */
  capacity: number | null;
  /** Réalisé pour le passé, carnet pour l'avenir. null = inconnu. */
  rooms: number | null;
  /**
   * Chambres encore occupées par des réservations écartées de la demande (avenir). `rooms` ne les
   * compte pas : toute question d'inventaire (reste à vendre, surcapacité, groupe) doit les ajouter.
   */
  heldRooms: number;
  revenue: number | null;
  /** Revenu total et coût de distribution : réalisé importé seulement. */
  totalRevenue: number | null;
  distributionCost: number | null;
  /** Carnet attendu après annulations probables (avenir). */
  expectedRooms: number | null;
  /** Chambres nettes gagnées depuis 1, 7 et 30 jours. null si aucun export assez ancien. */
  pickup1: number | null; pickup7: number | null; pickup30: number | null;
  pickupRevenue7: number | null;
  /** N-1 au même jour de semaine (364 jours avant). */
  lastYear: { date: string; rooms: number; revenue: number | null; capacity: number } | null;
  /** N-1 à la même date de réservation (carnet au même délai), avenir seulement. */
  lastYearSameLead: { rooms: number; revenue: number | null; leadDays: number } | null;
};
export type NightlyPosition = {
  from: string; to: string; today: string;
  nights: NightPosition[];
  sources: { reservations: string | null; reservationsStatus: string; reservationsAsOf: string | null; historyAsOf: string | null };
  unavailable: Array<{ field: string; reason: string }>;
};

const HISTORY_COLUMNS = "id,stay_date,total_marketable_rooms,available_rooms,out_of_order_rooms,rooms_sold,accommodation_revenue,total_revenue,distribution_cost,source_status,updated_at";
const num = (v: unknown): number | null => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
class ReadError extends Error {}

export async function configuredReservationSource(ctx: Pick<HotelContext, "supabase" | "hotel">): Promise<string | null> {
  const { data } = await ctx.supabase.from("hotel_parameters_profiles").select("demand_thresholds").eq("hotel_id", ctx.hotel.id).maybeSingle();
  const v = data?.demand_thresholds?.pricing_v1?.reservation_reference_source_system;
  return typeof v === "string" ? v : null;
}

// deno-lint-ignore no-explicit-any
async function read(label: string, build: () => any, maxRows: number): Promise<any[]> {
  const r = await readAllPages(build, { maxRows });
  if (r.status === "truncated") throw new ReadError(truncatedReadMessage(label, maxRows));
  if (r.status === "error") throw new ReadError(`Lecture impossible : ${label}`);
  return r.rows;
}

/** Nuits de `from` à `to` incluses (550 au plus). `withLastYear` lit aussi l'exercice précédent. */
export async function loadNightlyPosition(
  ctx: Pick<HotelContext, "supabase" | "hotel" | "now">, from: string, to: string,
  options: { withLastYear?: boolean; withExpected?: boolean } = {},
): Promise<{ ok: true; value: NightlyPosition } | { ok: false; result: ModuleResult }> {
  const { supabase, hotel } = ctx;
  if (from > to || daysBetween(from, to) > 549) return { ok: false, result: ko("Période invalide (550 nuits maximum)", 400) };
  const now = ctx.now(), asOf = now.toISOString(), today = hotelToday(now, hotel.timezone);
  const unavailable: NightlyPosition["unavailable"] = [];
  try {
    const wantLy = options.withLastYear !== false;
    const historyRows = (a: string, b: string) => a > b ? Promise.resolve([]) : read("Historique réalisé", () => supabase.from("hotel_historical_daily")
      .select(HISTORY_COLUMNS).eq("hotel_id", hotel.id).in("source_status", ["real", "imported"]).gte("stay_date", a).lte("stay_date", b).order("stay_date").order("id"), 5000);
    const lastPast = to < today ? to : shiftDate(today, -1);
    const futureFrom = from > today ? from : today;
    const reference = await configuredReservationSource(ctx);
    const [pastRows, lyRows, lySnapshots, overrides, load] = await Promise.all([
      historyRows(from, lastPast),
      wantLy ? historyRows(shiftDate(from, -364), shiftDate(to, -364)) : Promise.resolve([]),
      wantLy && futureFrom <= to ? read("Carnets N-1", () => supabase.from("hotel_historical_demand_snapshots")
        .select("id,arrival_date,days_before_arrival,rooms_booked_otb,booked_revenue").eq("hotel_id", hotel.id).in("source_status", ["real", "imported"])
        .gte("arrival_date", shiftDate(futureFrom, -364)).lte("arrival_date", shiftDate(to, -364)).order("arrival_date").order("id"), 60_000) : Promise.resolve([]),
      read("Inventaire", () => supabase.from("hotel_inventory_overrides").select("id,stay_date,out_of_order_rooms").eq("hotel_id", hotel.id)
        .gte("stay_date", from).lte("stay_date", to).order("stay_date").order("id"), 60_000),
      futureFrom <= to ? loadDemandWindow(supabase, hotel, { startDate: futureFrom, endDate: to, asOf, sinceIso: new Date(now.getTime() - 32 * 86_400_000).toISOString() }, reference) : Promise.resolve(null),
    ]);
    if (load && (load.status === "error" || load.status === "truncated")) throw new ReadError(load.error.message);

    const past = new Map(summarizeRealisedHistory(pastRows, { asOf: `${today}T00:00:00Z`, startDate: from, endDate: lastPast }).daily.map((d) => [d.stayDate, d]));
    const pastRaw = new Map(pastRows.map((r) => [r.stay_date, r]));
    const ly = wantLy ? new Map(summarizeRealisedHistory(lyRows, { asOf: `${today}T00:00:00Z`, startDate: shiftDate(from, -364), endDate: shiftDate(to, -364) }).daily.map((d) => [d.stayDate, d])) : new Map();
    // deno-lint-ignore no-explicit-any
    const snaps = new Map<string, any[]>();
    for (const s of lySnapshots) { const l = snaps.get(s.arrival_date); if (l) l.push(s); else snaps.set(s.arrival_date, [s]); }
    const ooo = new Map<string, number>();
    for (const o of overrides) ooo.set(o.stay_date, (ooo.get(o.stay_date) ?? 0) + (num(o.out_of_order_rooms) ?? 0));

    const events = load?.status === "ok" ? load.window.events : [];
    // deno-lint-ignore no-explicit-any
    const at = (iso: string) => summarizeReservationPerformance(events as any[], { asOf: iso, startDate: futureFrom, endDate: to, configuredReference: reference, hotelRoomCount: hotel.room_count, hotelCurrency: hotel.currency });
    const current = load ? at(asOf) : null;
    if (current && current.partial) unavailable.push({ field: "carnet", reason: "Aucune source de réservations complète (PMS) : importez l'export PMS et désignez la source de référence." });
    // Une remontée n'existe que si un export a réellement été observé à cette date (48 h de tolérance).
    const held = heldRooms(load?.status === "ok" ? load.window.screening.excluded : [], current?.referenceSource ?? null);
    if (load?.status === "ok") unavailable.push(...load.window.screening.unavailable);
    const observedAt = (load?.status === "ok" ? load.window.exports : []).filter((e) => e.sourceSystem === current?.referenceSource).map((e) => Date.parse(e.observedAt));
    const back = (days: number) => {
      const t = now.getTime() - days * 86_400_000;
      const seen = observedAt.filter((o) => o <= t);
      if (!current || current.partial || !seen.length || t - Math.max(...seen) > 48 * 3_600_000) return null;
      return new Map(at(new Date(t).toISOString()).daily.map((d) => [d.stayDate, d]));
    };
    const [b1, b7, b30] = [back(1), back(7), back(30)];
    for (const [k, v] of [["remontée 1 jour", b1], ["remontée 7 jours", b7], ["remontée 30 jours", b30]] as const) {
      if (load && !v) unavailable.push({ field: k, reason: "Aucun export PMS observé à cette date de comparaison." });
    }
    let expected = new Map<string, number>();
    if (options.withExpected && current?.referenceSource && futureFrom <= to) {
      const wide = await loadDemandWindow(supabase, hotel, { startDate: shiftDate(today, -365), endDate: to, asOf, sinceIso: asOf }, reference);
      if (wide.status === "ok") {
        // deno-lint-ignore no-explicit-any
        const x = summarizeExpectedOnTheBooks(wide.window.events as any[], { asOf, startDate: futureFrom, endDate: to, referenceSource: current.referenceSource });
        // deno-lint-ignore no-explicit-any
        expected = new Map(((x.result as any)?.nights ?? []).map((n: any) => [n.stayDate, n.expectedRoomsOtb]).filter((e: unknown[]) => typeof e[1] === "number"));
      }
    }
    const booked = new Map((current?.partial ? [] : current?.daily ?? []).map((d) => [d.stayDate, d]));
    const nights: NightPosition[] = [];
    for (let date = from; date <= to; date = shiftDate(date, 1)) {
      const isPast = date < today, p = past.get(date), raw = pastRaw.get(date), b = booked.get(date);
      const l = ly.get(shiftDate(date, -364));
      const lead = daysBetween(today, date);
      const near = isPast ? null : (snaps.get(shiftDate(date, -364)) ?? []).filter((s) => num(s.rooms_booked_otb) !== null)
        .map((s) => ({ s, gap: Math.abs(Number(s.days_before_arrival) - lead) }))
        .filter((x) => x.gap <= Math.max(2, lead * 0.15)).sort((x, y) => x.gap - y.gap)[0]?.s;
      const delta = (m: ReturnType<typeof back>, f: "roomNightsOtb" | "roomRevenueNet") => {
        const x = m?.get(date)?.[f], y = b?.[f];
        return x === null || x === undefined || y === null || y === undefined ? null : y - x;
      };
      nights.push({
        date, past: isPast,
        capacity: isPast ? p?.availableRoomNights ?? null : hotel.room_count === null ? null : Math.max(0, Number(hotel.room_count) - (ooo.get(date) ?? 0)),
        rooms: isPast ? p?.roomNightsSold ?? null : b?.roomNightsOtb ?? null,
        heldRooms: isPast ? 0 : held.get(date) ?? 0,
        revenue: isPast ? p?.roomRevenueNet ?? null : b?.roomRevenueNet ?? null,
        totalRevenue: isPast ? num(raw?.total_revenue) : null,
        distributionCost: isPast ? num(raw?.distribution_cost) : null,
        expectedRooms: isPast ? null : expected.get(date) ?? null,
        pickup1: delta(b1, "roomNightsOtb"), pickup7: delta(b7, "roomNightsOtb"), pickup30: delta(b30, "roomNightsOtb"), pickupRevenue7: delta(b7, "roomRevenueNet"),
        lastYear: l ? { date: l.stayDate, rooms: l.roomNightsSold, revenue: l.roomRevenueNet, capacity: l.availableRoomNights } : null,
        lastYearSameLead: near ? { rooms: Number(near.rooms_booked_otb), revenue: num(near.booked_revenue), leadDays: Number(near.days_before_arrival) } : null,
      });
    }
    const missing = nights.filter((n) => n.past && n.rooms === null).length;
    if (missing) unavailable.push({ field: "réalisé", reason: `${missing} nuit(s) passée(s) sans historique importé.` });
    // deno-lint-ignore no-explicit-any
    const newest = pastRows.reduce((m: string | null, r: any) => (!m || r.updated_at > m ? r.updated_at : m), null);
    return { ok: true, value: {
      from, to, today, nights, unavailable,
      sources: { reservations: current?.referenceSource ?? null, reservationsStatus: current?.referenceStatus ?? "not_requested",
        reservationsAsOf: observedAt.length ? new Date(Math.max(...observedAt)).toISOString() : null, historyAsOf: newest },
    } };
  } catch (e) {
    if (e instanceof ReadError) return { ok: false, result: ko(e.message, 413) };
    throw e;
  }
}

/** Prévision en direct pour une période future (366 nuits au plus). Même contrat pour tous les modules. */
export async function loadDemandForecast(
  ctx: Pick<HotelContext, "supabase" | "hotel" | "now">, from: string, to: string,
): Promise<{ ok: true; value: DemandForecast; position: NightlyPosition } | { ok: false; result: ModuleResult }> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const start = from < today ? today : from;
  const pos = await loadNightlyPosition(ctx, start, to, { withExpected: true });
  if (!pos.ok) return pos;
  try {
    const [rows, snaps] = await Promise.all([
      read("Historique réalisé", () => ctx.supabase.from("hotel_historical_daily").select(HISTORY_COLUMNS).eq("hotel_id", ctx.hotel.id)
        .in("source_status", ["real", "imported"]).gte("stay_date", shiftDate(today, -1100)).lt("stay_date", today).order("stay_date").order("id"), 5000),
      read("Carnets historiques", () => ctx.supabase.from("hotel_historical_demand_snapshots").select("id,arrival_date,days_before_arrival,rooms_booked_otb")
        .eq("hotel_id", ctx.hotel.id).in("source_status", ["real", "imported"]).gte("arrival_date", shiftDate(today, -400)).lt("arrival_date", today).order("arrival_date").order("id"), 60_000),
    ]);
    const history: HistoryNight[] = summarizeRealisedHistory(rows, { asOf: `${today}T00:00:00Z`, startDate: shiftDate(today, -1100), endDate: shiftDate(today, -1) })
      .daily.map((d) => ({ date: d.stayDate, sold: d.roomNightsSold, capacity: d.availableRoomNights, revenue: d.roomRevenueNet }));
    const pickup: PickupObservation[] = snaps.filter((s) => num(s.rooms_booked_otb) !== null).map((s) => ({ arrivalDate: s.arrival_date, leadDays: Number(s.days_before_arrival), rooms: Number(s.rooms_booked_otb) }));
    const nights = pos.value.nights;
    return { ok: true, position: pos.value, value: forecastDemand({
      originDate: today, from: start, to, history, pickup,
      capacityByDate: new Map(nights.filter((n) => n.capacity !== null).map((n) => [n.date, n.capacity as number])),
      onTheBooks: nights.filter((n) => n.rooms !== null).map((n) => ({ date: n.date, rooms: n.rooms as number, revenue: n.revenue, expectedRooms: n.expectedRooms })),
    }) };
  } catch (e) {
    if (e instanceof ReadError) return { ok: false, result: ko(e.message, 413) };
    throw e;
  }
}
