/** Prévision de demande : lecture en direct, émission figée, backtest, dérive. Voir docs/api/forecasting.md. */
import { DEMAND_MODEL_VERSION, daysBetween, shiftDate, type DemandForecast } from "../_shared/demandForecast.ts";
import { FORECAST_MODELS, MODEL_PARAMETERS } from "../_shared/forecastModels.ts";
import { HORIZON_BUCKETS, type BacktestDiagnostics, type BucketDiagnostics, type BucketKey } from "../_shared/forecastBacktest.ts";
import { DRIFT_RULE, evaluateDrift, summarizeByMonth, summarizeForecast, type ForecastRow, type IssuedNight } from "../_shared/forecastDrift.ts";
import { readAllPages, truncatedReadMessage } from "../_shared/pagedRead.ts";
import { loadDemandForecast, loadNightlyPosition, type NightlyPosition } from "./lib/nightly.ts";
import { dbError, hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const MODEL_NAME = "demand_365";
const MAX_LEAD = 365;
const round = (v: number | null | undefined, digits = 2): number | null => v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(digits));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = ForecastRow & Omit<DemandForecast["nights"][number], "capacity" | "date" | "p10" | "p50" | "p90" | "adr" | "revenue">;
function toRows(forecast: DemandForecast, position: NightlyPosition): Row[] {
  const at = new Map(position.nights.map((n) => [n.date, n]));
  return forecast.nights.map((n) => {
    const p = at.get(n.date);
    return { ...n, capacity: p?.capacity ?? null, onTheBooks: p?.rooms ?? null, expectedOnTheBooks: p?.expectedRooms ?? null, lastYear: p?.lastYear ? { rooms: p.lastYear.rooms, revenue: p.lastYear.revenue, capacity: p.lastYear.capacity } : null };
  });
}

/** Libellé commun : ce que valent les mesures de précision sur les données de cet hôtel. */
function evidence(position: NightlyPosition | null, source: string | null) {
  const synthetic = (source ?? position?.sources.reservations ?? "").startsWith("synthetic");
  return synthetic
    ? { level: "synthetique", text: "Données synthétiques : ces mesures prouvent que le calcul fonctionne, pas que la prévision est juste pour un hôtel réel." }
    : { level: "implemente", text: "Mesures faites sur l'historique importé de cet hôtel. Le modèle n'est pas « validé statistiquement » : aucun protocole d'évaluation n'a été fixé à l'avance." };
}
const sourcesOf = (f: DemandForecast, p: NightlyPosition) => ({
  ...p.sources, historyFrom: f.historyFrom ?? null, historyThrough: f.historyThrough ?? null, historyNights: f.historyNights,
  censoredNights: f.censoredNights ?? 0, onTheBooksHistoryLeads: f.onTheBooksHistory ?? 0,
});

async function live(ctx: HotelContext): Promise<ModuleResult> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), max = shiftDate(today, MAX_LEAD);
  // `days` évite au navigateur de deviner la date de l'hôtel (fuseau) ; from/to pour une période choisie.
  const days = Number(ctx.searchParams.get("days") ?? 30);
  if (!Number.isInteger(days) || days < 1 || days > MAX_LEAD + 1) return ko("Le paramètre days va de 1 à 366");
  const from = ctx.searchParams.get("from") ?? today, to = ctx.searchParams.get("to") ?? shiftDate(from, days - 1);
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) return ko("Dates from et to invalides");
  if (from < today || to > max) return ko(`La prévision va d'aujourd'hui (${today}) au ${max}`, 400, { code: "OUT_OF_HORIZON", min: today, max });
  const r = await loadDemandForecast(ctx, from, to);
  if (!r.ok) return r.result;
  const rows = toRows(r.value, r.position), unavailable = r.position.unavailable.filter((u) => !u.field.startsWith("remontée")), through = r.value.historyThrough;
  if (through && daysBetween(through, today) > 7) unavailable.unshift({ field: "historique", reason: `Dernière nuit réalisée importée : ${through}. Les nuits suivantes manquent : le niveau récent de la demande est mal connu.` });
  return ok({
    from, to, today, asOf: ctx.now().toISOString(), nature: "forecast", currency: ctx.hotel.currency, canManage: isManager(ctx.profile),
    modelVersion: r.value.modelVersion, models: FORECAST_MODELS, nights: rows, months: summarizeByMonth(rows), total: summarizeForecast("total", rows),
    diagnostics: r.value.diagnostics ?? null, evidence: evidence(r.position, null), sources: sourcesOf(r.value, r.position), unavailable,
  });
}

