/**
 * Exécution des outils RMS en lecture. Chaque outil appelle le module ou le chargeur déjà en place :
 * un chiffre de l'assistant est donc celui de l'écran correspondant. Aucune écriture.
 */
import { definitionOf, linkTo, TOOLS_VERSION, validateSchema, type Fact, type Missing, type ToolKey, type ToolOutput } from "../../_shared/assistantTools.ts";
import { occupancyOf, rankBy, summarizeNights, summarizePace, sumKnown } from "../../_shared/assistantSummary.ts";
import { untrusted } from "../../_shared/assistantText.ts";
import { daysBetween, shiftDate } from "../../_shared/demandForecast.ts";
import { calculateOccupancyPct, calculateVariationPoints } from "../../_shared/kpi.ts";
import { hotelToday, isIsoDate, ko, type HotelContext, type ModuleResult } from "../types.ts";
import { budgetsModule } from "../budgets.ts";
import { forecastingModule } from "../forecasting.ts";
import { loadAlertInput } from "./alertInputs.ts";
import { loadNightlyPosition } from "./nightly.ts";
import { LoadError } from "./operations.ts";
import { MARKET_TOOLS } from "./assistantMarketTools.ts";
import { fail, facts, missingOf, moduleGet, NO_EXPORT, NO_LY, quote, reservationLabel as label, shared, type Executor, type Json, type Run, type ToolCache, type ToolInput } from "./assistantToolKit.ts";

const nightly = (run: Run) => shared(run.cache, `nightly/${run.input.from}/${run.input.to}`, async () => {
  const r = await loadNightlyPosition(run.ctx, run.input.from, run.input.to);
  return r.ok ? r.value : fail(r.result);
});

const position: Executor = async (run) => {
  const p = await nightly(run), s = summarizeNights(p.nights), past = p.to < p.today, future = p.from >= p.today;
  const source = past ? "Historique importé" : future ? label(p.sources.reservations) : `Historique importé et ${label(p.sources.reservations) ?? "carnet"}`, as_of = past ? p.sources.historyAsOf : p.sources.reservationsAsOf;
  const f = facts(run, { source, as_of, from: p.from, to: p.to, tab: "command" }), what = past ? "réalisé" : future ? "au carnet" : "réalisé et carnet";
  const why = { reason: s.oversold ? `${s.oversold} nuit(s) avec plus de chambres vendues que de chambres vendables : total non calculé` : p.unavailable.find((u) => ["carnet", "réalisé"].includes(u.field))?.reason ?? "Aucune nuit connue sur la période" };
  const out: Fact[] = [
    f("position.nights", "Nuits de la période", s.nights, "nights"), f("position.known", "Nuits connues", s.known, "nights"), f("position.compared", "Nuits comparées à N-1", s.compared, "nights", { nature: "computed" }),
    f("position.rooms", `Chambres (${what})`, s.current?.roomNightsSold, "rooms", why), f("position.occupancy", `Occupation (${what})`, s.current?.occupancyPct, "pct", { ...why, nature: "computed" }),
    f("position.adr", `Prix moyen HT (${what})`, s.current?.adr, "money", { ...why, nature: "computed" }), f("position.revpar", `RevPAR (${what})`, s.current?.revpar, "money", { ...why, nature: "computed" }),
    f("position.revenue", `Revenu hébergement HT (${what})`, s.current?.roomRevenueNet, "money", why),
    f("position.ly_occupancy", "Occupation N-1 finale", s.lastYear?.occupancyPct, "pct", { nature: "computed", source: "Historique importé", reason: NO_LY }), f("position.ly_adr", "Prix moyen N-1 final", s.lastYear?.adr, "money", { nature: "computed", source: "Historique importé", reason: NO_LY }),
    f("position.ly_revenue", "Revenu N-1 final", s.lastYear?.roomRevenueNet, "money", { source: "Historique importé", reason: NO_LY }),
    f("position.var_occupancy", "Écart d'occupation avec N-1 final", s.variation.occupancyPoints, "pts", { nature: "computed", reason: NO_LY }), f("position.var_adr", "Écart de prix moyen avec N-1 final", s.variation.adrPct, "pct", { nature: "computed", reason: NO_LY }),
    f("position.var_revenue", "Écart de revenu avec N-1 final", s.variation.revenuePct, "pct", { nature: "computed", reason: NO_LY }),
  ];
  for (const [key, order, name] of [["low", "asc", "creuse"], ["high", "desc", "remplie"]] as const) rankBy(p.nights, occupancyOf, order, 5).forEach((n, i) => {
    const at = { from: n.date, to: n.date, nature: "computed" as const };
    out.push(f(`position.${key}.${i + 1}.occupancy`, `Occupation, nuit la plus ${name} n° ${i + 1}`, occupancyOf(n), "pct", at), f(`position.${key}.${i + 1}.left`, "Chambres libres", n.rooms === null || n.capacity === null ? null : Math.max(0, n.capacity - n.rooms - n.heldRooms), "rooms", at));
  });
  return { facts: out, rows: p.nights.map((n) => ({ date: n.date, past: n.past, capacity: n.capacity, rooms: n.rooms, revenue: n.revenue, last_year_rooms: n.lastYear?.rooms ?? null })), unavailable: missingOf(p.unavailable.filter((u) => ["carnet", "réalisé"].includes(u.field))), tabs: ["command"] };
};

