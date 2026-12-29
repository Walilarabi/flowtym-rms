/** Budget, reprévisions et atterrissage : /hotels/{id}/budgets/… Contrat : docs/api/budgets.md. */
import {
  budgetByMonth, daysInMonth, decomposeVariance, generateBudget, landMonth, monthEnd, monthsBetween, performance, scenarioTotals, shiftMonth, sumLandings, sumVariances,
  validateBudgetLines, type BaseMonth, type BudgetLine, type Landing, type Performance, type Shock, type Variance,
} from "../_shared/budgetForecast.ts";
import { readAllPages } from "../_shared/pagedRead.ts";
import { isVersionConflict, loadLandingNights } from "./lib/budgetLanding.ts";
import { dbError, hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule } from "./types.ts";

type Row = Record<string, unknown>;
type Version = { id: string; budget_year: number; version_number: number; label: string; status: string; by_segment: boolean; assumptions: Row; currency: string; version: number; approved_at: string | null; created_at: string; updated_at: string };
const VERSION_COLUMNS = "id,budget_year,version_number,label,status,by_segment,assumptions,currency,version,approved_at,created_at,updated_at";
/** Corrélation supposée entre les écarts de prévision de deux nuits (hypothèse, modifiable à l'écran). */
const DEFAULT_RHO = 0.5;
const validYear = (y: number) => Number.isInteger(y) && y >= 2000 && y <= 2100;
const writeError = (e: { code?: string; message?: string }, action: string) => isVersionConflict(e)
  ? ko("Cette version a été modifiée entre-temps. Rechargez-la avant de recommencer.", 409, { code: "VERSION_CONFLICT" }) : dbError(e, action);

async function linesOf(ctx: HotelContext, ids: string[]): Promise<{ rows: Array<BudgetLine & { budget_version_id: string }>; error: { code?: string; message?: string } | null }> {
  if (!ids.length) return { rows: [], error: null };
  const r = await readAllPages(() => ctx.supabase.from("hotel_budget_version_lines").select("id,budget_version_id,month,segment,rooms_sold,room_revenue").in("budget_version_id", ids).order("month").order("segment").order("id"), { maxRows: 20_000 });
  return { rows: r.rows.map((l) => ({ ...l, rooms_sold: Number(l.rooms_sold), room_revenue: Number(l.room_revenue) })), error: r.status === "ok" ? null : r.error ?? { message: "trop de lignes" } };
}
type Reference = { months: Map<string, Performance>; labels: string[] };
/** Références budgétaires : budget initial approuvé, sinon objectifs importés ; dernière reprévision approuvée. */
export async function loadBudgetReferences(ctx: HotelContext, months: string[]): Promise<{ ok: true; budget: Reference; reforecast: Reference } | { ok: false; error: { code?: string; message?: string } }> {
  const years = [...new Set(months.map((m) => Number(m.slice(0, 4))))];
  const [versions, targets] = await Promise.all([
    ctx.supabase.from("hotel_budget_versions").select(VERSION_COLUMNS).eq("hotel_id", ctx.hotel.id).eq("status", "approved").in("budget_year", years).order("version_number"),
    ctx.supabase.from("hotel_budget_targets_current").select("period_start,rooms_sold_target,occupancy_target_pct,adr_target,room_revenue_target,source_system,created_at")
      .eq("hotel_id", ctx.hotel.id).eq("granularity", "month").gte("period_start", months[0]).lte("period_start", months[months.length - 1]).limit(400),
  ]);
  if (versions.error || targets.error) return { ok: false, error: versions.error ?? targets.error };
  const all = (versions.data ?? []) as Version[], chosen = { budget: new Map<number, Version>(), reforecast: new Map<number, Version>() };
  for (const v of all) (v.version_number === 0 ? chosen.budget : chosen.reforecast).set(v.budget_year, v);
  const picked = [...chosen.budget.values(), ...chosen.reforecast.values()];
  const lines = await linesOf(ctx, picked.map((v) => v.id));
  if (lines.error) return { ok: false, error: lines.error };
  const capacity = (m: string) => ctx.hotel.room_count === null ? null : Number(ctx.hotel.room_count) * daysInMonth(m);
  const from = (map: Map<number, Version>): Reference => {
    const out: Reference = { months: new Map(), labels: [] };
    for (const v of map.values()) {
      out.labels.push(`${v.label} ${v.budget_year}`);
      for (const [m, t] of budgetByMonth(lines.rows.filter((l) => l.budget_version_id === v.id))) if (months.includes(m)) out.months.set(m, performance(t.rooms, t.revenue, capacity(m)));
    }
    return out;
  };
  const budget = from(chosen.budget), reforecast = from(chosen.reforecast), imported = new Set<string>();
  for (const t of targets.data ?? []) {
    if (chosen.budget.has(Number(t.period_start.slice(0, 4))) || !months.includes(t.period_start)) continue;
    const cap = capacity(t.period_start);
    const rooms = t.rooms_sold_target ?? (t.occupancy_target_pct !== null && cap !== null ? Math.round(cap * Number(t.occupancy_target_pct) / 100) : null);
    const revenue = t.room_revenue_target ?? (rooms !== null && t.adr_target !== null ? rooms * Number(t.adr_target) : null);
    if (rooms === null || revenue === null) continue;
    imported.add(t.source_system);
    budget.months.set(t.period_start, performance(Number(rooms), Number(revenue), cap));
  }
  if (imported.size) budget.labels.push(`Objectifs importés (${[...imported].join(", ")})`);
  return { ok: true, budget, reforecast };
}