/** Premier usage d'une version : inscrit au registre, sans jamais modifier une ligne existante. */
async function registerModel(ctx: HotelContext) {
  const { error } = await ctx.supabase.from("demand_model_versions").upsert({
    organization_id: ctx.hotel.organization_id, hotel_id: ctx.hotel.id, model_name: MODEL_NAME, model_version: DEMAND_MODEL_VERSION,
    catalogue: FORECAST_MODELS, parameters: { ...MODEL_PARAMETERS, buckets: HORIZON_BUCKETS }, created_by: ctx.profile.id,
  }, { onConflict: "hotel_id,model_name,model_version", ignoreDuplicates: true });
  return error;
}
const compactBuckets = (d: BacktestDiagnostics | undefined) => (d?.buckets ?? []).map((b) => ({
  bucket: b.bucket, chosen: b.chosen, conclusive: b.conclusive, weights: b.weights, residuals: b.residuals, wape: b.procedure.wape, nights: b.procedure.nights, coveragePct: b.procedure.coveragePct,
}));

/** Émet la prévision du jour (366 nuits). Appelable aussi par l'automatisation. Idempotent par jour et version. */
export async function issueForecast(ctx: HotelContext): Promise<ModuleResult> {
  if (!isManager(ctx.profile)) return ko("Seul un revenue manager peut émettre une prévision", 403);
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), to = shiftDate(today, MAX_LEAD);
  const existing = await ctx.supabase.from("demand_forecast_issues").select("id").eq("hotel_id", ctx.hotel.id).eq("origin_date", today).eq("model_version", DEMAND_MODEL_VERSION).maybeSingle();
  if (existing.error) return dbError(existing.error, "Lecture des prévisions émises");
  if (existing.data) return ok({ issueId: existing.data.id, created: false, originDate: today, modelVersion: DEMAND_MODEL_VERSION });
  const r = await loadDemandForecast(ctx, today, to);
  if (!r.ok) return r.result;
  const rows = toRows(r.value, r.position), usable = rows.filter((n) => n.p50 !== null).length;
  if (!usable) return ko(`Rien à émettre : ${rows[0]?.reason ?? "aucune nuit prévisible"}`, 422, { code: "NO_FORECAST" });
  const registryError = await registerModel(ctx);
  if (registryError) return dbError(registryError, "Inscription du modèle au registre");
  const { data, error } = await ctx.supabase.rpc("issue_demand_forecast", {
    p_hotel_id: ctx.hotel.id,
    p_issue: {
      origin_date: today, model_version: DEMAND_MODEL_VERSION, horizon_start: today, horizon_end: to, history_nights: r.value.historyNights, history_through: r.value.historyThrough ?? null,
      reservations_source: r.position.sources.reservations, reservations_as_of: r.position.sources.reservationsAsOf,
      parameters: { buckets: compactBuckets(r.value.diagnostics), nightsForecast: usable, unavailable: r.position.unavailable, historySource: r.position.sources.historyAsOf },
    },
    p_nights: rows.map((n) => ({
      stay_date: n.date, capacity: Math.round(n.capacity ?? 0), rooms_otb: n.onTheBooks === null ? null : Math.round(n.onTheBooks), expected_rooms_otb: round(n.expectedOnTheBooks),
      p10: round(n.p10), p50: round(n.p50), p90: round(n.p90), unconstrained: round(n.unconstrained), adr: round(n.adr), revenue: round(n.revenue),
      model: n.model, interval_basis: n.intervalBasis, reason: n.reason,
    })),
  });
  if (error) return dbError(error, "Émission de la prévision");
  const row = Array.isArray(data) ? data[0] : data;
  return ok({ issueId: row.issue_id, created: row.created, originDate: today, modelVersion: DEMAND_MODEL_VERSION, nightsForecast: usable }, row.created ? 201 : 200);
}