const pickup: Executor = async (run) => {
  const p = await nightly(run), nights = p.nights.filter((n) => !n.past), f = facts(run, { source: label(p.sources.reservations), as_of: p.sources.reservationsAsOf, from: nights[0]?.date ?? p.from, to: p.to, tab: "command", nature: "computed" });
  const past = nights.length ? NO_EXPORT : "Période passée : la remontée se lit sur les nuits à venir";
  const out: Fact[] = ([["1", "pickup1"], ["7", "pickup7"], ["30", "pickup30"]] as const).map(([d, key]) => f(`pickup.d${d}`, `Chambres nettes depuis ${d} jour${d === "1" ? "" : "s"}`, sumKnown(nights.map((n) => n[key])).total, "rooms", { reason: past }));
  out.push(f("pickup.revenue7", "Revenu net gagné depuis 7 jours", sumKnown(nights.map((n) => n.pickupRevenue7)).total, "money", { reason: past }));
  for (const [key, days, name] of [["pickup1", "d1", "1 jour"], ["pickup7", "d7", "7 jours"]] as const) for (const [side, order] of [["up", "desc"], ["down", "asc"]] as const) {
    rankBy(nights.filter((n) => side === "up" ? (n[key] ?? 0) > 0 : (n[key] ?? 0) < 0), (n) => n[key], order, 3).forEach((n, i) => out.push(f(`pickup.${days}.${side}.${i + 1}`, `Mouvement net depuis ${name}`, n[key], "rooms", { from: n.date, to: n.date })));
  }
  return { facts: out, rows: nights.map((n) => ({ date: n.date, pickup_1d: n.pickup1, pickup_7d: n.pickup7, pickup_30d: n.pickup30 })), unavailable: missingOf(p.unavailable.filter((u) => u.field === "carnet" || u.field.startsWith("remontée"))), tabs: ["command"] };
};

const pace: Executor = async (run) => {
  const p = await nightly(run), nights = p.nights.filter((n) => !n.past), s = summarizePace(nights), f = facts(run, { source: label(p.sources.reservations), as_of: p.sources.reservationsAsOf, from: nights[0]?.date ?? p.from, to: p.to, tab: "command", nature: "computed" });
  const why = { reason: nights.length ? "Aucun carnet N-1 au même délai : importez les carnets historiques" : "Période passée : l'avance se lit sur les nuits à venir" };
  const gap = (n: (typeof nights)[number]) => n.rooms === null || !n.lastYearSameLead ? null : n.rooms - n.lastYearSameLead.rooms;
  const out = [f("pace.compared", "Nuits comparées au même délai", s.compared, "nights"), f("pace.rooms", "Chambres au carnet, nuits comparées", s.rooms, "rooms", { ...why, nature: "observed" }), f("pace.reference", "Chambres au carnet N-1 au même délai", s.reference, "rooms", { ...why, nature: "observed", source: "Carnets historiques importés" }),
    f("pace.delta", "Écart de chambres au même délai", s.roomsDelta, "rooms", why), f("pace.pct", "Écart au même délai", s.pct, "pct", why)];
  rankBy(nights.filter((n) => (gap(n) ?? 0) < 0), gap, "asc", 3).forEach((n, i) => out.push(f(`pace.behind.${i + 1}`, "Retard au même délai", gap(n), "rooms", { from: n.date, to: n.date })));
  rankBy(nights.filter((n) => (gap(n) ?? 0) > 0), gap, "desc", 3).forEach((n, i) => out.push(f(`pace.ahead.${i + 1}`, "Avance au même délai", gap(n), "rooms", { from: n.date, to: n.date })));
  return { facts: out, rows: nights.map((n) => ({ date: n.date, rooms: n.rooms, last_year_same_lead_rooms: n.lastYearSameLead?.rooms ?? null })), unavailable: s.compared ? [] : [{ field: "carnet N-1", reason: why.reason }], tabs: ["command"] };
};