const flat = (p: Performance) => ({ rooms: p.rooms, revenue: p.revenue as number, capacity: p.capacity });
async function landing(ctx: HotelContext) {
  const q = ctx.searchParams, today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const rolling = q.get("view") === "rolling", year = Number(q.get("year") ?? today.slice(0, 4));
  if (!rolling && !validYear(year)) return ko("Exercice invalide");
  const num = (key: string, fallback: number, min: number, max: number) => { const v = q.get(key); const x = v === null ? fallback : Number(v); return Number.isFinite(x) && x >= min && x <= max ? x : null; };
  const rho = num("rho", DEFAULT_RHO, 0, 1), occupancyPoints = num("occupancyPoints", 0, -50, 50), adrPct = num("adrPct", 0, -50, 100);
  if (rho === null || occupancyPoints === null || adrPct === null) return ko("Hypothèses de scénario hors limites (corrélation 0 à 1, occupation ±50 points, prix −50 à +100 %)");
  const first = rolling ? `${today.slice(0, 7)}-01` : `${year}-01-01`, months = monthsBetween(first, 12), last = monthEnd(months[11]);
  const shockFrom = q.get("shockFrom") ?? first, shockTo = q.get("shockTo") ?? last;
  if (!isIsoDate(shockFrom) || !isIsoDate(shockTo)) return ko("Période de scénario invalide");
  const shock: Shock | null = occupancyPoints || adrPct ? { occupancyPoints, adrPct, from: shockFrom, to: shockTo } : null;
  const back = (n: number) => loadLandingNights({ ...ctx }, shiftMonth(first, -12 * n), monthEnd(shiftMonth(months[11], -12 * n)));
  // L'exercice N-1 peut encore être en cours : seules ses nuits réalisées servent de comparaison.
  const [current, ly, ly2, refs] = await Promise.all([loadLandingNights(ctx, first, last), back(1), back(2), loadBudgetReferences(ctx, months)]);
  if (!current.ok) return current.result;
  if (!ly.ok) return ly.result;
  if (!ly2.ok) return ly2.result;
  if (!refs.ok) return dbError(refs.error, "Lecture du budget");
  const realisedMonth = (load: typeof ly, m: string): Performance | null => {
    if (!load.ok) return null;
    const l = landMonth(m, load.value.nights.filter((n) => n.past));
    return l.complete && l.capacity !== null ? l.landing : null;
  };
  const items: Landing[] = months.map((m) => landMonth(m, current.value.nights, shock));
  const references = {
    budget: { label: refs.budget.labels.join(" ; ") || null, months: refs.budget.months, reason: "Aucun budget approuvé ni objectif importé" },
    reforecast: { label: refs.reforecast.labels.join(" ; ") || null, months: refs.reforecast.months, reason: "Aucune reprévision approuvée" },
    lastYear: { label: "Même mois calendaire de l'année précédente", months: new Map(months.flatMap((m) => { const p = realisedMonth(ly, shiftMonth(m, -12)); return p ? [[m, p] as const] : []; })), reason: "Réalisé N-1 incomplet" },
    twoYears: { label: "Même mois calendaire, deux ans avant", months: new Map(months.flatMap((m) => { const p = realisedMonth(ly2, shiftMonth(m, -24)); return p ? [[m, p] as const] : []; })), reason: "Réalisé N-2 incomplet" },
  };
  type Key = keyof typeof references;
  const keys = Object.keys(references) as Key[];
  const compare = (l: Landing, k: Key): Variance | null => {
    const r = references[k].months.get(l.month);
    return !l.complete || l.landing.revenue === null || !r || r.revenue === null ? null : decomposeVariance(flat(l.landing), flat(r));
  };
  const total = sumLandings(items);
  const addUp = (list: Performance[]) => { const cap = list.every((p) => p.capacity !== null) ? list.reduce((s, p) => s + (p.capacity as number), 0) : null; return performance(list.reduce((s, p) => s + p.rooms, 0), list.reduce((s, p) => s + (p.revenue ?? 0), 0), cap); };
  return ok({
    view: rolling ? "rolling" : "year", year: rolling ? null : year, today, currency: ctx.hotel.currency, roomCount: ctx.hotel.room_count,
    meta: { computedAt: ctx.now().toISOString(), sources: current.value.sources, forecastModel: current.value.modelVersion, unavailable: current.value.unavailable, nature: { realised: "observed", onTheBooks: "observed", toCome: "forecast", budget: "hypothesis" } },
    references: Object.fromEntries(keys.map((k) => [k, { label: references[k].label, reason: references[k].months.size === 12 ? null : references[k].reason, months: references[k].months.size }])),
    months: items.map((l) => ({ ...l, spread: undefined, scenarios: l.complete ? scenarioTotals(l.landing, l.spread, rho) : null,
      references: Object.fromEntries(keys.map((k) => [k, references[k].months.get(l.month) ?? null])), variances: Object.fromEntries(keys.map((k) => [k, compare(l, k)])) })),
    total: (({ spread, ...t }) => ({ ...t, scenarios: t.complete ? scenarioTotals(t.landing, spread, rho) : null,
      // Comparaison limitée aux mois où les deux termes existent ; leur nombre est renvoyé.
      variances: Object.fromEntries(keys.map((k) => {
        const both = items.filter((l) => compare(l, k) !== null);
        if (!both.length) return [k, null];
        const a = addUp(both.map((l) => l.landing)), r = addUp(both.map((l) => references[k].months.get(l.month) as Performance));
        return [k, { months: both.length, actual: a, reference: r, ...sumVariances(both.map((l) => compare(l, k) as Variance), flat(a), flat(r)) }];
      })) }))(total),
    scenario: { rho, rhoIsDefault: rho === DEFAULT_RHO, shock },
  });
}

