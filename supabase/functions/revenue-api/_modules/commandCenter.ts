/** Centre de commande : /hotels/{id}/command-center/… Contrat : docs/api/command-center.md. */
import { ALERT_RULE_CODES, parseThresholds, THRESHOLDS } from "../_shared/alertDetectors.ts";
import { daysInMonth, decomposeVariance, landMonth, monthEnd, scenarioTotals, shiftMonth, type Performance } from "../_shared/budgetForecast.ts";
import {
  COMPARISONS, compareBudget, compareNights, isComparison, landPeriod, NIGHT_CORRELATION, pickupOf, positionOf, resolvePeriod, sumKnown, wholeMonths, type Period,
} from "../_shared/commandCenter.ts";
import { alertPriorities, expiringRecommendations, findOpportunities, groupPriorities, rankPriorities } from "../_shared/commandCenterActions.ts";
import { commissionOnNet, dailyBook, directShare, distributionCost, isFiltered, lastYearKeeper, matches, mixBy, noShowRate, roomsBy, UNKNOWN, type BookFilter } from "../_shared/commandCenterBook.ts";
import { kpi } from "../_shared/commandCenterKpis.ts";
import { shiftDate } from "../_shared/demandForecast.ts";
import { summarizeReservationPerformance } from "../_shared/importedData.ts";
import { calculateRevpar, calculateTrevpar } from "../_shared/kpi.ts";
import { loadBudgetReferences } from "./budgets.ts";
import { loadAlertInput } from "./lib/alertInputs.ts";
import { loadLandingNights } from "./lib/budgetLanding.ts";
import { lastYearCheck, loadBook, loadDistributionSettings, loadFilteredNights, loadHotelNights } from "./lib/commandData.ts";
import { loadDemandForecast, loadNightlyPosition } from "./lib/nightly.ts";
import { LoadError, readRows, UUID } from "./lib/operations.ts";
import { dbError, hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const text = (v: string | null) => v && v.trim() ? v.trim().slice(0, 120) : null;
function request(ctx: HotelContext): { ok: true; today: string; period: Period; filter: BookFilter } | { ok: false; result: ModuleResult } {
  const q = ctx.searchParams, today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const p = resolvePeriod(q.get("horizon") ?? "d30", today, q.get("from"), q.get("to"));
  if (!p.ok) return { ok: false, result: ko(p.error) };
  const roomTypeId = text(q.get("roomTypeId"));
  if (roomTypeId && !UUID.test(roomTypeId)) return { ok: false, result: ko("Typologie invalide") };
  return { ok: true, today, period: p.value, filter: { roomTypeId, segment: text(q.get("segment")), channel: text(q.get("channel")) } };
}

/** Position, atterrissage de la période, comparaison et nuits. `stage=position` : sans la prévision. */
async function overview(ctx: HotelContext): Promise<ModuleResult> {
  const r = request(ctx);
  if (!r.ok) return r.result;
  const key = ctx.searchParams.get("compare") ?? "pace", { period, filter } = r, filtered = isFiltered(filter);
  if (!isComparison(key)) return ko("Comparaison inconnue (pace, last_year, budget ou forecast)");
  const months = key === "budget" && !filtered ? wholeMonths(period.from, period.to) : null;
  const [load, refs] = await Promise.all([
    filtered ? loadFilteredNights(ctx, period, filter).then((value) => ({ ok: true as const, value })) : loadHotelNights(ctx, period, ctx.searchParams.get("stage") !== "position"),
    months ? loadBudgetReferences(ctx, months) : null,
  ]);
  if (!load.ok) return load.result;
  if (refs && !refs.ok) return dbError(refs.error, "Lecture du budget");
  const { nights, sources, unavailable, stage, modelVersion } = load.value, position = positionOf(nights), landing = stage === "full" && !filtered ? landPeriod(nights) : null;
  const why = (field: string) => unavailable.find((u) => u.field === field)?.reason ?? null;
  const asOf = period.from >= r.today ? sources.reservationsAsOf : period.to < r.today ? sources.historyAsOf ?? sources.reservationsAsOf : sources.reservationsAsOf;
  const lost = why("carnet") ?? why("réalisé") ?? (position.unknownNights ? `${position.unknownNights} ${position.unknownNights > 1 ? "nuits" : "nuit"} sans donnée.` : null);
  const occupancyWhy = lost ?? why("occupation") ?? (position.capacity === null ? "Capacité inconnue : renseignez le nombre de chambres."
    : (position.rooms ?? 0) > position.capacity ? "Le carnet dépasse la capacité vendable : vérifiez l'export et les chambres hors service." : null);
  const revenueWhy = lost ?? "Montant non exploitable (base fiscale ou devise) sur au moins une réservation.";
  const priced = position.rooms === 0 ? "Aucune nuitée vendue sur la période." : revenueWhy;
  const comparison = key === "budget"
    ? filtered ? { ...compareBudget(nights, period, new Map()), reason: why("prévision") } : compareBudget(nights, period, refs?.budget.months ?? new Map())
    : compareNights(key, nights);
  const pace = key === "pace" ? comparison : compareNights("pace", nights);
  const pickup = (w: 1 | 7 | 30) => kpi(pickupOf(nights, w), "observed", sources.reservationsAsOf, position.futureNights ? why("carnet") ?? why(`remontée ${w} jour${w > 1 ? "s" : ""}`) : "Aucune nuit à venir dans la période.");
  return ok({
    stage, today: r.today, period, currency: ctx.hotel.currency, filtered, filter, canManage: isManager(ctx.profile),
    position, landing, comparison: { ...comparison, label: filtered && key !== "budget" ? COMPARISONS[key].label : key === "budget" && refs?.budget.labels.length ? `Budget (${refs.budget.labels.join(" ; ")})` : COMPARISONS[key].label, pending: stage === "position" && COMPARISONS[key].basis === "landing" || stage === "position" && key === "forecast",
      reason: filtered && comparison.reason ? key === "forecast" ? why("prévision") : why("N-1") ?? comparison.reason : comparison.reason },
    kpis: {
      occupancy: kpi(position.occupancyPct, "observed", asOf, occupancyWhy), roomNights: kpi(position.rooms, "observed", asOf, lost),
      remaining: kpi(position.remaining, "observed", sources.reservationsAsOf, position.futureNights ? occupancyWhy : "Aucune nuit à venir dans la période."),
      adr: kpi(position.adr, "observed", asOf, priced), revpar: kpi(position.revpar, "observed", asOf, position.capacity === null ? occupancyWhy : revenueWhy), roomRevenue: kpi(position.revenue, "observed", asOf, revenueWhy),
      pickup1: pickup(1), pickup7: pickup(7), pickup30: pickup(30),
      pace: kpi(pace.variation.rooms, filtered ? "computed" : "observed", sources.reservationsAsOf, why("N-1") ?? why("carnet") ?? pace.reason, pace.comparedNights && pace.comparedNights < pace.nights ? `${pace.comparedNights} nuits comparables sur ${pace.nights}` : null),
    },
    nights, unavailable, meta: { computedAt: ctx.now().toISOString(), sources, forecastModel: modelVersion },
  });
}

/** Comportement des réservations, revenu net et répartition par segment et par canal. */
async function detail(ctx: HotelContext): Promise<ModuleResult> {
  const r = request(ctx);
  if (!r.ok) return r.result;
  const { period: { from, to }, today, filter } = r, { hotel } = ctx, cur = hotel.currency, filtered = isFiltered(filter);
  const start = [shiftDate(from, -364), shiftDate(today, -90)].sort()[0], end = to > today ? to : today;
  const pastEnd = to < today ? to : shiftDate(today, -1);
  const [book, settings, types, past, ahead] = await Promise.all([
    loadBook(ctx, start, end), loadDistributionSettings(ctx),
    readRows("Typologies", () => ctx.supabase.from("hotel_room_types").select("id,name,rooms_count").eq("hotel_id", hotel.id).order("rooms_count", { ascending: false }).order("id"), 500),
    from <= pastEnd ? loadNightlyPosition(ctx, from, pastEnd, { withLastYear: false }) : null,
    to >= today ? loadNightlyPosition(ctx, from > today ? from : today, to, { withLastYear: false }) : null,
  ]);
  if (past && !past.ok) return past.result;
  if (ahead && !ahead.ok) return ahead.result;
  const own = book.states.filter((s) => matches(s, filter)), asOf = book.exportAt;
  const rate = (channel: string) => commissionOnNet(channel, settings.commissions, settings.vatPct);
  const ly = book.reference ? await lastYearCheck(ctx, book, from, to) : { ok: false, reason: book.reason }, keep = lastYearKeeper(today, book.nowMs);
  const lastYear = (d: "segment" | "channel") => ly.ok ? roomsBy(d, own, shiftDate(from, -364), shiftDate(to, -364), keep) : null;
  const channels = mixBy("channel", own, from, to, cur, rate, lastYear("channel")), segments = mixBy("segment", own, from, to, cur, rate, lastYear("segment"));
  const period = own.length ? summarizeReservationPerformance(own, { asOf: new Date(book.nowMs).toISOString(), startDate: from, endDate: to, configuredReference: book.reference, hotelRoomCount: hotel.room_count, hotelCurrency: cur }).period : null;
  const none = book.reason ?? "Aucune réservation sur la période pour ce périmètre.";

  // Remontée en CA : mêmes instants que la remontée en chambres.
  const bookedNow = book.reference && to >= today ? dailyBook(own, from > today ? from : today, to, cur) : null;
  const pickupRevenue = Object.fromEntries(([1, 7, 30] as const).map((w) => {
    const old = book.back(w);
    if (!bookedNow || !old) return [w, null];
    const before = dailyBook(old.filter((s) => matches(s, filter)), from > today ? from : today, to, cur);
    return [w, sumKnown([...bookedNow], ([d, x]) => { const y = before.get(d)?.revenue; return x.revenue === null || y === null || y === undefined ? null : x.revenue - y; })];
  }));

  const pastNights = past?.ok ? past.value.nights : [], open = ahead?.ok ? ahead.value.nights : [], all = [...pastNights, ...open];
  const capacity = sumKnown(all, (n) => n.capacity), historyAsOf = past?.ok ? past.value.sources.historyAsOf : null;
  const channelCost = (rows: typeof channels) => ({ cost: sumKnown(rows.filter((c) => c.rooms > 0), (c) => c.commission), reason: rows.find((c) => c.rooms > 0 && c.commission === null)?.netReason ?? null });
  let cost: ReturnType<typeof distributionCost>, revenue: number | null;
  if (filtered) {
    const c = channelCost(channels);
    revenue = sumKnown(channels, (x) => x.revenue);
    cost = { cost: c.cost, nature: "computed", reason: c.cost === null ? c.reason ?? none : null, note: "Commissions saisies, canal par canal" };
  } else {
    const costly = pastNights.every((n) => n.distributionCost !== null), c = open.length ? channelCost(mixBy("channel", own, open[0].date, to, cur, rate, null)) : { cost: 0, reason: null };
    revenue = sumKnown(all, (n) => n.revenue);
    cost = distributionCost(all.map((n) => ({ past: n.past, revenue: n.revenue, cost: n.distributionCost })), costly ? open.length && !own.length ? null : c.cost : null, costly ? c.reason : "Coût absent sur une partie des nuits réalisées", settings.hotelPct);
  }
  const totalRevenue = sumKnown(all, (n) => n.totalRevenue), share = directShare(channels), noShow = noShowRate(own, shiftDate(today, -90), shiftDate(today, -1));
  const net = revenue === null || cost.cost === null || capacity === null || filtered ? null : calculateRevpar(Math.max(0, revenue - cost.cost), capacity);
  const mixAvailable = book.reference !== null;
  const names = (d: "segment" | "channel") => [...new Set(book.states.map((s) => (s[d] ?? "").trim() || UNKNOWN))].sort((a, b) => a.localeCompare(b, "fr"));
  return ok({
    period: r.period, currency: cur, filter, filtered,
    options: { roomTypes: types.map((t) => ({ id: t.id, name: t.name, rooms: t.rooms_count })), segments: names("segment"), channels: names("channel") },
    pickupRevenue,
    kpis: {
      distributionCost: kpi(cost.cost, cost.nature, cost.nature === "observed" ? historyAsOf : asOf, cost.reason, cost.note),
      netRevpar: kpi(net, cost.nature, asOf, filtered ? "Sans objet sous filtre : le RevPAR net se lit sur l'hôtel entier. L'ADR net par canal figure dans la répartition." : cost.reason ?? "RevPAR inconnu sur la période.", cost.note),
      trevpar: kpi(filtered || totalRevenue === null || capacity === null ? null : calculateTrevpar(totalRevenue, capacity), "observed", historyAsOf,
        filtered ? "Le chiffre d'affaires annexe n'est pas ventilé par typologie, segment ou canal." : open.length ? `Le chiffre d'affaires annexe ${open.length > 1 ? `des ${open.length} nuits` : "de la nuit"} à venir n'est pas connu.` : "Chiffre d'affaires total absent sur une partie des nuits réalisées."),
      goppar: kpi(null, "observed", null, "Les coûts d'exploitation ne sont pas importés dans FLOWTYM."),
      directShare: filter.channel !== null ? kpi(null, "observed", asOf, "Sans objet quand un seul canal est filtré.") : kpi(mixAvailable ? share.pct : null, "observed", asOf, book.reason ?? share.reason, share.note),
      leadTime: kpi(period?.leadTimeDays ?? null, "observed", asOf, period?.leadTimeMissingReason ? "Une réservation active n'a pas de date de réservation dans l'export." : none),
      los: kpi(period?.alosNights ?? null, "observed", asOf, none), cancellation: kpi(period?.cancellationRatePct ?? null, "observed", asOf, none),
      noShow: kpi(mixAvailable ? noShow.pct : null, "observed", asOf, book.reason ?? noShow.reason, noShow.pct === null ? null : `${noShow.noShow} nuitées no-show pour ${noShow.stayed} séjournées, 90 dernières nuits`),
    },
    mix: { segments: mixAvailable ? segments : [], channels: mixAvailable ? channels : [], reason: mixAvailable ? null : book.reason, lastYearReason: ly.ok ? null : ly.reason, lastYearNature: "computed" },
    meta: { computedAt: ctx.now().toISOString(), reservations: book.reference, reservationsAsOf: asOf },
  });
}

/** Atterrissage du mois en cours et du suivant : mêmes lectures et mêmes fonctions que budgets/landing. */
async function landing(ctx: HotelContext): Promise<ModuleResult> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), first = `${today.slice(0, 7)}-01`, months = [first, shiftMonth(first, 1)], to = monthEnd(months[1]);
  const [load, ly, refs] = await Promise.all([loadLandingNights(ctx, first, to), loadLandingNights(ctx, shiftMonth(first, -12), monthEnd(shiftMonth(months[1], -12))), loadBudgetReferences(ctx, months)]);
  if (!load.ok) return load.result;
  if (!ly.ok) return ly.result;
  if (!refs.ok) return dbError(refs.error, "Lecture du budget");
  const s = load.value.sources, asOf = s.reservationsAsOf;
  const flat = (p: Performance) => ({ rooms: p.rooms, revenue: p.revenue as number, capacity: p.capacity });
  const items = months.map((month) => {
    const l = landMonth(month, load.value.nights), n = landMonth(shiftMonth(month, -12), ly.value.nights.filter((x) => x.past)), usable = l.complete && l.landing.revenue !== null;
    const budget = refs.budget.months.get(month) ?? null, lastYear = n.complete && n.capacity !== null ? n.landing : null;
    const v = (p: Performance | null) => usable && p && p.revenue !== null ? decomposeVariance(flat(l.landing), flat(p)) : null;
    const scenarios = l.complete ? scenarioTotals(l.landing, l.spread, NIGHT_CORRELATION) : null, vb = v(budget), vl = v(lastYear);
    const why = l.missing.join(", ") || `${l.knownNights} nuits connues sur ${l.nights}`;
    return {
      month, nights: daysInMonth(month), knownNights: l.knownNights, complete: l.complete, missing: l.missing, realised: l.realised, onTheBooks: l.onTheBooks, toCome: l.toCome, landing: l.landing,
      low: scenarios?.pessimistic ?? null, high: scenarios?.optimistic ?? null, budget, lastYear,
      kpis: {
        monthLanding: kpi(usable ? l.landing.revenue : null, "forecast", asOf, why),
        budgetVariance: kpi(vb?.revenue ?? null, "forecast", asOf, budget ? why : "Aucun budget pour ce mois."),
        lastYearVariance: kpi(vl?.revenue ?? null, "forecast", asOf, lastYear ? why : "Réalisé du mois N-1 incomplet."),
      },
      variances: { budget: vb, lastYear: vl },
    };
  });
  return ok({ today, currency: ctx.hotel.currency, budgetLabel: refs.budget.labels.join(" ; ") || null, months: items, meta: { computedAt: ctx.now().toISOString(), sources: s, forecastModel: load.value.modelVersion, unavailable: load.value.unavailable } });
}

