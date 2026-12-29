/** Rassemble les entrées des détecteurs d'alertes. Lecture seule ; aucun calcul métier ici. */
import { DEFAULT_THRESHOLDS, monthLandings, type AlertInput, type AlertThresholds } from "../../_shared/alertDetectors.ts";
import { calculateMedian } from "../../_shared/kpi.ts";
import { shiftDate } from "../../_shared/demandForecast.ts";
import { currentBudgetTargets, currentStates } from "../../_shared/importedData.ts";
import { loadDemandWindow } from "../../_shared/demandWindow.ts";
import { configuredReservationSource } from "./nightly.ts";
import { hotelToday, type HotelContext } from "../types.ts";
import { loadDemandForecast, loadNightlyPosition, type NightlyPosition, type NightPosition } from "./nightly.ts";
import { LoadError, readRows } from "./operations.ts";

const num = (v: unknown): number | null => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();
const monthStart = (d: string) => d.slice(0, 8) + "01";
type Ctx = Pick<HotelContext, "supabase" | "hotel" | "now">;

export async function loadPricingSettings(ctx: Ctx) {
  const { data } = await ctx.supabase.from("hotel_parameters_profiles").select("floor_rate,ceiling_rate,demand_thresholds").eq("hotel_id", ctx.hotel.id).maybeSingle();
  const p = data?.demand_thresholds?.pricing_v1 ?? {};
  return {
    floor: num(data?.floor_rate) ?? num(ctx.hotel.rate_floor), ceiling: num(data?.ceiling_rate) ?? num(ctx.hotel.rate_ceiling),
    planCode: typeof p.base_rate_plan_code === "string" ? p.base_rate_plan_code as string : null,
    roomTypeCode: typeof p.compset_reference_room_type_code === "string" ? p.compset_reference_room_type_code as string : null,
    compset: num(p.compset_los) !== null && num(p.compset_pos) !== null && p.compset_room_type && p.compset_rate_plan && p.compset_channel
      ? { los: Number(p.compset_los), guests: Number(p.compset_pos), roomType: String(p.compset_room_type), plan: String(p.compset_rate_plan), channel: String(p.compset_channel) } : null,
  };
}

/** Position du 1er du mois en cours (réalisé) à `to`, et prévision des nuits à venir. */
export async function loadHorizon(ctx: Ctx, from: string, to: string) {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const [past, ahead] = await Promise.all([
    from < today ? loadNightlyPosition(ctx, from, shiftDate(today, -1)) : null,
    loadDemandForecast(ctx, today, to),
  ]);
  if (past && !past.ok) throw new LoadError(String(past.result.body.error), past.result.status);
  if (ahead.ok) return { today, nights: [...past?.value.nights ?? [], ...ahead.position.nights], position: ahead.position, pastPosition: past?.value ?? null, forecast: ahead.value, forecastUnavailable: null };
  const only = await loadNightlyPosition(ctx, today, to);
  if (!only.ok) throw new LoadError(String(only.result.body.error), only.result.status);
  return { today, nights: [...past?.value.nights ?? [], ...only.value.nights], position: only.value, pastPosition: past?.value ?? null, forecast: null, forecastUnavailable: String(ahead.result.body.error) };
}

export async function loadBudgetLandings(ctx: Ctx, today: string, months: number, nights: NightPosition[], forecast: Array<{ date: string; revenue: number | null }>) {
  const starts = [monthStart(today)];
  while (starts.length < months) starts.push(monthStart(shiftDate(starts[starts.length - 1], 32)));
  const rows = await readRows("Budget", () => ctx.supabase.from("hotel_budget_targets")
    .select("id,granularity,period_start,rooms_sold_target,occupancy_target_pct,adr_target,room_revenue_target,currency,source_system,created_at")
    .eq("hotel_id", ctx.hotel.id).eq("granularity", "month").gte("period_start", starts[0]).lte("period_start", starts[starts.length - 1]).order("created_at").order("id"), 5000);
  const current = new Map(currentBudgetTargets(rows, ctx.now().toISOString()).map((b) => [b.period_start, num(b.room_revenue_target)]));
  return monthLandings(starts.map((month) => ({ month, target: current.get(month) ?? null })), nights, forecast);
}
export const endOfMonthAhead = (today: string, months: number) => {
  let d = monthStart(today);
  for (let i = 0; i < months; i++) d = monthStart(shiftDate(d, 32));
  return shiftDate(d, -1);
};