const landing: Executor = async (run) => {
  const { year, month } = run.input as { year: number; month?: number }, b = await moduleGet(run, "budgets", budgetsModule, "landing", { year: String(year) });
  const key = month ? `${year}-${String(month).padStart(2, "0")}-01` : null, m = key ? b.months.find((x: Json) => x.month === key) : b.total;
  const from = key ?? `${year}-01-01`, to = key ? shiftDate(shiftDate(`${key.slice(0, 8)}28`, 4).slice(0, 8) + "01", -1) : `${year}-12-31`, src = b.meta.sources;
  const f = facts(run, { source: "Réalisé, carnet et prévision", as_of: src.reservationsAsOf ?? src.historyAsOf, from, to, tab: "budgets", nature: "forecast" });
  const gaps: Missing[] = (m?.missing ?? []).map((x: Json) => ({ field: "atterrissage", reason: untrusted(typeof x === "string" ? x : x.reason, 500) })), known = m && (key ? m.complete : m.knownNights > 0);
  const why = { reason: gaps[0]?.reason ?? "Réalisé, carnet ou prévision absents sur la période" }, v = m?.variances?.budget, ly = m?.variances?.lastYear;
  const noBudget = { nature: "computed" as const, reason: b.references.budget?.reason ?? "Aucun budget saisi ou importé pour cette période" }, noLy = { nature: "computed" as const, reason: b.references.lastYear?.reason ?? NO_LY };
  const budget = key ? m?.references?.budget?.revenue : v?.reference?.revenue, lyRevenue = key ? m?.references?.lastYear?.revenue : ly?.reference?.revenue, L = known ? m.landing : null;
  const out = [
    f("landing.revenue", "Atterrissage du revenu hébergement HT", L?.revenue, "money", why), f("landing.occupancy", "Occupation à l'atterrissage", L?.occupancyPct, "pct", { reason: L ? "Capacité inconnue sur une partie de la période" : why.reason }), f("landing.adr", "Prix moyen à l'atterrissage", L?.adr, "money", why),
    f("landing.revpar", "RevPAR à l'atterrissage", L?.revpar, "money", { reason: L ? "Capacité inconnue sur une partie de la période" : why.reason }), f("landing.realised", "Déjà réalisé", m?.realised?.revenue, "money", { ...why, nature: "observed", source: "Historique importé" }),
    f("landing.booked", "Au carnet", m?.onTheBooks?.revenue, "money", { ...why, nature: "observed", source: label(src.reservations) }), f("landing.to_come", "Reste à vendre prévu", m?.toCome?.revenue, "money", why),
    f("landing.low", "Scénario prudent", m?.scenarios?.pessimistic?.revenue, "money", { reason: key ? why.reason : "Scénarios calculés par mois" }), f("landing.high", "Scénario haut", m?.scenarios?.optimistic?.revenue, "money", { reason: key ? why.reason : "Scénarios calculés par mois" }),
    f("landing.budget", "Budget", budget, "money", { nature: "hypothesis", source: b.references.budget?.label ? untrusted(b.references.budget.label) : null, reason: noBudget.reason }), f("landing.budget_gap", "Écart au budget", v?.revenue, "money", noBudget), f("landing.budget_pct", "Écart au budget", v?.revenuePct, "pct", noBudget),
    f("landing.budget_occupancy", "Écart d'occupation au budget", v?.occupancyPoints, "pts", noBudget), f("landing.budget_adr", "Écart de prix moyen au budget", v?.adrPct, "pct", noBudget), f("landing.budget_volume", "Effet volume face au budget", v?.volumeEffect, "money", noBudget), f("landing.budget_price", "Effet prix face au budget", v?.priceEffect, "money", noBudget),
    f("landing.ly", "Revenu N-1", lyRevenue, "money", { ...noLy, nature: "observed", source: "Historique importé" }), f("landing.ly_gap", "Écart à N-1", ly?.revenue, "money", noLy), f("landing.ly_pct", "Écart à N-1", ly?.revenuePct, "pct", noLy), f("landing.ly_occupancy", "Écart d'occupation à N-1", ly?.occupancyPoints, "pts", noLy), f("landing.ly_adr", "Écart de prix moyen à N-1", ly?.adrPct, "pct", noLy),
    f("landing.ly_volume", "Effet volume face à N-1", ly?.volumeEffect, "money", noLy), f("landing.ly_price", "Effet prix face à N-1", ly?.priceEffect, "money", noLy),
  ];
  if (!key) out.push(f("landing.budget_months", "Mois comparés au budget", v?.months, "count", noBudget), f("landing.ly_months", "Mois comparés à N-1", ly?.months, "count", noLy));
  if (budget === undefined || budget === null) gaps.push({ field: "budget", reason: noBudget.reason });
  return { period: { from, to }, facts: out, tabs: ["budgets"], unavailable: gaps, rows: (key ? [m] : b.months).filter(Boolean).map((x: Json) => ({ month: x.month, landing_revenue: x.complete ? x.landing?.revenue ?? null : null, budget_revenue: x.references?.budget?.revenue ?? null, last_year_revenue: x.references?.lastYear?.revenue ?? null })) };
};

