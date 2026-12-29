/** Lectures du centre de commande. Aucune formule ici : tout le calcul est dans _shared/commandCenter*.ts. */
import type { CommandNight, Period } from "../../_shared/commandCenter.ts";
import { dailyBook, lastYearCoverage, lastYearKeeper, matches, type BookFilter, type Commission } from "../../_shared/commandCenterBook.ts";
import { shiftDate } from "../../_shared/demandForecast.ts";
import { chooseReferenceSource, currentStates, type ReservationEventRow } from "../../_shared/importedData.ts";
import { loadDemandWindow } from "../../_shared/demandWindow.ts";
import { heldRooms } from "../../_shared/bookingScreening.ts";
import { hotelToday, ko, type HotelContext, type ModuleResult } from "../types.ts";
import { loadLandingNights } from "./budgetLanding.ts";
import { configuredReservationSource, loadNightlyPosition, type NightlyPosition } from "./nightly.ts";
import { LoadError, readRows } from "./operations.ts";

export type Unavailable = Array<{ field: string; reason: string }>;
export type NightLoad = { today: string; nights: CommandNight[]; sources: NightlyPosition["sources"]; modelVersion: string | null; unavailable: Unavailable; stage: "position" | "full" };
type Ctx = Pick<HotelContext, "supabase" | "hotel" | "now">;
const num = (v: unknown): number | null => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);

/** Hôtel entier. `withForecast` faux : carnet et N-1 seuls, pour un premier affichage rapide. */
export async function loadHotelNights(ctx: Ctx, period: Pick<Period, "from" | "to">, withForecast: boolean): Promise<{ ok: true; value: NightLoad } | { ok: false; result: ModuleResult }> {
  const { from, to } = period;
  if (!withForecast) {
    const r = await loadNightlyPosition(ctx, from, to);
    if (!r.ok) return r;
    return { ok: true, value: { today: r.value.today, sources: r.value.sources, modelVersion: null, unavailable: r.value.unavailable, stage: "position", nights: r.value.nights.map((n) => ({
      date: n.date, past: n.past, capacity: n.capacity, rooms: n.rooms, revenue: n.revenue, p10: null, p50: null, p90: null, forecastRevenue: null, forecastAdr: null,
      sameLeadRooms: n.lastYearSameLead?.rooms ?? null, sameLeadRevenue: n.lastYearSameLead?.revenue ?? null, expectedRooms: null, heldRooms: n.heldRooms, pickup1: n.pickup1, pickup7: n.pickup7, pickup30: n.pickup30, lastYear: n.lastYear,
    })) } };
  }
  const r = await loadLandingNights(ctx, from, to, { withLastYear: true });
  if (!r.ok) return r;
  const v = r.value;
  return { ok: true, value: { today: v.today, sources: v.sources, modelVersion: v.modelVersion, unavailable: v.unavailable, stage: "full",
    nights: v.nights.map((n, i) => { const p = v.positions[i]; return { ...n, expectedRooms: p.expectedRooms, heldRooms: p.heldRooms, pickup1: p.pickup1, pickup7: p.pickup7, pickup30: p.pickup30, lastYear: p.lastYear }; }) } };
}

