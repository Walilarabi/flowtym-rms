/** Indicateurs par nuit du calendrier tarifaire : occupation, prévision, remontée, compset, événements. */
import { calculateOccupancyPct } from "../../_shared/kpi.ts";
import { calculateMedian } from "../../_shared/forecast.ts";
import { calendarContextFor, schoolZoneForCity } from "../../_shared/frenchCalendar.ts";
import { selectComparableCompetitorRates } from "../../_shared/importedData.ts";
import { addDays } from "../../_shared/rateCalendar.ts";
import { hotelToday, type HotelContext, type ModuleResult } from "../types.ts";
import { loadDemandForecast, loadNightlyPosition, type NightPosition, type NightlyPosition } from "./nightly.ts";
import type { RateWindow } from "./rateWindow.ts";

export type Demand = {
  nights: Map<string, NightPosition>;
  forecast: Map<string, { p10: number | null; p50: number | null; p90: number | null; model: string | null; basis: string | null; reason: string | null }>;
  modelVersion: string | null; sources: NightlyPosition["sources"] | null; unavailable: Array<{ field: string; reason: string }>;
};
/** Position passée et prévision. Une prévision en échec n'empêche pas d'afficher les tarifs : le motif est rendu. */
export async function loadDemand(ctx: HotelContext, from: string, to: string): Promise<Demand> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const [past, future] = await Promise.all([
    from < today ? loadNightlyPosition(ctx, from, to < today ? to : addDays(today, -1), { withLastYear: false }) : null,
    to >= today ? loadDemandForecast(ctx, from > today ? from : today, to) : null,
  ]);
  const out: Demand = { nights: new Map(), forecast: new Map(), modelVersion: null, sources: null, unavailable: [] };
  const failed = (r: ModuleResult, field: string) => out.unavailable.push({ field, reason: String(r.body.error) });
  if (past) { if (past.ok) { past.value.nights.forEach((n) => out.nights.set(n.date, n)); out.sources = past.value.sources; out.unavailable.push(...past.value.unavailable); } else failed(past.result, "réalisé"); }
  if (future) {
    if (future.ok) {
      future.position.nights.forEach((n) => out.nights.set(n.date, n));
      future.value.nights.forEach((n) => out.forecast.set(n.date, { p10: n.p10, p50: n.p50, p90: n.p90, model: n.model, basis: n.intervalBasis, reason: n.reason }));
      out.modelVersion = future.value.modelVersion;
      out.sources = { ...future.position.sources, historyAsOf: out.sources?.historyAsOf ?? future.position.sources.historyAsOf };
      out.unavailable.push(...future.position.unavailable);
    } else failed(future.result, "prévision et carnet");
  }
  return out;
}

export type CompsetNight = { median: number | null; count: number; observedAt: string | null; rates: Array<{ name: string; rate: number; observedAt: string; source: string }>; reason: string | null };
export type Compset = { configured: boolean; reason: string | null; referenceRoomTypeId: string | null; minimumHotels: number; label: string | null; nights: Map<string, CompsetNight> };
/** Médiane des derniers tarifs comparables : mêmes dimensions, même minimum d'hôtels et même âge maximal que le moteur. */
export async function loadCompset(ctx: HotelContext, window: RateWindow): Promise<Compset> {
  const { data } = await ctx.supabase.from("hotel_parameters_profiles").select("demand_thresholds").eq("hotel_id", ctx.hotel.id).maybeSingle();
  const cfg = data?.demand_thresholds?.pricing_v1 ?? {};
  const dims = { los: Number(cfg.compset_los), pos: Number(cfg.compset_pos), roomType: String(cfg.compset_room_type ?? ""), ratePlan: String(cfg.compset_rate_plan ?? ""), channel: String(cfg.compset_channel ?? "") };
  const out: Compset = { configured: false, reason: null, referenceRoomTypeId: null, minimumHotels: 0, label: null, nights: new Map() };
  if (!dims.los || !dims.pos || !dims.roomType || !dims.ratePlan || !dims.channel) return { ...out, reason: "Compset non configuré dans les paramètres de l'hôtel." };
  const nowMs = ctx.now().getTime(), maxAge = Number(cfg.max_observation_age_hours) > 0 ? Number(cfg.max_observation_age_hours) : 240;
  const minimum = Number(cfg.minimum_compset_hotels) > 0 ? Number(cfg.minimum_compset_hotels) : 3;
  const names = new Map(window.competitors.map((c) => [c.competitor_id, c.competitor_name]));
  const rows = selectComparableCompetitorRates(window.competitors, dims, ctx.hotel.currency).rows.filter((r) => nowMs - Date.parse(r.observed_at) <= maxAge * 3_600_000);
  const latest = new Map<string, Map<string, (typeof rows)[number]>>();
  for (const r of rows) {
    const night = latest.get(r.stay_date) ?? new Map(); latest.set(r.stay_date, night);
    const seen = night.get(r.competitor_id);
    if (!seen || r.observed_at > seen.observed_at) night.set(r.competitor_id, r);
  }
  for (const [date, m] of latest) {
    const list = [...m.values()].sort((a, b) => a.rate_amount - b.rate_amount), enough = list.length >= minimum;
    out.nights.set(date, {
      count: list.length, median: enough ? calculateMedian(list.map((r) => r.rate_amount)) : null, observedAt: list.reduce<string | null>((a, r) => !a || r.observed_at > a ? r.observed_at : a, null),
      reason: enough ? null : `${list.length} concurrent(s) comparable(s), ${minimum} au minimum`,
      rates: list.map((r) => ({ name: names.get(r.competitor_id) ?? "Concurrent", rate: r.rate_amount, observedAt: r.observed_at, source: r.source_system })),
    });
  }
  const code = String(cfg.compset_reference_room_type_code ?? "");
  return { ...out, configured: true, minimumHotels: minimum, label: `${dims.roomType}, ${dims.ratePlan}, ${dims.channel}, ${dims.los} nuit, ${dims.pos} pers.`, referenceRoomTypeId: window.config.roomTypes.find((r) => r.code === code)?.id ?? null };
}

export type Marker = { kind: "event" | "holiday" | "bridge" | "school"; label: string; detail: string | null };
export function markersFor(ctx: HotelContext, window: RateWindow, date: string): Marker[] {
  const out: Marker[] = window.events.filter((e) => e.from <= date && e.to >= date).map((e) => ({ kind: "event", label: e.title, detail: e.score === null ? null : `impact ${e.score}/100` }));
  const { country, city } = ctx.hotel as unknown as { country?: string; city?: string };
  if (["FR", "FRANCE"].includes(String(country ?? "").trim().toUpperCase())) {
    const c = calendarContextFor(date, schoolZoneForCity(city));
    if (c.publicHoliday) out.push({ kind: "holiday", label: c.publicHoliday, detail: "Jour férié" });
    if (c.bridgeOrEve) out.push({ kind: "bridge", label: c.bridgeOrEve, detail: null });
    for (const s of c.schoolHolidays) out.push({ kind: "school", label: s.label, detail: `Zone(s) ${s.zones.join(", ")}` });
  }
  return out;
}

export const occupancy = (rooms: number | null | undefined, capacity: number | null | undefined): number | null =>
  rooms === null || rooms === undefined || !capacity ? null : calculateOccupancyPct(rooms, capacity);