const forecast: Executor = async (run) => {
  const from = run.input.from < run.today ? run.today : run.input.from, r = await moduleGet(run, "forecasting", forecastingModule, "", { from, to: run.input.to }), t = r.total;
  const f = facts(run, { source: `Modèle ${r.modelVersion}`, as_of: r.sources.reservationsAsOf ?? r.asOf, from, to: r.to, tab: "forecasting", nature: "forecast" }), pct = (n: Json, v: number | null) => v === null || !n.capacity ? null : calculateOccupancyPct(Math.min(v, n.capacity), n.capacity);
  const why = { reason: r.nights.find((n: Json) => n.p50 === null)?.reason ?? "Historique comparable insuffisant" }, full = t.forecastNights > 0 ? t : null;
  const out = [f("forecast.nights", "Nuits prévues", t.forecastNights, "nights"), f("forecast.period_nights", "Nuits de la période", t.nights, "nights", { nature: "observed" }), f("forecast.rooms", "Chambres prévues", full?.roomNights, "rooms", why), f("forecast.occupancy", "Occupation prévue", full?.occupancyPct, "pct", why), f("forecast.adr", "Prix moyen prévu", full?.adr, "money", why), f("forecast.revenue", "Revenu hébergement prévu HT", full?.revenue, "money", why),
    f("forecast.booked", "Déjà au carnet", t.onTheBooks, "rooms", { nature: "observed", source: label(r.sources.reservations), reason: "Carnet inconnu" }), f("forecast.compared", "Nuits comparées à N-1", t.comparedNights, "nights", { nature: "computed" }),
    f("forecast.var_occupancy", "Écart d'occupation prévu avec N-1 final", t.occupancyVariationPoints, "pts", { reason: NO_LY }), f("forecast.var_adr", "Écart de prix moyen prévu avec N-1 final", t.adrVariationPct, "pct", { reason: NO_LY }), f("forecast.var_revenue", "Écart de revenu prévu avec N-1 final", t.revenueVariationPct, "pct", { reason: NO_LY })];
  if (r.nights.length === 1) for (const [k, name] of [["p10", "Fourchette basse"], ["p50", "Demande prévue"], ["p90", "Fourchette haute"]]) out.push(f(`forecast.${k}`, name, r.nights[0][k], "rooms", why));
  for (const [key, order] of [["low", "asc"], ["high", "desc"]] as const) rankBy(r.nights as Json[], (n: Json) => pct(n, n.p50), order, 5).forEach((n: Json, i) => out.push(
    f(`forecast.${key}.${i + 1}.occupancy`, "Occupation prévue", pct(n, n.p50), "pct", { from: n.date, to: n.date }), f(`forecast.${key}.${i + 1}.booked`, "Occupation au carnet", n.onTheBooks === null ? null : pct(n, n.onTheBooks), "pct", { from: n.date, to: n.date, nature: "computed" }),
    f(`forecast.${key}.${i + 1}.gap_ly`, "Écart avec N-1 final", n.lastYear ? calculateVariationPoints(pct(n, n.p50), pct(n.lastYear, n.lastYear.rooms)) : null, "pts", { from: n.date, to: n.date, reason: NO_LY })));
  return { period: { from, to: r.to }, facts: out, quotes: [quote("forecast.evidence", r.evidence.text)], tabs: ["forecasting"], unavailable: missingOf(r.unavailable.filter((u: Json) => !String(u.field).startsWith("remontée"))),
    rows: r.nights.map((n: Json) => ({ date: n.date, capacity: n.capacity, on_the_books: n.onTheBooks, p10: n.p10, p50: n.p50, p90: n.p90 })) };
};