export type Book = {
  today: string; nowMs: number; reference: string | null; reason: string | null; exportAt: string | null;
  states: ReservationEventRow[];
  /** Chambres tenues, nuit par nuit, par des réservations écartées de la demande. */
  held: (keep: (s: ReservationEventRow) => boolean) => Map<string, number>;
  /** État du carnet il y a n jours ; null si aucun export n'a été observé à cette date (48 h de tolérance, comme nightly.ts). */
  back: (days: number) => ReservationEventRow[] | null;
};
/** Réservations de la source de référence touchant la période, à l'état connu maintenant. */
export async function loadBook(ctx: Ctx, from: string, to: string): Promise<Book> {
  const now = ctx.now(), nowMs = now.getTime(), today = hotelToday(now, ctx.hotel.timezone);
  const configured = await configuredReservationSource(ctx);
  const load = await loadDemandWindow(ctx.supabase, ctx.hotel, { startDate: from, endDate: to, asOf: now.toISOString(), sinceIso: new Date(nowMs - 32 * 86_400_000).toISOString() }, configured);
  if (load.status === "error" || load.status === "truncated") throw new LoadError(load.error.message, 413);
  const excluded = load.status === "ok" ? load.window.screening.excluded : [];
  const { referenceSource } = chooseReferenceSource(load.window.events, now.toISOString(), configured);
  const events = load.window.events.filter((e) => e.source_system === referenceSource);
  const observed = load.window.exports.filter((e) => e.sourceSystem === referenceSource).map((e) => Date.parse(e.observedAt));
  const states = [...currentStates(events, nowMs).values()], byKey = new Map(states.map((s) => [s.reservation_key, s]));
  return {
    today, nowMs, reference: referenceSource, exportAt: observed.length ? new Date(Math.max(...observed)).toISOString() : null,
    reason: referenceSource ? null : "Aucune source de réservations complète (PMS) : importez l'export PMS et désignez la source de référence.",
    states,
    held: (keep) => heldRooms(excluded.filter((e) => { const s = byKey.get(e.reservationKey); return !!s && keep(s); }), referenceSource),
    back: (days) => {
      const t = nowMs - days * 86_400_000, seen = observed.filter((o) => o <= t);
      return !referenceSource || !seen.length || t - Math.max(...seen) > 48 * 3_600_000 ? null : [...currentStates(events, t).values()];
    },
  };
}

/** Réalisé importé, hôtel entier : sert à vérifier qu'un export de réservations est complet. */
export async function loadRealised(ctx: Ctx, from: string, to: string): Promise<Map<string, number | null>> {
  const rows = from > to ? [] : await readRows("Historique réalisé", () => ctx.supabase.from("hotel_historical_daily").select("id,stay_date,rooms_sold").eq("hotel_id", ctx.hotel.id)
    .in("source_status", ["real", "imported"]).gte("stay_date", from).lte("stay_date", to).order("stay_date").order("id"), 5000);
  return new Map(rows.map((r) => [r.stay_date, num(r.rooms_sold)]));
}
export async function lastYearCheck(ctx: Ctx, book: Book, from: string, to: string) {
  const a = shiftDate(from, -364), b = shiftDate(to, -364), end = b < book.today ? b : shiftDate(book.today, -1);
  if (a > end) return { ok: false, reason: "Aucune nuit N-1 déjà réalisée." };
  return lastYearCoverage(dailyBook(book.states, a, end, ctx.hotel.currency), await loadRealised(ctx, a, end));
}

