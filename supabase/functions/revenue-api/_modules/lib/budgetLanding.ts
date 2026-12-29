/** Nuits d'une période : réalisé pour le passé, carnet et prévision pour l'avenir. Commun au budget et au portefeuille. */
import { loadDemandForecast, loadNightlyPosition, type NightlyPosition, type NightPosition } from "./nightly.ts";
import { shiftDate } from "../../_shared/demandForecast.ts";
import type { LandingNight } from "../../_shared/budgetForecast.ts";
import { hotelToday, type HotelContext, type ModuleResult } from "../types.ts";

export type LandingLoad = {
  today: string; nights: LandingNight[]; positions: NightPosition[];
  sources: NightlyPosition["sources"]; modelVersion: string | null; unavailable: NightlyPosition["unavailable"];
};
export async function loadLandingNights(ctx: Pick<HotelContext, "supabase" | "hotel" | "now">, from: string, to: string, options: { withLastYear?: boolean } = {}):
  Promise<{ ok: true; value: LandingLoad } | { ok: false; result: ModuleResult }> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const [past, future] = await Promise.all([
    from < today ? loadNightlyPosition(ctx, from, to < today ? to : shiftDate(today, -1), { withLastYear: options.withLastYear === true }) : null,
    to >= today ? loadDemandForecast(ctx, from > today ? from : today, to) : null,
  ]);
  if (past && !past.ok) return past;
  if (future && !future.ok) return future;
  const forecast = new Map((future?.ok ? future.value.nights : []).map((n) => [n.date, n]));
  const positions = [...(past?.ok ? past.value.nights : []), ...(future?.ok ? future.position.nights : [])];
  const h = past?.ok ? past.value.sources : null, r = future?.ok ? future.position.sources : null;
  return { ok: true, value: {
    today, positions, modelVersion: future?.ok ? future.value.modelVersion : null,
    unavailable: [...(past?.ok ? past.value.unavailable : []), ...(future?.ok ? future.position.unavailable : [])],
    sources: { reservations: r?.reservations ?? null, reservationsStatus: r?.reservationsStatus ?? "not_requested", reservationsAsOf: r?.reservationsAsOf ?? null, historyAsOf: h?.historyAsOf ?? null },
    nights: positions.map((n) => {
      const f = n.past ? null : forecast.get(n.date) ?? null;
      return {
        date: n.date, past: n.past, capacity: n.capacity, rooms: n.rooms, revenue: n.revenue,
        p10: f?.p10 ?? null, p50: f?.p50 ?? null, p90: f?.p90 ?? null, forecastRevenue: f?.revenue ?? null, forecastAdr: f?.adr ?? null,
        sameLeadRooms: n.lastYearSameLead?.rooms ?? null, sameLeadRevenue: n.lastYearSameLead?.revenue ?? null,
      };
    }),
  } };
}
/** Conflit de version traduit en 409 ; les autres erreurs passent par dbError. */
export const isVersionConflict = (error: { message?: string } | null) => (error?.message ?? "").includes("VERSION_CONFLICT");