const forecastAccuracy: Executor = async (run) => {
  const [r, drift] = await Promise.all([moduleGet(run, "forecasting", forecastingModule, "", { days: "30" }), moduleGet(run, "forecasting", forecastingModule, "drift")]), buckets: Json[] = r.diagnostics?.buckets ?? [];
  const facts_: Fact[] = [];
  for (const b of buckets) {
    const p = b.conclusive ? b.procedure : null, k = String(b.bucket).replace(/[^\d]+/g, "_").replace(/_$/, ""), f = facts(run, { source: `Rejeu du passé, modèle ${r.modelVersion}`, as_of: r.asOf, from: b.evaluatedFrom, to: b.evaluatedTo, tab: "forecasting", nature: "computed" }), why = { reason: "Moins de nuits vérifiables que le minimum exigé" };
    facts_.push(f(`accuracy.${k}.wape`, `Erreur moyenne, ${b.bucket} jours avant`, p?.wape, "pct", why), f(`accuracy.${k}.bias`, `Biais, ${b.bucket} jours avant`, p?.biasPct, "pct", why), f(`accuracy.${k}.coverage`, `Réalisé dans la fourchette, ${b.bucket} jours avant`, p?.coveragePct, "pct", { ...why, digits: 0 }), f(`accuracy.${k}.nights`, "Nuits vérifiées", b.procedure?.nights, "nights", why));
  }
  const f = facts(run, { source: "Prévisions émises", as_of: r.asOf, from: drift.from, to: drift.to, tab: "forecasting", nature: "computed" });
  facts_.push(f("accuracy.history", "Nuits d'historique utilisées", r.sources.historyNights, "nights", { source: "Historique importé", from: r.sources.historyFrom, to: r.sources.historyThrough }), f("accuracy.issued", "Prévisions émises et vérifiées", drift.issuedForecasts, "count"));
  const inconclusive = buckets.filter((b) => !b.conclusive).map((b) => ({ field: `précision à ${b.bucket} jours`, reason: "Historique insuffisant pour conclure" }));
  return { facts: facts_, quotes: [quote("accuracy.evidence", r.evidence.text), quote("accuracy.drift", drift.status === "effectif_insuffisant" ? "Dérive non mesurée : trop peu de prévisions émises ont été vérifiées par le réalisé." : drift.status === "reference_absente" ? "Dérive non mesurée : aucun backtest concluant à comparer." : drift.status === "derive" ? "Dérive détectée sur les prévisions émises." : "Aucune dérive détectée sur les prévisions émises.")],
    rows: buckets.map((b) => ({ horizon_days: String(b.bucket), wape_pct: b.conclusive ? b.procedure?.wape ?? null : null, bias_pct: b.conclusive ? b.procedure?.biasPct ?? null : null, coverage_pct: b.conclusive ? b.procedure?.coveragePct ?? null : null, nights: b.procedure?.nights ?? null })), unavailable: buckets.length ? inconclusive : [{ field: "précision", reason: "Aucun historique à rejouer" }], tabs: ["forecasting"] };
};