async function generate(ctx: HotelContext, body: Row) {
  const year = Number(body.year), source = body.source, roomsPct = Number(body.roomsPct ?? 0), adrPct = Number(body.adrPct ?? 0);
  if (!validYear(year)) return ko("Exercice invalide");
  if (![roomsPct, adrPct].every((v) => Number.isFinite(v) && v >= -80 && v <= 200)) return ko("Croissance hors limites (−80 à +200 %)");
  const base = new Map<string, BaseMonth>();
  if (source === "last_year" || source === "landing") {
    const from = source === "last_year" ? year - 1 : year;
    const load = await loadLandingNights(ctx, `${from}-01-01`, `${from}-12-31`);
    if (!load.ok) return load.result;
    for (const m of monthsBetween(`${from}-01-01`, 12)) {
      const l = landMonth(m, load.value.nights), realised = m < `${load.value.today.slice(0, 7)}-01`;
      base.set(source === "last_year" ? shiftMonth(m, 12) : m, { days: daysInMonth(m), rooms: l.complete ? l.landing.rooms : null, revenue: l.complete ? l.landing.revenue : null,
        basis: l.complete ? `${realised ? "réalisé" : "réalisé, carnet et prévision"} ${m.slice(5, 7)}/${from}` : l.missing.join(", ") || "mois incomplet" });
    }
  } else if (source === "budget") {
    const refs = await loadBudgetReferences(ctx, monthsBetween(`${year}-01-01`, 12));
    if (!refs.ok) return dbError(refs.error, "Lecture du budget");
    for (const [m, p] of refs.budget.months) base.set(m, { days: daysInMonth(m), rooms: p.rooms, revenue: p.revenue, basis: refs.budget.labels[0] ?? "budget" });
  } else return ko("Source inconnue (last_year, landing ou budget)");
  const months = generateBudget(year, base, { roomsPct, adrPct }, ctx.hotel.room_count);
  return ok({ year, nature: "hypothesis", assumptions: { source, roomsPct, adrPct, generatedAt: ctx.now().toISOString() }, months, missing: months.filter((m) => m.rooms === null).length });
}