const ISSUE_COLUMNS = "id,origin_date,model_version,issued_at,horizon_start,horizon_end,history_nights,history_through,reservations_source,reservations_as_of,parameters";
// deno-lint-ignore no-explicit-any
const issueHeader = (r: any) => ({
  id: r.id, originDate: r.origin_date, modelVersion: r.model_version, issuedAt: r.issued_at, from: r.horizon_start, to: r.horizon_end, historyNights: r.history_nights,
  historyThrough: r.history_through, reservationsSource: r.reservations_source, reservationsAsOf: r.reservations_as_of, nightsForecast: r.parameters?.nightsForecast ?? null,
});
async function listIssues(ctx: HotelContext): Promise<ModuleResult> {
  const before = ctx.searchParams.get("before");
  if (before !== null && !isIsoDate(before)) return ko("Paramètre before invalide");
  let q = ctx.supabase.from("demand_forecast_issues").select(ISSUE_COLUMNS).eq("hotel_id", ctx.hotel.id).order("origin_date", { ascending: false }).order("id").limit(31);
  if (before) q = q.lt("origin_date", before);
  const { data, error } = await q;
  if (error) return dbError(error, "Lecture des prévisions émises");
  return ok({ issues: data.slice(0, 30).map(issueHeader), nextBefore: data.length > 30 ? data[29].origin_date : null });
}
async function oneIssue(ctx: HotelContext, id: string): Promise<ModuleResult> {
  if (!UUID.test(id)) return ko("Prévision introuvable", 404);
  const { data, error } = await ctx.supabase.from("demand_forecast_issues").select(ISSUE_COLUMNS).eq("hotel_id", ctx.hotel.id).eq("id", id).maybeSingle();
  if (error) return dbError(error, "Lecture de la prévision émise");
  if (!data) return ko("Prévision introuvable", 404);
  const nights = await ctx.supabase.from("demand_forecast_issue_nights").select("stay_date,lead_days,capacity,rooms_otb,p10,p50,p90,adr,revenue,model,interval_basis,reason").eq("issue_id", id).order("stay_date").limit(367);
  if (nights.error) return dbError(nights.error, "Lecture de la prévision émise");
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), last = shiftDate(today, -1);
  const to = data.horizon_end < last ? data.horizon_end : last;
  let realised = new Map<string, { rooms: number | null; revenue: number | null }>();
  if (data.horizon_start <= to) {
    const p = await loadNightlyPosition(ctx, data.horizon_start, to, { withLastYear: false });
    if (!p.ok) return p.result;
    realised = new Map(p.value.nights.map((n) => [n.date, { rooms: n.rooms, revenue: n.revenue }]));
  }
  // deno-lint-ignore no-explicit-any
  const rows = (nights.data as any[]).map((n) => {
    const a = realised.get(n.stay_date), p50 = n.p50 === null ? null : Number(n.p50);
    return {
      date: n.stay_date, leadDays: n.lead_days, capacity: n.capacity, onTheBooks: n.rooms_otb, p10: n.p10 === null ? null : Number(n.p10), p50, p90: n.p90 === null ? null : Number(n.p90),
      adr: n.adr === null ? null : Number(n.adr), revenue: n.revenue === null ? null : Number(n.revenue), model: n.model, reason: n.reason,
      actualRooms: a?.rooms ?? null, actualRevenue: a?.revenue ?? null, error: a?.rooms === null || a?.rooms === undefined || p50 === null ? null : p50 - a.rooms,
    };
  });
  const judged = rows.filter((r) => r.error !== null), actual = judged.reduce((s, r) => s + (r.actualRooms as number), 0);
  return ok({
    issue: issueHeader(data), nature: "forecast", nights: rows,
    comparison: { nights: judged.length, conclusive: judged.length >= 30, wape: actual > 0 ? judged.reduce((s, r) => s + Math.abs(r.error as number), 0) / actual * 100 : null, biasPct: actual > 0 ? judged.reduce((s, r) => s + (r.error as number), 0) / actual * 100 : null },
  });
}

