/**
 * Tri du carnet (docs/api/booking-screening.md). Préfixe : /hotels/{id}/booking-screening.
 *   GET  ""          réglages, réservations écartées, arrivées proches, réservations comptées
 *   GET  "history"   journal des décisions manuelles
 *   POST "settings"  { settings, version }
 *   POST "decisions" { decisions: [{ sourceSystem, reservationId, decision, reason }] }
 * Aucun nom de client n'est lu ni renvoyé. Rien n'est écrit dans le PMS ni dans le channel manager.
 */
import { currentStates } from "../_shared/importedData.ts";
import { loadDemandWindow, loadScreeningConfig, screeningOverview } from "../_shared/demandWindow.ts";
import { parseScreeningSettings } from "../_shared/bookingScreening.ts";
import { shiftDate } from "../_shared/demandForecast.ts";
import { configuredReservationSource } from "./lib/nightly.ts";
import { dbError, hotelToday, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const HORIZON_DAYS = 400;
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.trim().length <= max;
const rpcError = (error: { message?: string; code?: string }, action: string) =>
  /VERSION_CONFLICT/.test(error.message ?? "") ? ko("Réglages modifiés entre-temps : rechargez avant d'enregistrer", 409, { code: "VERSION_CONFLICT" }) : dbError(error, action);

async function overview(ctx: HotelContext): Promise<ModuleResult> {
  const asOf = ctx.now().toISOString(), today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const config = await loadScreeningConfig(ctx.supabase, ctx.hotel.id);
  if (config.error) return ko(config.error.message, 422);
  const reference = await configuredReservationSource(ctx);
  const load = await loadDemandWindow(ctx.supabase, ctx.hotel, { startDate: today, endDate: shiftDate(today, HORIZON_DAYS), asOf, sinceIso: asOf }, reference);
  if (load.status === "error" || load.status === "truncated") return ko(load.error.message, load.status === "truncated" ? 413 : 400);
  const c = config.value, base = { today, asOf, canManage: isManager(ctx.profile), migrationApplied: c.migrationApplied, settings: c.settings, version: c.version, updatedAt: c.updatedAt };
  if (load.status !== "ok") return ok({ ...base, summary: null, excluded: [], arrivingSoon: [], cancelledInChannel: [], counted: [], unavailable: [{ field: "réservations", reason: "Aucune réservation importée." }] });
  const s = load.window.screening;
  const counted = [...currentStates(load.window.events, Date.parse(asOf)).values()].filter((r) => r.status === "confirmed" && r.departure_date > today)
    .map((r) => ({ sourceSystem: r.source_system, externalReservationId: r.external_reservation_id, channelReference: r.channel_reference ?? null, channel: r.channel ?? null, ratePlan: r.rate_plan_label ?? null, arrivalDate: r.arrival_date, departureDate: r.departure_date, rooms: Number(r.rooms_count) || 1 }))
    .sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate));
  return ok({ ...base, summary: screeningOverview(s, null), excluded: s.excluded, arrivingSoon: s.arrivingSoon, cancelledInChannel: s.cancelledInChannel, counted, unavailable: s.unavailable });
}

async function history(ctx: HotelContext): Promise<ModuleResult> {
  const { data, error } = await ctx.supabase.from("hotel_booking_screening_decisions").select("id,source_system,external_reservation_id,decision,reason,decided_by,decided_at")
    .eq("hotel_id", ctx.hotel.id).order("decided_at", { ascending: false }).limit(200);
  if (error) return dbError(error, "Lecture du journal");
  const team = await ctx.supabase.rpc("list_hotel_team", { p_hotel_id: ctx.hotel.id });
  // deno-lint-ignore no-explicit-any
  const names = new Map((team.data ?? []).map((u: any) => [u.id, u.full_name]));
  // deno-lint-ignore no-explicit-any
  return ok({ decisions: data.map((d: any) => ({ id: d.id, sourceSystem: d.source_system, externalReservationId: d.external_reservation_id, decision: d.decision, reason: d.reason, decidedAt: d.decided_at, decidedBy: names.get(d.decided_by) ?? null })) });
}

export const bookingScreeningModule: HotelModule = async (ctx) => {
  const route = `${ctx.method} ${ctx.path}`;
  if (route === "GET ") return await overview(ctx);
  if (route === "GET history") return await history(ctx);
  if (route !== "POST settings" && route !== "POST decisions") return null;
  if (!isManager(ctx.profile)) return ko("Droits revenue manager ou administrateur requis", 403);
  // deno-lint-ignore no-explicit-any
  let b: any;
  try { b = await ctx.readJson(); } catch { return ko("Corps JSON invalide"); }
  if (route === "POST settings") {
    const parsed = parseScreeningSettings(b?.settings);
    if (!parsed.ok) return ko(parsed.errors[0], 400, parsed.errors);
    if (!Number.isInteger(b.version)) return ko("version obligatoire");
    const { data, error } = await ctx.supabase.rpc("save_booking_screening_settings", { p_hotel_id: ctx.hotel.id, p_settings: parsed.value, p_version: b.version });
    return error ? rpcError(error, "Enregistrement des réglages") : ok({ saved: true, version: data?.version ?? null });
  }
  const list = b?.decisions;
  if (!Array.isArray(list) || !list.length || list.length > 200) return ko("De 1 à 200 décisions attendues");
  if (list.some((d) => !text(d?.sourceSystem, 120) || !text(d?.reservationId, 200) || !["exclude", "keep", "auto"].includes(d?.decision) || !text(d?.reason, 500))) return ko("Chaque décision demande une réservation, un choix (écarter, compter, automatique) et un motif");
  const { data, error } = await ctx.supabase.rpc("decide_booking_screening", { p_hotel_id: ctx.hotel.id,
    p_decisions: list.map((d) => ({ source_system: d.sourceSystem, external_reservation_id: d.reservationId, decision: d.decision, reason: d.reason.trim() })) });
  return error ? rpcError(error, "Enregistrement des décisions") : ok({ saved: data });
};