const ALERTS = "id,rule_code,score,priority,title,summary,facts,stay_from,stay_to,target_tab,nature,source,data_as_of,status";
async function settingsOf(ctx: HotelContext) {
  const { data } = await ctx.supabase.from("hotel_alert_settings").select("thresholds,disabled_rules").eq("hotel_id", ctx.hotel.id).maybeSingle();
  const p = parseThresholds(data?.thresholds ?? {}), fallback = parseThresholds({}) as Extract<ReturnType<typeof parseThresholds>, { ok: true }>;
  return { thresholds: p.ok ? p.value : fallback.value, disabled: ((data?.disabled_rules ?? []) as string[]).filter((r) => (ALERT_RULE_CODES as string[]).includes(r)) };
}
async function priorities(ctx: HotelContext): Promise<ModuleResult> {
  const settings = await settingsOf(ctx);
  const [input, alerts, groups, run] = await Promise.all([
    loadAlertInput(ctx, settings.thresholds, settings.disabled),
    readRows("Alertes", () => ctx.supabase.from("hotel_alerts").select(ALERTS).eq("hotel_id", ctx.hotel.id).neq("status", "resolved").order("score", { ascending: false }).order("id"), 5000),
    readRows("Groupes", () => ctx.supabase.from("hotel_group_requests").select("id,name,arrival,departure,room_nights,peak_rooms,option_date,status").eq("hotel_id", ctx.hotel.id).eq("status", "option").order("id"), 5000),
    ctx.supabase.from("hotel_alert_runs").select("evaluated_at").eq("hotel_id", ctx.hotel.id).order("evaluated_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (run.error) return dbError(run.error, "Lecture des évaluations");
  const found = findOpportunities(input, alerts);
  const ranked = rankPriorities([
    ...alertPriorities(alerts), ...found.items, ...(settings.disabled.includes("recommendations_expiring") ? [] : expiringRecommendations(input, alerts)),
    ...groupPriorities(groups.map((g) => ({ id: g.id, name: g.name, arrival: g.arrival, departure: g.departure, roomNights: Number(g.room_nights), peakRooms: Number(g.peak_rooms), optionDate: g.option_date, status: g.status })), input.today, ctx.hotel.room_count, input.asOf),
  ]);
  return ok({ ...ranked, evaluatedAt: run.data?.evaluated_at ?? null, canManage: isManager(ctx.profile), opportunitiesUnavailable: found.unavailable, horizonDays: settings.thresholds.horizonDays, meta: { computedAt: input.asOf } });
}

/** Âge de chaque source, avec les seuils d'alerte de l'hôtel. */
async function freshness(ctx: HotelContext): Promise<ModuleResult> {
  const { supabase, hotel } = ctx, today = hotelToday(ctx.now(), hotel.timezone), month = `${today.slice(0, 7)}-01`;
  const latest = (table: string, column: string) => supabase.from(table).select(column).eq("hotel_id", hotel.id).order(column, { ascending: false }).limit(1).maybeSingle();
  const [settings, jobs, reservation, history, manual, lighthouse, refs] = await Promise.all([
    settingsOf(ctx),
    supabase.from("hotel_parameters_profiles").select("demand_thresholds").eq("hotel_id", hotel.id).maybeSingle(),
    supabase.from("hotel_reservation_events").select("observed_at,source_system").eq("hotel_id", hotel.id).order("observed_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("hotel_historical_daily").select("stay_date,updated_at").eq("hotel_id", hotel.id).in("source_status", ["real", "imported"]).lt("stay_date", today).order("stay_date", { ascending: false }).limit(1).maybeSingle(),
    latest("hotel_competitor_rate_observations", "observed_at"), latest("lighthouse_rate_observations", "observed_at"),
    loadBudgetReferences(ctx, [month, shiftMonth(month, 1)]),
  ]);
  const failed = [reservation, history, manual, lighthouse].find((x) => x.error);
  if (failed) return dbError(failed.error, "Lecture de la fraîcheur des données");
  const age = (at: string | null) => at ? Math.max(0, (ctx.now().getTime() - Date.parse(at)) / 3_600_000) : null;
  const state = (h: number | null, limit: number) => h === null ? "missing" : h > limit ? "stale" : "fresh";
  const compset = [manual.data?.observed_at, lighthouse.data?.observed_at].filter(Boolean).sort().pop() ?? null, booked = reservation.data?.observed_at ?? null;
  const configured = jobs.data?.demand_thresholds?.pricing_v1?.reservation_reference_source_system ?? null;
  const lag = history.data ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${history.data.stay_date}T00:00:00Z`)) / 86_400_000) : null;
  const months = refs.ok ? refs.budget.months : new Map(), budgeted = months.has(month);
  return ok({ today, sources: [
    { key: "reservations", label: "Export PMS", at: booked, ageHours: age(booked), state: state(age(booked), settings.thresholds.staleReservationsHours), detail: booked ? `Source ${reservation.data.source_system}${configured && configured !== reservation.data.source_system ? `, la référence du carnet est ${configured}` : ""}. Signalé au-delà de ${settings.thresholds.staleReservationsHours} heures.` : "Aucune réservation importée.", tab: "sources" },
    { key: "history", label: "Historique", at: history.data?.updated_at ?? null, through: history.data?.stay_date ?? null, ageHours: null, state: lag === null ? "missing" : lag > 2 ? "stale" : "fresh", detail: lag === null ? "Aucun réalisé importé." : lag > 1 ? lag === 2 ? "1 nuit récente sans réalisé." : `${lag - 1} nuits récentes sans réalisé.` : "Réalisé complet jusqu'à hier.", tab: "sources" },
    { key: "compset", label: "Compset", at: compset, ageHours: age(compset), state: state(age(compset), settings.thresholds.staleCompsetHours), detail: compset ? `Dernier relevé concurrent. Signalé au-delà de ${settings.thresholds.staleCompsetHours} heures.` : "Aucun relevé concurrent.", tab: "compset" },
    { key: "budget", label: "Budget", at: null, ageHours: null, state: budgeted ? "fresh" : "missing", detail: budgeted ? `${refs.ok ? refs.budget.labels.join(" ; ") : ""}. ${months.size === 2 ? "Mois en cours et suivant couverts." : "Mois en cours couvert, mois suivant absent."}` : "Aucun budget pour le mois en cours.", tab: "budgets" },
  ], limits: { reservations: THRESHOLDS.staleReservationsHours.label, compset: THRESHOLDS.staleCompsetHours.label } });
}

const ROUTES: Record<string, (ctx: HotelContext) => Promise<ModuleResult>> = { overview, detail, landing, priorities, freshness };
export const commandCenterModule: HotelModule = async (ctx) => {
  if (ctx.method !== "GET") return null;
  if (Object.hasOwn(ROUTES, ctx.path)) {
    try { return await ROUTES[ctx.path](ctx); }
    catch (e) { if (e instanceof LoadError) return ko(e.message, e.status); throw e; }
  }
  if (ctx.path !== "nightly" && ctx.path !== "forecast") return null;
  const from = ctx.searchParams.get("from"), to = ctx.searchParams.get("to");
  if (!isIsoDate(from) || !isIsoDate(to)) return ko("Paramètres from et to obligatoires");
  if (ctx.path === "nightly") {
    const r = await loadNightlyPosition(ctx, from, to, { withExpected: true });
    return r.ok ? ok({ data: r.value }) : r.result;
  }
  const r = await loadDemandForecast(ctx, from, to);
  return r.ok ? ok({ data: r.value }) : r.result;
};