async function runBacktest(ctx: HotelContext): Promise<ModuleResult> {
  if (!isManager(ctx.profile)) return ko("Seul un revenue manager peut lancer un backtest", 403);
  const started = performance.now(), today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const r = await loadDemandForecast(ctx, today, today);
  if (!r.ok) return r.result;
  const buckets = r.value.diagnostics?.buckets ?? [], tested = buckets.filter((b) => b.procedure.pairs > 0);
  if (!tested.length) return ko(`Backtest impossible : ${r.value.historyNights} nuit(s) d'historique, ${MODEL_PARAMETERS.minHistoryNights} au minimum et des nuits à vérifier ensuite.`, 422, { code: "INSUFFICIENT_HISTORY" });
  const registryError = await registerModel(ctx);
  if (registryError) return dbError(registryError, "Inscription du modèle au registre");
  const pairs = tested.reduce((n, b) => n + b.procedure.pairs, 0);
  const weighted = (f: (b: BucketDiagnostics) => number | null) => tested.every((b) => f(b) !== null) ? tested.reduce((s, b) => s + (f(b) as number) * b.procedure.pairs, 0) / pairs : null;
  const msq = weighted((b) => b.procedure.rmse === null ? null : b.procedure.rmse ** 2);
  const { data, error } = await ctx.supabase.from("hotel_backtest_evaluations").insert({
    organization_id: ctx.hotel.organization_id, hotel_id: ctx.hotel.id, model_name: MODEL_NAME, model_version: DEMAND_MODEL_VERSION,
    evaluated_from: tested.map((b) => b.evaluatedFrom as string).sort()[0], evaluated_to: tested.map((b) => b.evaluatedTo as string).sort().at(-1), horizon_days: MAX_LEAD, sample_count: pairs,
    // Mélange de délais : indicatif. Seules les mesures par délai se lisent.
    wape: round(weighted((b) => b.procedure.wape), 4), mae: round(weighted((b) => b.procedure.mae), 4), rmse: round(msq === null ? null : Math.sqrt(msq), 4), bias_pct: round(weighted((b) => b.procedure.biasPct), 4),
    metrics_by_horizon: Object.fromEntries(buckets.map((b) => [b.bucket, b])),
    baseline_metrics: Object.fromEntries(tested.filter((b) => b.bestReference).map((b) => [b.bucket, { model: b.bestReference, ...b.metrics[b.bestReference!] }])),
    calibration: { targetCoveragePct: 80, byBucket: Object.fromEntries(tested.map((b) => [b.bucket, b.procedure.coveragePct])) },
    leakage_checks: { rollingOrigin: true, featuresKnownAtOrigin: true, weightsLearnedOnRealisedNightsOnly: true, onTheBooksFromHistoricalSnapshots: tested.some((b) => b.withOnTheBooks), automatedTest: "src/domain/demandForecast.test.ts",
      historyNights: r.value.historyNights, historyThrough: r.value.historyThrough, reservationsSource: r.position.sources.reservations },
    created_by: ctx.profile.id,
  }).select("*").single();
  if (error) return dbError(error, "Enregistrement du backtest");
  return ok({ backtest: backtestBody(data), durationMs: Math.round(performance.now() - started) }, 201);
}
// deno-lint-ignore no-explicit-any
function backtestBody(r: any) {
  return {
    id: r.id, evaluatedAt: r.evaluated_at, modelVersion: r.model_version, from: r.evaluated_from, to: r.evaluated_to, pairs: r.sample_count, nature: "computed",
    buckets: HORIZON_BUCKETS.map((b) => r.metrics_by_horizon?.[b.key]).filter(Boolean) as BucketDiagnostics[],
    historyNights: r.leakage_checks?.historyNights ?? null, historyThrough: r.leakage_checks?.historyThrough ?? null, evidence: evidence(null, r.leakage_checks?.reservationsSource ?? ""),
  };
}
async function backtests(ctx: HotelContext, limit: number, version?: string) {
  let q = ctx.supabase.from("hotel_backtest_evaluations").select("*").eq("hotel_id", ctx.hotel.id).eq("model_name", MODEL_NAME).order("evaluated_at", { ascending: false }).order("id").limit(limit);
  if (version) q = q.eq("model_version", version);
  return await q;
}
async function latestBacktest(ctx: HotelContext): Promise<ModuleResult> {
  const { data, error } = await backtests(ctx, 12);
  if (error) return dbError(error, "Lecture du backtest");
  return ok({ latest: data.length ? backtestBody(data[0]) : null, reason: data.length ? null : "Aucun backtest enregistré pour cet hôtel.",
    // deno-lint-ignore no-explicit-any
    history: data.map((r: any) => ({ id: r.id, evaluatedAt: r.evaluated_at, modelVersion: r.model_version, pairs: r.sample_count, wape: r.wape === null ? null : Number(r.wape) })) });
}

