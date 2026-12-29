/**
 * Exécution du moteur tarifaire sans aucune écriture : lit les sources, applique les stratégies
 * actives et renvoie les cellules calculées. Sert à la simulation, à l'essai manuel et, une fois
 * index.ts branché dessus, à la génération enregistrée : une seule lecture des données pour tous.
 */
// deno-lint-ignore-file no-explicit-any
import {
  generateRoomTypeRecommendations, parsePricingConfig, type CellResult, type EngineInput, type PricingConfig, type StrategyPlan,
  MARKET_DEMAND_REFERENCE_DAYS,
} from "../../_shared/pricingEngine.ts";
import { schoolZoneForCity } from "../../_shared/frenchCalendar.ts";
import { normalizeCountry } from "../../_shared/eventSuggestion.ts";
import {
  buildReservationSourceReport, deriveReservationSnapshots, selectComparableCompetitorRates, selectMarketDemandObservations, selectReservationSnapshotOrigin,
} from "../../_shared/importedData.ts";
import { readAllPages, truncatedReadMessage } from "../../_shared/pagedRead.ts";
import { loadDemandWindow } from "../../_shared/demandWindow.ts";
import { summarizeExpectedOnTheBooks } from "../../_shared/expectedOnTheBooks.ts";
import { daysBetween, shiftDate } from "../../_shared/demandForecast.ts";
import type { EffectiveStrategy } from "../../_shared/pricingStrategy.ts";
import { ko, type HotelContext, type ModuleResult } from "../types.ts";
import { loadStrategyPlan } from "./yieldContext.ts";

const IMPORTED_SOURCE_MAX_ROWS = 200_000;
const ENGINE_SOURCE_MAX_ROWS = 200_000;
const numberOrNull = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;
const eachDate = (from: string, to: string) => Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => shiftDate(from, i));
const isMissingRelation = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message ?? ""));
async function pagedQuery(build: () => any, maxRows: number) {
  const r = await readAllPages(build, { maxRows });
  return { data: r.rows as any[], error: r.error, truncated: r.status === "truncated", maxRows };
}
const fail = (error: string, status = 400, details?: unknown) => ({ ok: false as const, result: ko(error, status, details) as ModuleResult });

/** Carnet attendu, mêmes règles que le résumé de performance (docs/EXPECTED_ON_THE_BOOKS.md). */
async function expectedOnTheBooksFor(supabase: any, hotel: { id: string; timezone?: string | null }, asOf: string, range: { from: string; to: string }, referenceSource: string | null) {
  if (range.to < asOf.slice(0, 10)) return { status: "no_future_nights" as const, sourceSystem: null, perimeter: null, result: null };
  const historyStart = new Date(Date.parse(asOf) - 365 * 86_400_000).toISOString().slice(0, 10);
  const load = await loadDemandWindow(supabase, hotel, { startDate: historyStart, endDate: range.to, asOf, sinceIso: asOf }, referenceSource);
  if (load.status !== "ok") {
    return { status: "unavailable" as const, reason: load.error?.message ?? load.status, sourceSystem: null, perimeter: null, result: null };
  }
  return summarizeExpectedOnTheBooks(load.window.events as any[], { asOf, startDate: range.from, endDate: range.to, referenceSource });
}

export type EngineRun = {
  ok: true; asOf: string; config: PricingConfig; params: any; provenance: Record<string, unknown>;
  ratePlan: { id: string; code: string; name: string }; roomTypes: Array<{ id: string; code: string; name: string; rooms_count: number | null }>;
  cells: CellResult[];
  /** Mêmes données, moteur sans stratégie : sert de point de comparaison. */
  baseCells: CellResult[];
  plan: StrategyPlan | null;
};
/**
 * strategy : "active" = affectations enregistrées ; "none" = moteur seul ; sinon stratégie imposée
 * partout (essai avant affectation). Période de 90 jours au plus.
 */