export async function loadAlertInput(ctx: Ctx, thresholds: AlertThresholds = DEFAULT_THRESHOLDS, disabledRules: string[] = []): Promise<AlertInput> {
  const { supabase, hotel } = ctx, now = ctx.now(), asOf = now.toISOString(), today = hotelToday(now, hotel.timezone);
  const horizon = shiftDate(today, thresholds.horizonDays), monthsEnd = endOfMonthAhead(today, 3), to = horizon > monthsEnd ? horizon : monthsEnd;
  const since = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const [settings, h, snaps, types, plans, rules, entries, competitors, lhRates, lhMarket, recos, jobs, win] = await Promise.all([
    loadPricingSettings(ctx), loadHorizon(ctx, monthStart(today), to),
    readRows("Carnets historiques", () => supabase.from("hotel_historical_demand_snapshots").select("id,arrival_date,days_before_arrival,rooms_booked_otb").eq("hotel_id", hotel.id)
      .in("source_status", ["real", "imported"]).gte("arrival_date", shiftDate(today, -400)).lt("arrival_date", today).order("arrival_date").order("id")),
    readRows("Typologies", () => supabase.from("hotel_room_types").select("id,code,name").eq("hotel_id", hotel.id).order("id"), 500),
    readRows("Plans tarifaires", () => supabase.from("hotel_rate_plans").select("id,code,name,is_active").eq("hotel_id", hotel.id).order("id"), 500),
    readRows("Règles de plans", () => supabase.from("hotel_rate_plan_rules").select("id,rate_plan_id,floor_amount,ceiling_amount").eq("hotel_id", hotel.id).order("id"), 500),
    readRows("Calendrier tarifaire", () => supabase.from("hotel_rate_calendar_entries").select("id,room_type_id,rate_plan_id,stay_date,rate_amount,min_stay,closed_to_arrival,stop_sell")
      .eq("hotel_id", hotel.id).gte("stay_date", today).lte("stay_date", horizon).order("stay_date").order("id")),
    readRows("Tarifs concurrents", () => supabase.from("hotel_competitor_rate_observations").select("id,competitor_id,stay_date,observed_at,rate_amount,availability_status,room_type_label,rate_plan_label,los_nights,guests_count,channel,currency")
      .eq("hotel_id", hotel.id).not("competitor_id", "is", null).gte("stay_date", today).lte("stay_date", horizon).gte("observed_at", since(24 * 21)).order("observed_at", { ascending: false }).order("id")),
    readRows("Tarifs concurrents Lighthouse", () => supabase.from("lighthouse_rate_observations").select("id,competitor_id,stay_date,observed_at,rate_amount,availability_status,room_type,rate_plan,los,pos,channel,currency")
      .eq("hotel_id", hotel.id).in("source_status", ["live", "imported"]).not("competitor_id", "is", null).gte("stay_date", today).lte("stay_date", horizon).gte("observed_at", since(24 * 21)).order("observed_at", { ascending: false }).order("id")),
    readRows("Relevés de marché", () => supabase.from("lighthouse_market_observations").select("id,stay_date,observed_at,source_channel,hotel_lowest_rate,los_nights,guests_count,currency")
      .eq("hotel_id", hotel.id).in("source_status", ["live", "imported"]).eq("los_nights", 1).not("hotel_lowest_rate", "is", null).gte("stay_date", today).lte("stay_date", horizon)
      .gte("observed_at", since(24 * 7)).order("observed_at", { ascending: false }).order("id")),
    readRows("Recommandations", () => supabase.from("daily_rate_intelligence").select("id,stay_date,delta_pct,valid_until").eq("hotel_id", hotel.id).eq("recommendation_status", "pending")
      .gte("stay_date", today).lte("stay_date", horizon).order("stay_date").order("id")),
    readRows("Journal des imports", () => supabase.from("data_ingestion_jobs").select("id,source_system,job_type,status,error_summary,created_at").eq("hotel_id", hotel.id)
      .in("status", ["completed", "partial", "failed"]).gte("created_at", since(24 * 14)).order("created_at", { ascending: false }).order("id"), 5000),
    configuredReservationSource(ctx).then((ref) => loadDemandWindow(supabase, hotel, { startDate: shiftDate(today, -70), endDate: shiftDate(today, 365), asOf, sinceIso: null }, ref)),
  ]);
  const typeName = new Map(types.map((t) => [t.id, t.name])), planName = new Map(plans.map((p) => [p.id, p.code])), planRule = new Map(rules.map((r) => [r.rate_plan_id, r]));
  const reference = { type: types.find((t) => norm(t.code) === norm(settings.roomTypeCode)), plan: plans.find((p) => norm(p.code) === norm(settings.planCode)) };
  const ownReference = new Map<string, number>();
  for (const e of entries) if (reference.type && reference.plan && e.room_type_id === reference.type.id && e.rate_plan_id === reference.plan.id && num(e.rate_amount)) ownReference.set(e.stay_date, Number(e.rate_amount));

  // Concurrents : dernier relevé comparable par hôtel et par nuit. Une dimension vide est acceptée.
  const c = settings.compset, same = (v: unknown, want: unknown) => v === null || v === undefined || norm(v) === "" || norm(v) === norm(want);
  const latest = new Map<string, { date: string; rate: number | null; status: string }>();
  let compsetAsOf: string | null = null;
  const observed = [...competitors.map((r) => ({ ...r, room: r.room_type_label, plan: r.rate_plan_label, los: r.los_nights, guests: r.guests_count })), ...lhRates.map((r) => ({ ...r, room: r.room_type, plan: r.rate_plan, guests: r.pos }))]
    .sort((a, b) => String(b.observed_at).localeCompare(String(a.observed_at)));
  for (const r of observed) {
    if (!compsetAsOf || r.observed_at > compsetAsOf) compsetAsOf = r.observed_at;
    if (!c || !same(r.los, c.los) || !same(r.guests, c.guests) || !same(r.room, c.roomType) || !same(r.plan, c.plan) || !same(r.channel, c.channel) || !same(r.currency, hotel.currency)) continue;
    const k = `${r.competitor_id}|${r.stay_date}`;
    if (!latest.has(k)) latest.set(k, { date: r.stay_date, rate: num(r.rate_amount), status: r.availability_status });
  }
  const perDate = new Map<string, { rates: number[]; soldOut: number }>();
  for (const v of latest.values()) {
    const d = perDate.get(v.date) ?? { rates: [], soldOut: 0 };
    if (v.status === "sold_out") d.soldOut++; else if (v.status === "available" && v.rate) d.rates.push(v.rate);
    perDate.set(v.date, d);
  }
  const parity = new Map<string, AlertInput["parity"][number]>();
  for (const m of lhMarket) { const k = `${m.stay_date}|${m.source_channel}`; if (!parity.has(k) && same(m.currency, hotel.currency)) parity.set(k, { date: m.stay_date, channel: m.source_channel ?? "canal inconnu", seenRate: Number(m.hotel_lowest_rate), observedAt: m.observed_at }); }

  const curves = new Map<string, AlertInput["bookingCurves"][number]>();
  for (const s of snaps) { const e = curves.get(s.arrival_date) ?? { arrivalDate: String(s.arrival_date), points: [] as Array<{ lead: number; rooms: number }> }; e.points.push({ lead: Number(s.days_before_arrival), rooms: Number(s.rooms_booked_otb) }); curves.set(s.arrival_date, e); }

  let cancellations: AlertInput["cancellations"] = null;
  if (win.status === "ok" && h.position.sources.reservations) {
    const weeks = new Array(9).fill(0) as number[];
    let oldest = Infinity;
    // deno-lint-ignore no-explicit-any
    for (const s of currentStates(win.window.events as any, now.getTime()).values()) {
      if (s.source_system !== h.position.sources.reservations || s.status !== "cancelled" || !s.cancelled_at) continue;
      const t = Date.parse(s.cancelled_at), w = Math.floor((now.getTime() - t) / (7 * 86_400_000));
      oldest = Math.min(oldest, t);
      if (w >= 0 && w < 9) weeks[w] += Math.round((Date.parse(s.departure_date) - Date.parse(s.arrival_date)) / 86_400_000) * Number(s.rooms_count);
    }
    if (oldest <= now.getTime() - 49 * 86_400_000) cancellations = { last7: weeks[0], previousWeeks: weeks.slice(1) };
  }
  const lastJobs = new Map<string, (typeof jobs)[number]>();
  for (const j of jobs) { const k = `${j.source_system}|${j.job_type}`; if (!lastJobs.has(k)) lastJobs.set(k, j); }
  const budget = await loadBudgetLandings(ctx, today, 3, h.nights, h.forecast?.nights ?? []);
  return {
    today, asOf, currency: hotel.currency, thresholds, disabledRules, nights: h.nights, reservationsAsOf: h.position.sources.reservationsAsOf,
    reservationsUnavailable: h.position.unavailable.find((u) => u.field === "carnet")?.reason ?? null,
    forecast: h.forecast?.nights ?? null, forecastUnavailable: h.forecastUnavailable, bookingCurves: [...curves.values()],
    rates: entries.map((e) => ({ date: e.stay_date, roomTypeId: e.room_type_id, roomType: typeName.get(e.room_type_id) ?? "Typologie", planId: e.rate_plan_id, plan: planName.get(e.rate_plan_id) ?? "Plan", rate: num(e.rate_amount),
      floor: num(planRule.get(e.rate_plan_id)?.floor_amount) ?? settings.floor, ceiling: num(planRule.get(e.rate_plan_id)?.ceiling_amount) ?? settings.ceiling,
      minStay: num(e.min_stay), closedToArrival: !!e.closed_to_arrival, stopSell: !!e.stop_sell })),
    ownReference, ownReferenceLabel: reference.type && reference.plan ? `${reference.type.name} ${reference.plan.code}` : "de référence",
    compset: [...perDate].map(([date, v]) => ({ date, median: calculateMedian(v.rates), available: v.rates.length, soldOut: v.soldOut })).sort((a, b) => a.date.localeCompare(b.date)),
    compsetAsOf, compsetConfigured: !!c && !!reference.type && !!reference.plan, parity: [...parity.values()], budget, cancellations,
    recommendations: recos.map((r) => ({ stayDate: r.stay_date, deltaPct: num(r.delta_pct), validUntil: r.valid_until })),
    failedJobs: [...lastJobs.values()].filter((j) => j.status !== "completed").map((j) => ({ source: j.source_system, type: j.job_type, status: j.status, at: j.created_at, message: j.error_summary })),
    missing: missingData(hotel.room_count, h.position, h.pastPosition, today, entries, !!c, compsetAsOf, budget.length, h.forecast?.nights.filter((n) => n.p50 === null).length ?? null),
  };
}