async function drift(ctx: HotelContext): Promise<ModuleResult> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), from = shiftDate(today, -DRIFT_RULE.windowDays), to = shiftDate(today, -1), maxRows = 20_000;
  const [issued, position, reference] = await Promise.all([
    readAllPages(() => ctx.supabase.from("demand_forecast_issue_nights").select("id:issue_id,stay_date,lead_days,p10,p50,p90,demand_forecast_issues!inner(model_version)")
      .eq("hotel_id", ctx.hotel.id).eq("demand_forecast_issues.model_version", DEMAND_MODEL_VERSION).gte("stay_date", from).lte("stay_date", to).order("stay_date").order("issue_id"), { maxRows, idColumn: "none" }),
    loadNightlyPosition(ctx, from, to, { withLastYear: false }),
    backtests(ctx, 1, DEMAND_MODEL_VERSION),
  ]);
  if (issued.status === "truncated") return ko(truncatedReadMessage("Prévisions émises", maxRows), 413);
  if (issued.status === "error") return dbError(issued.error, "Lecture des prévisions émises");
  if (!position.ok) return position.result;
  if (reference.error) return dbError(reference.error, "Lecture du backtest");
  const latest = reference.data.length ? backtestBody(reference.data[0]) : null;
  const wape: Partial<Record<BucketKey, number | null>> = Object.fromEntries((latest?.buckets ?? []).filter((b) => b.conclusive).map((b) => [b.bucket, b.procedure.wape]));
  const realised = new Map(position.value.nights.filter((n) => n.rooms !== null).map((n) => [n.date, n.rooms as number]));
  // deno-lint-ignore no-explicit-any
  const nights: IssuedNight[] = issued.rows.map((n: any) => ({ stayDate: n.stay_date, leadDays: n.lead_days, p10: n.p10 === null ? null : Number(n.p10), p50: n.p50 === null ? null : Number(n.p50), p90: n.p90 === null ? null : Number(n.p90) }));
  return ok({ from, to, nature: "computed", modelVersion: DEMAND_MODEL_VERSION, rule: DRIFT_RULE, realisedNights: realised.size, issuedForecasts: nights.length,
    reference: latest ? { id: latest.id, evaluatedAt: latest.evaluatedAt } : null, ...evaluateDrift(nights, realised, wape) });
}

export const forecastingModule: HotelModule = async (ctx) => {
  const { method, path } = ctx;
  if (method === "GET") {
    if (path === "") return await live(ctx);
    if (path === "issues") return await listIssues(ctx);
    if (path.startsWith("issues/")) return await oneIssue(ctx, path.slice(7));
    if (path === "backtests/latest") return await latestBacktest(ctx);
    if (path === "drift") return await drift(ctx);
    return null;
  }
  if (path === "issues") return await issueForecast(ctx);
  if (path === "backtests") return await runBacktest(ctx);
  return null;
};