/** Périmètre filtré : tout vient des réservations, la prévision et l'historique n'existent qu'à l'échelle de l'hôtel. */
export async function loadFilteredNights(ctx: Ctx, period: Period, filter: BookFilter): Promise<NightLoad> {
  const { from, to } = period, { hotel, supabase } = ctx, unavailable: Unavailable = [];
  const shareOnly = filter.segment !== null || filter.channel !== null;
  const [book, types, overrides] = await Promise.all([
    loadBook(ctx, shiftDate(from, -364), to),
    filter.roomTypeId ? readRows("Typologies", () => supabase.from("hotel_room_types").select("id,rooms_count").eq("hotel_id", hotel.id).eq("id", filter.roomTypeId).order("id"), 10) : [],
    filter.roomTypeId ? readRows("Inventaire", () => supabase.from("hotel_inventory_overrides").select("id,stay_date,out_of_order_rooms").eq("hotel_id", hotel.id).eq("room_type_id", filter.roomTypeId).gte("stay_date", from).lte("stay_date", to).order("stay_date").order("id")) : [],
  ]);
  if (filter.roomTypeId && !types.length) throw new LoadError("Typologie introuvable pour cet hôtel", 404);
  const today = book.today, currency = hotel.currency, own = book.states.filter((s) => matches(s, filter));
  const pastEnd = to < today ? to : shiftDate(today, -1);
  const [pastCheck, lyCheck] = await Promise.all([
    from <= pastEnd && book.reference ? loadRealised(ctx, from, pastEnd).then((r) => lastYearCoverage(dailyBook(book.states, from, pastEnd, currency), r)) : null,
    book.reference ? lastYearCheck(ctx, book, from, to) : null,
  ]);
  const current = book.reference ? dailyBook(own, from, to, currency) : null;
  const lyFrom = shiftDate(from, -364), lyTo = shiftDate(to, -364);
  const final = lyCheck?.ok ? dailyBook(own, lyFrom, lyTo, currency) : null, sameLead = lyCheck?.ok ? dailyBook(own, lyFrom, lyTo, currency, lastYearKeeper(today, book.nowMs)) : null;
  const older = [1, 7, 30].map((d) => { const s = book.back(d); return s && dailyBook(s.filter((x) => matches(x, filter)), from, to, currency); });
  const ooo = new Map<string, number>(overrides.map((o) => [o.stay_date, num(o.out_of_order_rooms) ?? 0]));
  const held = book.held((s) => matches(s, filter));
  const total = shareOnly ? null : num(types[0]?.rooms_count);
  if (book.reason) unavailable.push({ field: "carnet", reason: book.reason });
  if (shareOnly) unavailable.push({ field: "occupation", reason: `Un ${filter.channel !== null ? "canal" : "segment"} n'a pas de capacité propre : occupation, RevPAR et chambres restantes n'ont pas de sens sous ce filtre. Lisez les nuitées, l'ADR et le CA.` });
  unavailable.push({ field: "prévision", reason: "La prévision, l'atterrissage et le budget portent sur l'hôtel entier : ils ne se découpent pas par typologie, segment ou canal." });
  if (pastCheck && !pastCheck.ok) unavailable.push({ field: "réalisé", reason: (pastCheck.reason ?? "").replace(/ N-1/g, "") });
  if (lyCheck && !lyCheck.ok) unavailable.push({ field: "N-1", reason: lyCheck.reason ?? "" });
  older.forEach((o, i) => { if (!o) unavailable.push({ field: `remontée ${[1, 7, 30][i]} ${i ? "jours" : "jour"}`, reason: "Aucun export PMS observé à cette date de comparaison." }); });
  const nights: CommandNight[] = [];
  for (let date = from; date <= to; date = shiftDate(date, 1)) {
    const past = date < today, c = past && !pastCheck?.ok ? null : current?.get(date) ?? null, ly = shiftDate(date, -364), l = ly < today ? final?.get(ly) ?? null : null, s = past ? null : sameLead?.get(ly) ?? null;
    const capacity = total === null ? null : Math.max(0, total - (ooo.get(date) ?? 0));
    const delta = (i: number) => { const o = older[i]?.get(date); return past || !o || !c ? null : c.rooms - o.rooms; };
    nights.push({ date, past, capacity, rooms: c?.rooms ?? null, revenue: c?.revenue ?? null, p10: null, p50: null, p90: null, forecastRevenue: null, forecastAdr: null,
      sameLeadRooms: s?.rooms ?? null, sameLeadRevenue: s?.revenue ?? null, expectedRooms: null, heldRooms: past ? 0 : held.get(date) ?? 0, pickup1: delta(0), pickup7: delta(1), pickup30: delta(2),
      lastYear: l ? { date: ly, rooms: l.rooms, revenue: l.revenue, capacity: total } : null });
  }
  return { today, nights, modelVersion: null, unavailable, stage: "full", sources: { reservations: book.reference, reservationsStatus: book.reference ? "configured" : "partial_sources_only", reservationsAsOf: book.exportAt, historyAsOf: null } };
}

export async function loadDistributionSettings(ctx: Ctx): Promise<{ commissions: Commission[]; vatPct: number | null; hotelPct: number | null }> {
  const { supabase, hotel } = ctx;
  const [c, t, p] = await Promise.all([
    supabase.from("hotel_channel_commissions").select("channel_code,label,commission_pct,commission_basis").eq("hotel_id", hotel.id).eq("is_active", true).order("channel_code").limit(100),
    supabase.from("hotel_rate_tax_settings").select("vat_pct").eq("hotel_id", hotel.id).maybeSingle(),
    supabase.from("hotel_parameters_profiles").select("distribution_cost_pct").eq("hotel_id", hotel.id).maybeSingle(),
  ]);
  if (c.error ?? t.error ?? p.error) throw new LoadError("Lecture des commissions impossible", 500);
  return {
    // deno-lint-ignore no-explicit-any
    commissions: (c.data ?? []).map((x: any) => ({ code: x.channel_code, label: x.label, pct: Number(x.commission_pct), basis: x.commission_basis })),
    vatPct: num(t.data?.vat_pct), hotelPct: num(p.data?.distribution_cost_pct),
  };
}