function missingData(roomCount: number | null, position: NightlyPosition, past: NightlyPosition | null, today: string, entries: Array<{ stay_date: string; rate_amount: unknown }>,
  compsetConfigured: boolean, compsetAsOf: string | null, budgets: number, noForecast: number | null): AlertInput["missing"] {
  const out: AlertInput["missing"] = [];
  const add = (key: string, label: string, reason: string, tab: string, critical = false) => out.push({ key, label, reason, tab, critical });
  if (!roomCount) add("capacity", "nombre de chambres", "La capacité de l'hôtel n'est pas renseignée : aucun taux d'occupation n'est calculable.", "settings", true);
  for (const u of position.unavailable) {
    if (u.field === "carnet") add("reservations", "carnet de réservations", u.reason, "sources", true);
    if (u.field === "remontée 7 jours") add("pickup7", "remontée sur 7 jours", u.reason, "sources");
  }
  for (const u of past?.unavailable ?? []) if (u.field === "réalisé") add("history", "réalisé du mois en cours", u.reason, "sources");
  const priced = new Set(entries.filter((e) => num(e.rate_amount)).map((e) => e.stay_date));
  let unpriced = 0;
  for (let i = 0; i < 30; i++) if (!priced.has(shiftDate(today, i))) unpriced++;
  if (unpriced) add("rates", "tarifs du calendrier", `${unpriced} des 30 prochaines nuits n'ont aucun tarif dans le calendrier.`, "planning", unpriced === 30);
  if (!compsetConfigured) add("compset_config", "compset", "Le compset et son tarif de référence ne sont pas configurés.", "settings");
  else if (!compsetAsOf) add("compset", "tarifs concurrents", "Aucun relevé concurrent depuis 21 jours.", "compset");
  if (!budgets) add("budget", "budget mensuel", "Aucun objectif de chiffre d'affaires pour les trois mois à venir.", "budgets");
  if (noForecast) add("forecast", "prévision", `${noForecast} nuit(s) de l'horizon sans prévision : historique comparable insuffisant.`, "forecasting");
  return out;
}