const dataFreshness: Executor = async (run) => {
  const [a, r] = await Promise.all([shared(run.cache, "alertInput", () => loadAlertInput(run.ctx)), moduleGet(run, "forecasting", forecastingModule, "", { days: "30" })]);
  const f = facts(run, { tab: "sources" }), at = (v: string | null) => v ? Date.parse(v) : null, age = (v: string | null) => v ? Math.floor((run.ctx.now().getTime() - Date.parse(v)) / 86_400_000) : null;
  const out = [f("freshness.reservations", "Dernier carnet importé", at(a.reservationsAsOf), "datetime", { source: label(r.sources.reservations), as_of: a.reservationsAsOf, reason: a.reservationsUnavailable ?? "Aucun carnet importé" }), f("freshness.reservations_age", "Ancienneté du carnet", age(a.reservationsAsOf), "days", { nature: "computed", as_of: a.reservationsAsOf, reason: "Aucun carnet importé" }),
    f("freshness.compset", "Dernier relevé des concurrents", at(a.compsetAsOf), "datetime", { source: "Relevés concurrents", as_of: a.compsetAsOf, tab: "compset", reason: "Aucun relevé depuis 21 jours" }), f("freshness.compset_age", "Ancienneté des relevés concurrents", age(a.compsetAsOf), "days", { nature: "computed", as_of: a.compsetAsOf, tab: "compset", reason: "Aucun relevé depuis 21 jours" }),
    f("freshness.history", "Nuits d'historique", r.sources.historyNights, "nights", { source: "Historique importé", from: r.sources.historyFrom, to: r.sources.historyThrough }), f("freshness.missing", "Données manquantes", a.missing.length, "count", { nature: "computed", source: "Contrôles de données" }), f("freshness.failed", "Imports incomplets ou en échec depuis 14 jours", a.failedJobs.length, "count", { source: "Journal des imports", tab: "connectors" })];
  return { facts: out, rows: a.missing.map((m) => ({ field: m.label, critical: !!m.critical, tab: m.tab })), tabs: ["sources", ...new Set(a.missing.map((m) => m.tab))].filter((t, i, l) => l.indexOf(t) === i), unavailable: missingOf(a.missing),
    quotes: a.failedJobs.slice(0, 5).map((j, i) => quote(`freshness.job.${i + 1}`, `${j.source}, ${j.type} : ${j.status === "failed" ? "échec" : "partiel"}`, "external")) };
};

const EXECUTORS: Record<ToolKey, Executor> = { "rms.position": position, "rms.pickup": pickup, "rms.pace": pace, "rms.landing": landing, "rms.forecast": forecast, "rms.forecast_accuracy": forecastAccuracy, "rms.data_freshness": dataFreshness, ...MARKET_TOOLS };

/** Contrôle d'entrée : le schéma d'abord, puis ce qu'il ne sait pas dire (dates réelles, ordre, longueur). */
export function checkInput(key: ToolKey, input: unknown): string[] {
  const d = definitionOf(key), errors = validateSchema(d.input, input, "entrée"), i = input as ToolInput;
  if (errors.length) return errors;
  for (const k of ["from", "to", "date"] as const) if (i[k] !== undefined && !isIsoDate(i[k])) errors.push(`entrée.${k} : date inexistante`);
  if (!errors.length && d.maxNights) {
    if (i.from > i.to) errors.push("entrée : la période se termine avant de commencer");
    else if (daysBetween(i.from, i.to) + 1 > d.maxNights) errors.push(`entrée : ${d.maxNights} nuits au plus`);
  }
  return errors;
}
export async function runTool(ctx: HotelContext, key: ToolKey, input: ToolInput, cache: ToolCache = new Map()): Promise<ToolOutput> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), p = await EXECUTORS[key]({ ctx, input, today, cache }), unavailable = p.unavailable ?? [], links = p.tabs.map(linkTo);
  const answered = p.facts.some((f) => f.value !== null) || p.rows.length > 0;
  return { tool: key, version: TOOLS_VERSION, hotel_id: ctx.hotel.id, generated_at: ctx.now().toISOString(), today, currency: ctx.hotel.currency, timezone: ctx.hotel.timezone, period: p.period === undefined ? input.from ? { from: input.from, to: input.to } : null : p.period,
    status: !answered ? "unavailable" : unavailable.length || p.facts.some((f) => f.value === null) ? "partial" : "ok", facts: p.facts, rows: p.rows, quotes: p.quotes ?? [], unavailable, links, proposals: p.proposals ?? [] };
}
export const toolError = (e: unknown): ModuleResult => { if (e instanceof LoadError) return ko(e.message, e.status); throw e; };
