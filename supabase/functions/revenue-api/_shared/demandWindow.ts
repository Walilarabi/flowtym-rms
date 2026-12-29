/**
 * Fenêtre de réservations « demande » : la lecture de loadReservationWindow, passée par le tri du
 * carnet de l'hôtel (bookingScreening.ts). À utiliser pour l'occupation, le pickup, les taux
 * d'annulation, la prévision et le prix. loadReservationWindow reste la lecture BRUTE, pour le
 * rapprochement entre sources et la détection des profils à risque.
 *
 * Réglages illisibles = erreur, jamais « aucun tri » en silence : le carnet serait gonflé sans le dire.
 */
import { chooseReferenceSource, currentStates, type ReservationEventRow } from "./importedData.ts";
import { loadReservationWindow, type ReservationWindow, type ReservationWindowLoad } from "./reservationWindow.ts";
import { DEFAULT_SCREENING, parseScreeningSettings, screenReservations, type ManualDecision, type ScreeningResult, type ScreeningSettings } from "./bookingScreening.ts";
import { readAllPages, truncatedReadMessage } from "./pagedRead.ts";

const DAY_MS = 86_400_000, MAX_DECISIONS = 50_000;
const absent = (e: { code?: string } | null) => !!e && ["42P01", "PGRST205"].includes(e.code ?? "");
const civil = (iso: string, timezone: string | null | undefined) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: timezone || "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

export interface ScreeningConfig { settings: ScreeningSettings; version: number; updatedAt: string | null; decisions: ManualDecision[]; migrationApplied: boolean }

// deno-lint-ignore no-explicit-any
export async function loadScreeningConfig(supabase: any, hotelId: string): Promise<{ value: ScreeningConfig; error: null } | { value: null; error: { message: string } }> {
  const [s, d] = await Promise.all([
    supabase.from("hotel_booking_screening_settings").select("settings,version,updated_at").eq("hotel_id", hotelId).maybeSingle(),
    readAllPages(() => supabase.from("hotel_booking_screening_decisions").select("id,source_system,external_reservation_id,decision,reason,decided_at")
      .eq("hotel_id", hotelId).order("decided_at").order("id"), { maxRows: MAX_DECISIONS }),
  ]);
  if (absent(s.error) || absent(d.error)) return { error: null, value: { settings: DEFAULT_SCREENING, version: 0, updatedAt: null, decisions: [], migrationApplied: false } };
  if (s.error || d.status === "error") return { value: null, error: { message: "Lecture des réglages de tri du carnet impossible" } };
  if (d.status === "truncated") return { value: null, error: { message: truncatedReadMessage("Décisions de tri du carnet", MAX_DECISIONS) } };
  const parsed = parseScreeningSettings(s.data?.settings ?? {});
  if (!parsed.ok) return { value: null, error: { message: `Réglages de tri du carnet invalides : ${parsed.errors[0]}` } };
  return { error: null, value: { settings: parsed.value, version: Number(s.data?.version ?? 0), updatedAt: s.data?.updated_at ?? null, decisions: d.rows as ManualDecision[], migrationApplied: true } };
}

export type DemandWindow = ReservationWindow & {
  /** Observations non triées : inventaire, rapprochement. */
  rawEvents: ReservationEventRow[];
  screening: ScreeningResult;
};
export type DemandWindowLoad = Exclude<ReservationWindowLoad, { status: "ok" }> & { window: ReservationWindow } | { status: "ok"; mode: "db_window" | "paged_fallback_migration_not_applied"; window: DemandWindow; error: null };

export async function loadDemandWindow(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  hotel: { id: string; timezone?: string | null },
  range: { startDate: string; endDate: string; asOf: string; sinceIso: string | null },
  configuredReference: string | null,
): Promise<DemandWindowLoad> {
  const [load, config] = await Promise.all([loadReservationWindow(supabase, hotel.id, range), loadScreeningConfig(supabase, hotel.id)]);
  if (load.status !== "ok") return load;
  if (config.error) return { status: "error", mode: null, window: { ...load.window, events: [] }, error: config.error };
  const { settings, decisions } = config.value, today = civil(range.asOf, hotel.timezone);
  const shift = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
  let history: ReservationEventRow[] | undefined, exports = load.window.exports;
  if (settings.enabled && settings.autoProfiles) {
    const h = await loadReservationWindow(supabase, hotel.id, { startDate: shift(-90), endDate: shift(-1), asOf: range.asOf, sinceIso: range.asOf });
    if (h.status === "error" || h.status === "truncated") return { status: h.status, mode: null, window: { ...load.window, events: [] }, error: h.error };
    history = [...currentStates(h.window.events, Date.parse(range.asOf)).values()];
  }
  const { referenceSource } = chooseReferenceSource(load.window.events, range.asOf, configuredReference);
  if (settings.enabled && settings.absentFromPms && referenceSource && !exports.some((x) => x.sourceSystem === referenceSource)) {
    // Lecture « état courant » : les exports antérieurs à `since` n'y figurent pas. On relit la couverture du dernier.
    const last = load.window.sourceStats.find((x) => x.sourceSystem === referenceSource)?.lastObservedAt;
    if (last) {
      const c = await loadReservationWindow(supabase, hotel.id, { startDate: range.startDate, endDate: range.startDate, asOf: range.asOf, sinceIso: last });
      if (c.status === "error" || c.status === "truncated") return { status: c.status, mode: null, window: { ...load.window, events: [] }, error: c.error };
      exports = c.window.exports;
    }
  }
  const screening = screenReservations(load.window.events, { asOf: range.asOf, today, settings, decisions, referenceSource, exports, history });
  return { ...load, window: { ...load.window, rawEvents: load.window.events, events: screening.events, screening } };
}

const nightsOf = (e: { arrivalDate: string; departureDate: string; rooms: number }) => e.rooms * Math.round((Date.parse(e.departureDate) - Date.parse(e.arrivalDate)) / DAY_MS);
/** Résumé à joindre à tout chiffre de carnet : ce qui en a été retiré, dans la source affichée. */
export function screeningOverview(s: ScreeningResult, sourceSystem: string | null) {
  const own = s.excluded.filter((e) => sourceSystem === null || e.sourceSystem === sourceSystem);
  return {
    excludedBookings: own.length, excludedRoomNights: own.reduce((n, e) => n + nightsOf(e), 0), excludedCancelled: s.excludedCancelled,
    arrivingSoon: s.arrivingSoon.length, cancelledInChannel: s.cancelledInChannel.length, unavailable: s.unavailable,
  };
}