export const budgetsModule: HotelModule = async (ctx) => {
  const { supabase, hotel, method, path } = ctx;
  if (method === "GET" && path === "landing") return landing(ctx);
  if (method === "GET" && path === "versions") {
    const year = Number(ctx.searchParams.get("year"));
    if (!validYear(year)) return ko("Exercice invalide");
    const { data, error } = await supabase.from("hotel_budget_versions").select(VERSION_COLUMNS).eq("hotel_id", hotel.id).eq("budget_year", year).neq("status", "discarded").order("version_number");
    if (error) return dbError(error, "Lecture des versions");
    const versions = (data ?? []) as Version[], ids = versions.map((v) => v.id);
    const [lines, events] = await Promise.all([
      linesOf(ctx, ids),
      supabase.from("hotel_budget_events").select("id,action,reason_text,created_at,budget_version_id,users(full_name),hotel_budget_versions!inner(budget_year,label)").eq("hotel_id", hotel.id).eq("hotel_budget_versions.budget_year", year).order("created_at", { ascending: false }).limit(100),
    ]);
    if (lines.error || events.error) return dbError(lines.error ?? events.error, "Lecture des versions");
    return ok({ year, currency: hotel.currency, roomCount: hotel.room_count, canManage: isManager(ctx.profile),
      versions: versions.map((v) => ({ ...v, lines: lines.rows.filter((l) => l.budget_version_id === v.id).map(({ month, segment, rooms_sold, room_revenue }) => ({ month, segment, rooms_sold, room_revenue })) })),
      events: (events.data ?? []).map((e: Row) => ({ id: e.id, action: e.action, reason: e.reason_text, at: e.created_at, label: (e.hotel_budget_versions as Row)?.label, actor: (e.users as Row | null)?.full_name ?? null })) });
  }
  if (method !== "POST") return null;
  const body = await ctx.readJson().catch(() => null) as Row | null;
  if (!body) return ko("Corps JSON attendu");
  if (path === "generate") return generate(ctx, body);
  if (path === "versions/save") {
    const year = Number(body.year), bySegment = body.bySegment === true;
    if (!validYear(year)) return ko("Exercice invalide");
    const lines = (Array.isArray(body.lines) ? body.lines as Row[] : []).map((l) => ({ month: String(l?.month ?? ""), segment: typeof l?.segment === "string" ? l.segment.trim() : "total", rooms_sold: l?.rooms_sold as number, room_revenue: l?.room_revenue as number }));
    const errors = validateBudgetLines(lines, year, bySegment, hotel.room_count);
    if (errors.length) return ko(`Budget invalide : ${errors.slice(0, 5).join(" ; ")}`, 422, { code: "INVALID_LINES", errors });
    const { data, error } = await supabase.rpc("save_budget_version", { p_hotel_id: hotel.id, p_id: body.id ?? null, p_expected_version: body.version ?? null, p_year: year, p_label: typeof body.label === "string" ? body.label.slice(0, 80) : null,
      p_by_segment: bySegment, p_assumptions: body.assumptions ?? null, p_lines: lines, p_reason: typeof body.reason === "string" ? body.reason : null });
    return error ? writeError(error, "Enregistrement du budget") : ok({ version: data }, body.id ? 200 : 201);
  }
  const m = path.match(/^versions\/([0-9a-f-]{36})\/(approve|discard)$/i);
  if (!m) return null;
  const { data, error } = await supabase.rpc("close_budget_version", { p_hotel_id: hotel.id, p_id: m[1], p_expected_version: body.version ?? null, p_status: m[2] === "approve" ? "approved" : "discarded", p_reason: typeof body.reason === "string" ? body.reason : null });
  return error ? writeError(error, m[2] === "approve" ? "Approbation" : "Mise à l'écart") : ok({ version: data });
};