export async function runPricingEngine(
  ctx: Pick<HotelContext, "supabase" | "hotel" | "now">, start: string, end: string, options: { strategy: "active" | "none" | EffectiveStrategy },
): Promise<EngineRun | { ok: false; result: ModuleResult }> {
  if (start > end || daysBetween(start, end) > 89) return fail("Période invalide (maximum 90 jours)");
  const { supabase } = ctx, hotelId = ctx.hotel.id;
  const hotel = ctx.hotel as HotelContext["hotel"] & { city?: string | null; country?: string | null };
  const [{ data: params }, { data: hotelSettings }] = await Promise.all([
    supabase.from("hotel_parameters_profiles").select("*").eq("hotel_id",hotelId).maybeSingle(),
    supabase.from("hotels").select("rate_floor,rate_ceiling,max_rate_change_pct,room_count").eq("id",hotelId).single(),
  ]);
  if (!params) {
    return fail("Le modèle pricing_v1 doit être configuré dans les paramètres de l'hôtel avant de générer des recommandations", 422);
  }
  const parsed = parsePricingConfig(params?.demand_thresholds?.pricing_v1 ?? null, {
    floor: numberOrNull(params.floor_rate) ?? numberOrNull(hotelSettings?.rate_floor),
    ceiling: numberOrNull(params.ceiling_rate) ?? numberOrNull(hotelSettings?.rate_ceiling),
    maxChangePct: numberOrNull(params.max_daily_rate_change_pct) ?? numberOrNull(hotelSettings?.max_rate_change_pct),
  });
  if (!parsed.ok) return fail(parsed.error, 422);
  const config = parsed.config;
  // Instant de calcul unique pour toute la génération : rend le lot cohérent et rejouable.
  const asOf = ctx.now().toISOString();

  const [{ data: ratePlan, error: ratePlanError }, { data: roomTypes, error: roomTypesError }] = await Promise.all([
    supabase.from("hotel_rate_plans").select("id,code,name,currency,is_active,is_public")
      .eq("hotel_id",hotelId).eq("code",config.baseRatePlanCode).eq("is_active",true).eq("is_public",true).maybeSingle(),
    supabase.from("hotel_room_types").select("id,code,name,rooms_count")
      .eq("hotel_id",hotelId).eq("is_active",true).order("name"),
  ]);
  if (ratePlanError || roomTypesError) return fail("Lecture des référentiels chambre et tarif impossible",400,ratePlanError?.message ?? roomTypesError?.message);
  if (!ratePlan) return fail("Le plan BAR sélectionné n'existe pas, n'est pas actif ou n'est pas déclaré public",422);
  if (!roomTypes?.length) return fail("Aucune typologie active n'est configurée pour cet hôtel",422);

  // Photos de carnet nécessaires au pickup J-7 : 7 jours + tolérance de fraîcheur.
  const oldestSnapshot = new Date(Date.parse(asOf) - (7 * 24 + config.maxPickupSnapshotAgeHours) * 3600000).toISOString();
  const compset = config.compset, marketDemand = config.marketDemand;
  // L'indice de demande se lit par rapport aux nuits voisines : on les charge aussi.
  const shiftDay = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const marketFrom = shiftDay(start, -MARKET_DEMAND_REFERENCE_DAYS), marketTo = shiftDay(end, MARKET_DEMAND_REFERENCE_DAYS);
  const compRatesPromise = compset
    ? pagedQuery(() => supabase.from("lighthouse_rate_observations")
        .select("id,stay_date,competitor_id,rate_amount,availability_status,observed_at,source_status")
        .eq("hotel_id",hotelId).eq("availability_status","available")
        .eq("los",compset.los).eq("pos",compset.pos).eq("currency",hotel.currency)
        .eq("room_type",compset.roomType).eq("rate_plan",compset.ratePlan).eq("channel",compset.channel)
        .not("competitor_id","is",null).in("source_status",["live","imported"])
        .gte("stay_date",start).lte("stay_date",end).not("rate_amount","is",null)
        .order("observed_at",{ascending:false}).order("id"), ENGINE_SOURCE_MAX_ROWS)
    : Promise.resolve({data:[],error:null});
  const marketDemandPromise = marketDemand
    ? pagedQuery(() => supabase.from("lighthouse_market_observations")
        .select("id,stay_date,observed_at,source_channel,los_nights,guests_count,market_median_rate,demand_index,demand_index_raw,demand_index_scale,demand_evolution_1d,demand_evolution_3d,demand_evolution_7d,hotel_lowest_rate,hotel_availability_status,compset_average,compset_min,compset_max,market_rank,market_rank_total,total_available_hotels,total_sold_out_hotels,source_status,source_hash")
        .eq("hotel_id",hotelId).eq("source_channel",marketDemand.sourceChannel)
        .eq("los_nights",marketDemand.los).eq("guests_count",marketDemand.guests)
        .in("source_status",["live","imported"]).gte("stay_date",marketFrom).lte("stay_date",marketTo)
        .order("observed_at",{ascending:false}).order("id"), ENGINE_SOURCE_MAX_ROWS)
    : Promise.resolve({data:[],error:null});

  const [rateObservationResult,inventoryResult,reservationResult,compRateResult,marketResult,impactResult,decisionResult] = await Promise.all([
    pagedQuery(() => supabase.from("hotel_rate_plan_observations")
      .select("id,room_type_id,stay_date,snapshot_at,rate_amount,availability_status,source_status")
      .eq("hotel_id",hotelId).eq("rate_plan_id",ratePlan.id)
      .eq("availability_status","available").in("source_status",["live","imported"])
      .not("rate_amount","is",null).gte("stay_date",start).lte("stay_date",end)
      .order("snapshot_at",{ascending:false}).order("id"), ENGINE_SOURCE_MAX_ROWS),
    pagedQuery(() => supabase.from("hotel_inventory_snapshots")
      .select("id,room_type_id,stay_date,snapshot_at,rooms_available,source_status")
      .eq("hotel_id",hotelId).in("source_status",["live","imported"])
      .gte("stay_date",start).lte("stay_date",end).order("snapshot_at",{ascending:false}).order("id"), ENGINE_SOURCE_MAX_ROWS),
    pagedQuery(() => supabase.from("hotel_reservation_snapshots")
      .select("id,room_type_id,stay_date,snapshot_at,source_status,source_system,segment,channel,rooms_otb,booked_revenue,pickup_window_hours,net_pickup_rooms,new_rooms_booked,cancelled_rooms,lead_time_days,booked_adr,cancellation_count")
      .eq("hotel_id",hotelId).in("source_status",["live","imported"])
      .or("pickup_window_hours.is.null,pickup_window_hours.in.(24,72,168)")
      .gte("snapshot_at",oldestSnapshot)
      .gte("stay_date",start).lte("stay_date",end)
      .order("snapshot_at",{ascending:false}).order("id"), ENGINE_SOURCE_MAX_ROWS),
    compRatesPromise,
    marketDemandPromise,
    pagedQuery(() => supabase.from("event_hotel_impacts")
      .select("id,final_rm_score,confidence_score,distance_km,reviewed_at,occurrence_id,event_id,source_evidence,events(title,category,status),event_occurrences!event_hotel_impacts_occurrence_id_fkey(start_date,end_date,date_status)")
      .eq("hotel_id",hotelId).eq("impact_status","validated")
      // Événement qui chevauche la période (pas seulement contenu dedans).
      .lte("event_occurrences.start_date",end).gte("event_occurrences.end_date",start)
      .not("final_rm_score","is",null).order("id"), ENGINE_SOURCE_MAX_ROWS),
    pagedQuery(() => supabase.from("daily_rate_intelligence")
      .select("id,room_type_id,stay_date,decision_at,recommendation_status")
      .eq("hotel_id",hotelId).eq("rate_plan_id",ratePlan.id).neq("recommendation_status","pending")
      .not("decision_at","is",null).gte("stay_date",start).lte("stay_date",end)
      .order("decision_at",{ascending:false}).order("id"), ENGINE_SOURCE_MAX_ROWS),
  ]);
  const queryError = rateObservationResult.error ?? inventoryResult.error ?? reservationResult.error ??
    compRateResult.error ?? marketResult.error ?? impactResult.error ?? decisionResult.error;
  if (queryError) return fail("Lecture des données sources Revenue impossible",400,queryError.message);
  const truncatedSources = Object.entries({
    rates: rateObservationResult, inventory: inventoryResult, reservations: reservationResult,
    competitors: compRateResult, market: marketResult, event_impacts: impactResult, decisions: decisionResult,
  } as Record<string, { truncated?: boolean }>).filter(([, r]) => r.truncated).map(([name]) => name);
  if (truncatedSources.length) {
    // Une lecture tronquée ferait disparaître les observations les plus anciennes sans le dire.
    return fail(`Volume de données sources trop important pour la période (plus de ${ENGINE_SOURCE_MAX_ROWS.toLocaleString("fr-FR")} lignes) : calcul refusé plutôt que fait sur une partie des données. Réduire l'intervalle de dates`, 413, truncatedSources.join(","));
  }

  const eventImpacts = (impactResult.data ?? []).flatMap((row:any) => {
    const occurrence = row.event_occurrences;
    const sources = Array.isArray(row.source_evidence) ? row.source_evidence.filter((e:any)=>typeof e?.sourceUrl==="string") : [];
    return occurrence?.start_date && occurrence?.end_date
      ? [{ final_rm_score: row.final_rm_score, start_date: occurrence.start_date, end_date: occurrence.end_date,
          occurrence_id: row.occurrence_id, event_id: row.event_id, title: row.events?.title ?? null, category: row.events?.category ?? null,
          event_status: row.events?.status ?? null, date_status: occurrence.date_status ?? null, reviewed_at: row.reviewed_at ?? null,
          confidence_score: row.confidence_score, distance_km: row.distance_km, source_count: sources.length }]
      : [];
  });
  // Fraîcheur de la veille : dernière décision humaine (validation ou rejet) sur un impact de l'hôtel.
  const {data:lastWatchReview} = await supabase.from("event_hotel_impacts").select("reviewed_at")
    .eq("hotel_id",hotelId).not("reviewed_at","is",null).lte("reviewed_at",asOf)
    .order("reviewed_at",{ascending:false}).limit(1).maybeSingle();

  // Données importées ou saisies (migration 20261211170000) : réservations détaillées,
  // tarifs concurrents et demande marché. Chaque apport est tracé dans la preuve.
  const configuredReference = typeof params.demand_thresholds?.pricing_v1?.reservation_reference_source_system === "string"
    ? params.demand_thresholds.pricing_v1.reservation_reference_source_system : null;
  const [eventsLoad, manualCompResult, manualMarketResult] = await Promise.all([
    loadDemandWindow(supabase, hotel, { startDate: start, endDate: end, asOf, sinceIso: oldestSnapshot }, configuredReference),
    config.compset
      ? pagedQuery(() => supabase.from("hotel_competitor_rate_observations")
          .select("id,competitor_id,competitor_name,stay_date,observed_at,source_system,rate_amount,availability_status,room_type_label,rate_plan_label,los_nights,guests_count,channel,currency")
          .eq("hotel_id",hotelId).gte("stay_date",start).lte("stay_date",end).lte("observed_at",asOf)
          .order("observed_at",{ascending:false}).order("id"), IMPORTED_SOURCE_MAX_ROWS)
      : Promise.resolve({data:[],error:null}),
    config.marketDemand
      ? pagedQuery(() => supabase.from("hotel_market_demand_observations")
          .select("id,stay_date,observed_at,source_system,demand_index,demand_level,market_occupancy_pct")
          .eq("hotel_id",hotelId).gte("stay_date",marketFrom).lte("stay_date",marketTo).lte("observed_at",asOf)
          .order("observed_at",{ascending:false}).order("id"), IMPORTED_SOURCE_MAX_ROWS)
      : Promise.resolve({data:[],error:null}),
  ]);
  const importedError = eventsLoad.error ??
    (isMissingRelation(manualCompResult.error) ? null : manualCompResult.error) ??
    (isMissingRelation(manualMarketResult.error) ? null : manualMarketResult.error);
  if (importedError) return fail("Lecture des données importées impossible",400,importedError.message);
  const importedTruncated = [
    eventsLoad.status === "truncated" ? "reservation_events" : null,
    (manualCompResult as any).truncated ? "imported_competitor_rates" : null,
    (manualMarketResult as any).truncated ? "imported_market_demand" : null,
  ].filter(Boolean);
  if (importedTruncated.length) {
    return fail(eventsLoad.error?.message ?? `Volume de données importées trop important pour la période (plus de ${IMPORTED_SOURCE_MAX_ROWS.toLocaleString("fr-FR")} lignes) : calcul refusé plutôt que fait sur une partie des données. Réduire l'intervalle de dates`, 413, importedTruncated.join(","));
  }
  const reservationReport = buildReservationSourceReport(eventsLoad.window.events, asOf, configuredReference, eventsLoad.window.sourceStats);
  const derived = reservationReport.referenceSource
    ? deriveReservationSnapshots(eventsLoad.window.events, {
        asOf, referenceSource: reservationReport.referenceSource, dates: eachDate(start,end),
        roomTypeIds: (roomTypes as any[]).map((rt) => rt.id), hotelCurrency: hotel.currency, sinceIso: oldestSnapshot,
        exports: eventsLoad.window.exports,
      })
    : null;
  const reservationSelection = selectReservationSnapshotOrigin((reservationResult.data ?? []) as any[], (derived?.rows ?? []) as any[]);
  // Carnet attendu (v3.5) : garde-fou contre les réservations qui ne viendront pas. Lecture
  // indépendante : en échec, le moteur tourne sans garde-fou et le dit dans la preuve.
  const expectedSummary = config.hardening.expectedOtbGuard
    ? await expectedOnTheBooksFor(supabase, hotel, asOf, { from: start, to: end }, reservationReport.referenceSource)
    : null;
  const expectedOtb = expectedSummary && expectedSummary.status === "available" && expectedSummary.result
    ? {
        sourceSystem: expectedSummary.sourceSystem, perimeter: expectedSummary.perimeter,
        method: expectedSummary.result.method, nights: expectedSummary.result.nights, warnings: expectedSummary.result.warnings,
      }
    : null;
  const manualComp = config.compset
    ? selectComparableCompetitorRates((manualCompResult.data ?? []) as any[], config.compset, hotel.currency)
    : null;
  const manualMarket = selectMarketDemandObservations((manualMarketResult.data ?? []) as any[]);
  const provenance = {
    importedTables: isMissingRelation(manualCompResult.error) || eventsLoad.status === "table_absent_migration_not_applied"
      ? "absent_migration_20261211170000_not_applied" : "available",
    reservations: {
      referenceSource: reservationReport.referenceSource,
      referenceStatus: reservationReport.referenceStatus,
      sources: reservationReport.sources,
      partialMatched: reservationReport.partialMatched,
      partialUnmatchedNotCounted: reservationReport.partialUnmatched,
      unmappedRoomTypeReservations: reservationReport.unmappedRoomTypeReservations,
      exportsUsed: derived?.exportsUsed ?? [],
      read: { mode: eventsLoad.mode, ...eventsLoad.window.counts },
      datesWithUnmappedRoomType: derived?.datesWithUnmappedRoomType ?? [],
      cellsFromReservations: reservationSelection.cellsFromReservations,
      cellsFromImportedSnapshots: reservationSelection.cellsFromImportedSnapshots,
    },
    importedCompetitorRates: manualComp
      ? { used: manualComp.rows.length, unspecifiedDimensions: manualComp.unspecifiedDimensions, excluded: manualComp.excluded }
      : null,
    importedMarketDemand: config.marketDemand ? { used: manualMarket.rows.filter((r) => r.stay_date >= start && r.stay_date <= end).length, withoutIndexIgnored: manualMarket.withoutIndex } : null,
    expectedOnTheBooks: expectedSummary
      ? { status: expectedSummary.status, sourceSystem: expectedSummary.sourceSystem, perimeter: expectedSummary.perimeter,
          reason: (expectedSummary as { reason?: string }).reason ?? null, warnings: expectedSummary.result?.warnings ?? [] }
      : { status: "disabled_by_config" },
  };

  const input: EngineInput = {
    asOf,
    dates: eachDate(start,end),
    currency: hotel.currency,
    hotelRoomCount: numberOrNull(hotelSettings?.room_count),
    roomTypes: roomTypes as any,
    ratePlan: ratePlan as any,
    rateObservations: (rateObservationResult.data ?? []) as any,
    inventorySnapshots: (inventoryResult.data ?? []) as any,
    reservationSnapshots: reservationSelection.rows as any,
    competitorRates: [...(compRateResult.data ?? []), ...(manualComp?.rows ?? [])] as any,
    marketObservations: [...(marketResult.data ?? []), ...(config.marketDemand ? manualMarket.rows : [])] as any,
    eventImpacts,
    eventWatchReviewedAt: lastWatchReview?.reviewed_at ?? null,
    calendar: { country: normalizeCountry(hotel.country), schoolZone: schoolZoneForCity(hotel.city) },
    decisions: (decisionResult.data ?? []) as any,
    allowedSourceStatuses: ["live","imported"],
    provenance,
    timeZone: hotel.timezone ?? null,
    expectedOtb,
  };
  let plan: StrategyPlan | null = null;
  if (options.strategy !== "none") {
    const loaded = await loadStrategyPlan(ctx, start, end, options.strategy === "active" ? null : options.strategy);
    if (!loaded.ok) return loaded;
    plan = loaded.plan;
  }
  const baseCells = generateRoomTypeRecommendations(input, config);
  return {
    ok: true, asOf, config, params, provenance, ratePlan, roomTypes, baseCells, plan,
    cells: plan ? generateRoomTypeRecommendations(input, config, plan) : baseCells,
  };
}
