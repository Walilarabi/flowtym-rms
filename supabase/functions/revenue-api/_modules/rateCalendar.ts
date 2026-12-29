/** Calendrier tarifaire : lecture, simulation, application, annulation, verrous, bornes, publication préparée. */
import {
  addDays, buildPublication, cellKey, copyOffsetDays, dayGap, MAX_CHANGE_LINES, revenueHypothesis, simulateChanges, type RateOperation, type RestrictionPatch, type SimulationInput,
} from "../_shared/rateCalendar.ts";
import { applyRounding, currencyDecimals, expandDates, formulaLabel, ROUNDING_LABELS, type RoundingRule } from "../_shared/tariffRules.ts";
import { loadCompset, loadDemand, markersFor, occupancy } from "./lib/rateNights.ts";
import { loadRateWindow, rateError, settingsOf, type RateConfig } from "./lib/rateWindow.ts";
import { hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const num = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;
const text = (v: unknown, max = 500): string | null => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
const PUBLICATION_NOTICE = "Aucun canal n'est connecté : rien n'est envoyé au PMS ni au channel manager. Ce lot est prêt à publier (simulation), à saisir ou importer par vos soins.";
// deno-lint-ignore no-explicit-any
type Json = any;

const publicConfig = (c: RateConfig) => ({
  roomTypes: c.roomTypes, referencePlanId: c.referencePlanId, bounds: c.bounds, locks: c.locks,
  plans: c.plans.map((p) => { const rule = c.rules.find((r) => r.ratePlanId === p.id)!; return { ...p, planType: settingsOf(c, p.id).planType, nature: rule.planNature, formula: formulaLabel(rule, new Map(c.rules.map((r) => [r.ratePlanId, r]))) }; }),
});
const range = (ctx: HotelContext, max = 366): { from: string; to: string } | null => {
  const from = ctx.searchParams.get("from"), to = ctx.searchParams.get("to");
  return isIsoDate(from) && isIsoDate(to) && from <= to && dayGap(from, to) < max ? { from, to } : null;
};
async function userNames(ctx: HotelContext, ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return new Map();
  const { data } = await ctx.supabase.from("users").select("id,full_name,email").in("id", wanted);
  return new Map((data ?? []).map((u: Json) => [u.id, u.full_name || u.email]));
}

async function calendar(ctx: HotelContext): Promise<ModuleResult> {
  const r = range(ctx), planParam = ctx.searchParams.get("ratePlanId"), room = ctx.searchParams.get("roomTypeId");
  if (!r) return ko("Période invalide : from et to obligatoires, 366 nuits au plus");
  if ((planParam && !isId(planParam)) || (room && !isId(room))) return ko("Typologie ou plan invalide");
  const win = await loadRateWindow(ctx, r.from, r.to, { roomTypeId: room });
  if (!win.ok) return win.result;
  const w = win.value, comp = await loadCompset(ctx, w), today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const planId = planParam ?? w.config.referencePlanId ?? w.config.plans.find((p) => p.isActive)?.id ?? null, plan = w.config.plans.find((p) => p.id === planId) ?? null;
  if (planParam && !plan) return ko("Plan tarifaire introuvable pour cet hôtel", 404);
  const nights = [], cells = [];
  for (let date = r.from; date <= r.to; date = addDays(date, 1)) {
    const c = comp.nights.get(date);
    nights.push({ date, past: date < today, compsetMedian: c?.median ?? null, compsetCount: c?.count ?? 0, markers: markersFor(ctx, w, date) });
    if (plan) for (const t of w.config.roomTypes) {
      if (!t.isActive || (room && t.id !== room) || (plan.roomTypeId && plan.roomTypeId !== t.id)) continue;
      const key = cellKey(t.id, plan.id, date), s = w.cells.get(key), prev = w.previous.get(key), reco = w.recommendations.get(key), inv = w.inventory.get(`${t.id}|${date}`);
      cells.push({
        roomTypeId: t.id, date, rate: s?.rate ?? null, source: s?.source ?? null, version: s?.version ?? null, previousRate: prev?.rate ?? null, previousAt: prev?.at ?? null,
        pmsRate: w.observations.get(key)?.rate ?? null,
        minStay: s?.minStay ?? null, maxStay: s?.maxStay ?? null, cta: !!s?.cta, ctd: !!s?.ctd, stop: !!s?.stop,
        recommendation: reco ? { id: reco.id, rate: reco.rate, confidence: reco.confidence, quality: reco.quality } : null,
        typeOccupancyPct: occupancy(inv?.sold, inv?.capacity), typeSold: inv?.sold ?? null, typeCapacity: inv?.capacity ?? null,
      });
    }
  }
  const newest = (values: Iterable<{ at: string }>) => { let m: string | null = null; for (const v of values) if (!m || v.at > m) m = v.at; return m; };
  return ok({
    from: r.from, to: r.to, today, currency: ctx.hotel.currency, canEdit: isManager(ctx.profile), ratePlanId: plan?.id ?? null, config: publicConfig(w.config), nights, cells,
    compset: { configured: comp.configured, reason: comp.reason, referenceRoomTypeId: comp.referenceRoomTypeId, minimumHotels: comp.minimumHotels, label: comp.label },
    sources: {
      rates: { source: "Tarifs saisis dans Flowtym, sinon dernier tarif observé dans le PMS", asOf: newest(w.observations.values()), nature: "decision" },
      recommendations: { source: "Moteur Flowtym", asOf: newest(w.recommendations.values()), nature: "recommendation" },
      inventory: { source: [...w.inventory.values()][0]?.source ?? null, asOf: newest(w.inventory.values()), nature: "observed" },
      compset: { source: comp.label, asOf: [...comp.nights.values()].reduce<string | null>((m, x) => x.observedAt && (!m || x.observedAt > m) ? x.observedAt : m, null), nature: "observed" },
    },
    unavailable: comp.reason ? [{ field: "compset", reason: comp.reason }] : [],
  });
}

/** Occupation, prévision et remontée de l'hôtel entier. Séparé des tarifs : le calcul est plus long, la grille n'attend pas. */
async function demandRoute(ctx: HotelContext): Promise<ModuleResult> {
  const r = range(ctx);
  if (!r) return ko("Période invalide : from et to obligatoires, 366 nuits au plus");
  const demand = await loadDemand(ctx, r.from, r.to);
  return ok({
    from: r.from, to: r.to, nights: [...demand.nights.values()].map((n) => {
      const f = demand.forecast.get(n.date);
      return { date: n.date, rooms: n.rooms, capacity: n.capacity, occupancyPct: occupancy(n.rooms, n.capacity), overbooked: n.rooms !== null && n.capacity !== null && n.rooms + n.heldRooms > n.capacity, pickup7: n.pickup7,
        forecastPct: occupancy(f?.p50, n.capacity), forecastLowPct: occupancy(f?.p10, n.capacity), forecastHighPct: occupancy(f?.p90, n.capacity) };
    }),
    sources: {
      occupancy: { source: demand.sources?.reservations ?? null, asOf: demand.sources?.reservationsAsOf ?? demand.sources?.historyAsOf ?? null, nature: "observed" },
      forecast: { source: demand.modelVersion, asOf: demand.modelVersion ? ctx.now().toISOString() : null, nature: "forecast" },
    },
    unavailable: demand.unavailable,
  });
}

async function night(ctx: HotelContext): Promise<ModuleResult> {
  const date = ctx.searchParams.get("date"), room = ctx.searchParams.get("roomTypeId"), planId = ctx.searchParams.get("ratePlanId");
  if (!isIsoDate(date) || !isId(room) || !isId(planId)) return ko("date, roomTypeId et ratePlanId obligatoires");
  const sb = ctx.supabase, h = ctx.hotel.id;
  const [win, demand, audit, decisions, locks] = await Promise.all([
    loadRateWindow(ctx, date, date, { roomTypeId: room }), loadDemand(ctx, date, date),
    sb.from("hotel_planning_audit_logs").select("id,rate_plan_id,before_state,after_state,origin,reason_text,actor_user_id,created_at").eq("hotel_id", h).eq("entity_type", "rate").eq("stay_date", date).eq("room_type_id", room).order("created_at", { ascending: false }).limit(100),
    sb.from("daily_rate_intelligence").select("id,rate_plan_id,suggested_bar,current_bar,approved_rate,recommendation_status,confidence_score,data_quality_status,explanation,evidence,engine_version,strategy_code,decision_by,decision_at,updated_at").eq("hotel_id", h).eq("stay_date", date).eq("room_type_id", room).eq("rate_plan_id", planId).order("updated_at", { ascending: false }).limit(50),
    sb.from("hotel_rate_locks").select("id,room_type_id,rate_plan_id,stay_from,stay_to,weekdays,reason,expires_on,created_by,created_at,released_at,released_by,release_reason").eq("hotel_id", h).lte("stay_from", date).gte("stay_to", date).order("created_at", { ascending: false }).limit(50),
  ]);
  if (!win.ok) return win.result;
  const failed = audit.error ?? decisions.error ?? locks.error;
  if (failed) return rateError(failed, "Lecture de l'historique");
  const w = win.value, type = w.config.roomTypes.find((t) => t.id === room), key = cellKey(room, planId, date);
  if (!type || !w.config.plans.some((p) => p.id === planId)) return ko("Typologie ou plan introuvable pour cet hôtel", 404);
  const ids = (decisions.data as Json[]).map((d) => d.id);
  const logs = ids.length ? await sb.from("rm_decision_audit_logs").select("id,rate_intelligence_id,action_type,previous_rate,suggested_rate,final_rate,reason_code,reason_text,actor_user_id,created_at").eq("hotel_id", h).in("rate_intelligence_id", ids).order("created_at", { ascending: false }).limit(100) : { data: [], error: null };
  if (logs.error) return rateError(logs.error, "Lecture des décisions");
  const comp = await loadCompset(ctx, w), c = comp.nights.get(date), n = demand.nights.get(date), f = demand.forecast.get(date), inv = w.inventory.get(`${room}|${date}`);
  const names = await userNames(ctx, [...audit.data, ...logs.data].map((x: Json) => x.actor_user_id).concat(locks.data.flatMap((l: Json) => [l.created_by, l.released_by])));
  const pending = (decisions.data as Json[]).find((d) => d.recommendation_status === "pending");
  const cell = w.cells.get(key), pms = w.observations.get(key), prev = w.previous.get(key), dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return ok({
    date, roomType: type, ratePlanId: planId, currency: ctx.hotel.currency, today: hotelToday(ctx.now(), ctx.hotel.timezone),
    rate: { current: cell?.rate ?? null, source: cell?.source ?? null, updatedAt: cell?.updatedAt ?? pms?.at ?? null, origin: cell?.origin ?? null, version: cell?.version ?? null, previous: prev?.rate ?? null, previousAt: prev?.at ?? null,
      pms: pms ? { rate: pms.rate, status: pms.status, observedAt: pms.at, source: pms.source } : null,
      minStay: cell?.minStay ?? null, maxStay: cell?.maxStay ?? null, cta: !!cell?.cta, ctd: !!cell?.ctd, stop: !!cell?.stop },
    plans: w.config.plans.filter((p) => p.isActive && (!p.roomTypeId || p.roomTypeId === room)).map((p) => ({ id: p.id, code: p.code, name: p.name, rate: w.cells.get(cellKey(room, p.id, date))?.rate ?? null, source: w.cells.get(cellKey(room, p.id, date))?.source ?? null,
      formula: formulaLabel(w.config.rules.find((r) => r.ratePlanId === p.id)!, new Map(w.config.rules.map((r) => [r.ratePlanId, r]))) })),
    recommendation: pending ? { id: pending.id, rate: Number(pending.suggested_bar), confidence: pending.confidence_score, quality: pending.data_quality_status, explanation: pending.explanation, reasons: Array.isArray(pending.evidence?.reasons) ? pending.evidence.reasons : [], engine: pending.engine_version, calculatedAt: pending.updated_at } : null,
    demand: {
      hotel: { rooms: n?.rooms ?? null, capacity: n?.capacity ?? null, occupancyPct: occupancy(n?.rooms, n?.capacity), pickup1: n?.pickup1 ?? null, pickup7: n?.pickup7 ?? null, pickup30: n?.pickup30 ?? null, lastYear: n?.lastYear ?? null, source: demand.sources?.reservations ?? null, asOf: demand.sources?.reservationsAsOf ?? demand.sources?.historyAsOf ?? null },
      roomType: { sold: inv?.sold ?? null, capacity: inv?.capacity ?? null, occupancyPct: occupancy(inv?.sold, inv?.capacity), source: inv?.source ?? null, asOf: inv?.at ?? null },
      forecast: f ? { p10: f.p10, p50: f.p50, p90: f.p90, pct: occupancy(f.p50, n?.capacity), model: f.model, basis: f.basis, reason: f.reason, version: demand.modelVersion } : null,
    },
    compset: { ...(c ?? { median: null, count: 0, observedAt: null, rates: [], reason: comp.reason ?? "Aucun relevé récent pour cette nuit" }), label: comp.label, comparable: comp.referenceRoomTypeId === null || comp.referenceRoomTypeId === room },
    markers: markersFor(ctx, w, date),
    constraints: {
      bounds: w.config.bounds.filter((b) => (!b.roomTypeId || b.roomTypeId === room) && (!b.stayFrom || (date >= b.stayFrom && date <= b.stayTo!))),
      locks: locks.data.filter((l: Json) => (!l.room_type_id || l.room_type_id === room) && (!l.rate_plan_id || l.rate_plan_id === planId) && l.weekdays.includes(dow)).map((l: Json) => ({
        id: l.id, active: w.config.locks.some((x) => x.id === l.id), stayFrom: l.stay_from, stayTo: l.stay_to, reason: l.reason, expiresOn: l.expires_on, createdAt: l.created_at, by: names.get(l.created_by) ?? null, releasedAt: l.released_at, releasedBy: names.get(l.released_by) ?? null, releaseReason: l.release_reason })),
      maxChangePct: ctx.hotel.max_rate_change_pct,
    },
    history: audit.data.filter((a: Json) => a.rate_plan_id === planId).map((a: Json) => ({ id: a.id, at: a.created_at, before: a.before_state, after: a.after_state, origin: a.origin, reason: a.reason_text, by: names.get(a.actor_user_id) ?? null })),
    decisions: logs.data.map((d: Json) => ({ id: d.id, at: d.created_at, action: d.action_type, previous: num(Number(d.previous_rate)), suggested: num(Number(d.suggested_rate)), final: d.final_rate === null ? null : Number(d.final_rate), reason: d.reason_text, by: names.get(d.actor_user_id) ?? null })),
    unavailable: demand.unavailable,
  });
}

const BAD = (m: string) => ({ ok: false as const, result: ko(m, 422) });
function parseRestrictions(x: Json): { ok: true; value: RestrictionPatch } | { ok: false; result: ModuleResult } {
  const out: RestrictionPatch = {};
  for (const [k, max] of [["minStay", 60], ["maxStay", 365]] as const) {
    const v = x?.[k];
    if (v === undefined) continue;
    if (v !== null && (!Number.isInteger(v) || v < 1 || v > max)) return BAD(`Durée de séjour invalide (1 à ${max} nuits)`);
    out[k] = v;
  }
  for (const k of ["cta", "ctd", "stop"] as const) if (typeof x?.[k] === "boolean") out[k] = x[k];
  return { ok: true, value: out };
}

async function simulate(ctx: HotelContext): Promise<ModuleResult> {
  const b: Json = await ctx.readJson().catch(() => null);
  if (!b || typeof b !== "object") return ko("Corps JSON attendu");
  // 1. Cibles
  let targets: SimulationInput["targets"];
  if (Array.isArray(b.cells)) {
    if (!b.cells.length || b.cells.length > MAX_CHANGE_LINES || !b.cells.every((c: Json) => isId(c?.roomTypeId) && isIsoDate(c?.stayDate))) return ko("Sélection de nuits invalide");
    targets = [...new Map(b.cells.map((c: Json) => [`${c.roomTypeId}|${c.stayDate}`, { roomTypeId: c.roomTypeId, stayDate: c.stayDate }])).values()] as SimulationInput["targets"];
  } else {
    const days = Array.isArray(b.weekdays) ? b.weekdays : [0, 1, 2, 3, 4, 5, 6];
    if (!isIsoDate(b.from) || !isIsoDate(b.to) || b.from > b.to || dayGap(b.from, b.to) > 399) return ko("Période invalide (400 nuits au plus)");
    if (!Array.isArray(b.roomTypeIds) || !b.roomTypeIds.length || !b.roomTypeIds.every(isId)) return ko("Choisissez au moins une typologie");
    targets = expandDates(b.from, b.to, days).flatMap((d) => (b.roomTypeIds as string[]).map((r) => ({ roomTypeId: r, stayDate: d })));
  }
  const planIds: string[] = Array.isArray(b.ratePlanIds) ? [...new Set(b.ratePlanIds as string[])] : [];
  if (!planIds.length || !planIds.every(isId)) return ko("Choisissez au moins un plan tarifaire");
  if (!targets.length) return ko("Aucune nuit ne correspond à cette période et à ces jours", 422);
  const tooMany = () => ko(`Lot trop volumineux : ${MAX_CHANGE_LINES.toLocaleString("fr-FR")} cellules au plus, plans dérivés compris. Réduisez la période.`, 422, { code: "TOO_MANY_LINES" });
  if (targets.length * planIds.length > MAX_CHANGE_LINES) return tooMany();
  const dates = targets.map((t) => t.stayDate).sort(), from = dates[0], to = dates[dates.length - 1];
  if (dayGap(from, to) > 730) return ko("Sélection étalée sur plus de deux ans", 422);
  // 2. Opération
  const restrictions = parseRestrictions(b.restrictions); if (!restrictions.ok) return restrictions.result;
  const rounding: RoundingRule = Object.hasOwn(ROUNDING_LABELS, b.rounding ?? "") ? b.rounding : "none";
  const op = b.operation ?? {}, type = op.type ?? "none", value = num(op.value);
  let readFrom = from, readTo = to, offsetDays = 0;
  if (["set", "delta_amount", "delta_pct"].includes(type) && (value === null || Math.abs(value) >= 100_000 || (type === "set" && value <= 0))) return ko("Montant ou pourcentage invalide", 422);
  if (type === "copy") {
    if (!isIsoDate(op.sourceFrom)) return ko("Date de début de la période à copier obligatoire", 422);
    offsetDays = copyOffsetDays(from, op.sourceFrom, op.sameWeekday !== false);
    if (offsetDays === 0) return ko("La période source est la période cible", 422);
    if (Math.abs(offsetDays) > 1100) return ko("Période source trop éloignée (3 ans au plus)", 422);
    readFrom = addDays(from, -Math.max(0, offsetDays)); readTo = addDays(to, -Math.min(0, offsetDays));
  } else if (!["none", "set", "delta_amount", "delta_pct", "recommendation"].includes(type)) return ko("Opération inconnue");
  if (type === "none" && !Object.keys(restrictions.value).length) return ko("Aucune modification demandée", 422);
  // 3. Lecture cohérente, calcul
  const changesRate = type !== "none";
  const wide = dayGap(readFrom, readTo) > 400;
  const [win, src, demand] = await Promise.all([
    loadRateWindow(ctx, wide ? from : readFrom, wide ? to : readTo, { market: false }),
    wide ? loadRateWindow(ctx, addDays(from, -offsetDays), addDays(to, -offsetDays), { market: false }) : null,
    changesRate && dayGap(from, to) < 366 ? loadDemand(ctx, from, to) : null,
  ]);
  if (!win.ok) return win.result;
  if (src && !src.ok) return src.result;
  const { config, recommendations } = win.value, decimals = currencyDecimals(ctx.hotel.currency), today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const cells = src?.ok ? new Map([...src.value.cells, ...win.value.cells]) : win.value.cells;
  let operation: RateOperation;
  if (type === "recommendation") {
    const modify = op.decision === "modify";
    if (modify && (value === null || value <= 0)) return ko("Tarif modifié obligatoire", 422);
    const items: Extract<RateOperation, { type: "recommendation" }>["items"] = new Map();
    for (const t of targets) for (const p of planIds) {
      const key = cellKey(t.roomTypeId, p, t.stayDate), reco = recommendations.get(key);
      if (reco?.rate) items.set(key, { id: reco.id, decision: modify ? "modify" : "accept", rate: modify ? applyRounding(value as number, rounding, decimals) : reco.rate });
    }
    if (!items.size) return ko("Aucune recommandation en attente sur cette sélection", 422, { code: "NO_RECOMMENDATION" });
    operation = { type: "recommendation", items };
  } else if (type === "copy") operation = { type: "copy", offsetDays, adjustPct: num(op.adjustPct) ?? 0, includeRestrictions: op.includeRestrictions === true };
  else operation = type === "none" ? { type: "none" } : { type, value: value as number };
  const result = simulateChanges({
    today, decimals, roomTypes: config.roomTypes, plans: config.plans, rules: config.rules, differentials: config.differentials, bounds: config.bounds, locks: config.locks, cells,
    targets, ratePlanIds: planIds, operation, restrictions: restrictions.value, rounding, cascadePlans: b.cascadePlans !== false, cascadeCategories: b.cascadeCategories === true,
  });
  if (result.lines.length > MAX_CHANGE_LINES) return tooMany();
  const lines = result.lines.map((l) => { const { updatedAt: _u, origin: _o, ...before } = l.before as Json; return { ...l, before }; });
  const hypothesis = !changesRate ? null : revenueHypothesis(result.lines, config.referencePlanId, config.roomTypes,
    new Map([...(demand?.forecast ?? [])].map(([d, f]) => [d, { p50: f.p50, booked: demand?.nights.get(d)?.rooms ?? null }])));
  const summary = { changed: result.changed, blocked: result.blocked, unchanged: result.unchanged, derived: result.lines.filter((l) => l.kind !== "direct" && !l.blocked).length, from, to, hypothesis };
  await ctx.supabase.from("hotel_rate_change_sets").delete().eq("hotel_id", ctx.hotel.id).eq("status", "simulated").lt("created_at", new Date(ctx.now().getTime() - 86_400_000).toISOString());
  const { data, error } = await ctx.supabase.from("hotel_rate_change_sets").insert({
    organization_id: ctx.hotel.organization_id, hotel_id: ctx.hotel.id, kind: type === "recommendation" ? "recommendation" : "edit", created_by: ctx.profile.id,
    operation: { ...op, type, offsetDays: type === "copy" ? offsetDays : undefined, restrictions: restrictions.value, rounding, ratePlanIds: planIds, nights: new Set(dates).size, from, to, weekdays: b.weekdays ?? null },
    lines, summary, config_fingerprint: config.fingerprint, reason_text: text(b.reason),
  }).select("id,lines_hash,expires_at").single();
  if (error) return rateError(error, "Enregistrement de la simulation");
  return ok({ simulation: { id: data.id, hash: data.lines_hash, expiresAt: data.expires_at, lines, summary, offsetDays: type === "copy" ? offsetDays : null } }, 201);
}

const SET_COLUMNS = "id,kind,status,operation,summary,reason_text,undo_of,created_by,applied_by,applied_at,created_at";
async function changeSets(ctx: HotelContext, id: string | null): Promise<ModuleResult> {
  if (id) {
    const { data, error } = await ctx.supabase.from("hotel_rate_change_sets").select(`${SET_COLUMNS},lines,lines_hash`).eq("hotel_id", ctx.hotel.id).eq("id", id).maybeSingle();
    return error ? rateError(error, "Lecture du lot") : data ? ok({ changeSet: data }) : ko("Lot introuvable", 404);
  }
  const [{ data, error }, undos] = await Promise.all([
    ctx.supabase.from("hotel_rate_change_sets").select(SET_COLUMNS).eq("hotel_id", ctx.hotel.id).eq("status", "applied").order("applied_at", { ascending: false }).limit(100),
    ctx.supabase.from("hotel_rate_change_sets").select("undo_of").eq("hotel_id", ctx.hotel.id).eq("kind", "undo").eq("status", "applied").order("applied_at", { ascending: false }).limit(1000),
  ]);
  if (error || undos.error) return rateError(error ?? undos.error, "Lecture de l'historique");
  const names = await userNames(ctx, data.map((s: Json) => s.applied_by)), undone = new Set(undos.data.map((u: Json) => u.undo_of));
  return ok({ changeSets: data.map((s: Json) => ({ id: s.id, kind: s.kind, operation: s.operation, summary: s.summary, reason: s.reason_text, undoOf: s.undo_of, appliedAt: s.applied_at, by: names.get(s.applied_by) ?? null, undone: undone.has(s.id) })) });
}

async function locksRoute(ctx: HotelContext): Promise<ModuleResult> {
  const { data, error } = await ctx.supabase.from("hotel_rate_locks").select("*").eq("hotel_id", ctx.hotel.id).order("created_at", { ascending: false }).limit(300);
  if (error) return rateError(error, "Lecture des verrous");
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), names = await userNames(ctx, data.flatMap((l: Json) => [l.created_by, l.released_by]));
  return ok({ locks: data.map((l: Json) => ({
    id: l.id, roomTypeId: l.room_type_id, ratePlanId: l.rate_plan_id, stayFrom: l.stay_from, stayTo: l.stay_to, weekdays: l.weekdays, reason: l.reason, expiresOn: l.expires_on, createdAt: l.created_at, by: names.get(l.created_by) ?? null,
    releasedAt: l.released_at, releasedBy: names.get(l.released_by) ?? null, releaseReason: l.release_reason, status: l.released_at ? "released" : l.expires_on && l.expires_on < today ? "expired" : l.stay_to < today ? "past" : "active",
  })) });
}

async function preparePublication(ctx: HotelContext, b: Json): Promise<ModuleResult> {
  if (!isIsoDate(b?.from) || !isIsoDate(b?.to) || b.from > b.to || dayGap(b.from, b.to) > 365) return ko("Période invalide (366 nuits au plus)");
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), from = b.from < today ? today : b.from;
  if (b.to < today) return ko("Période entièrement passée", 422);
  const win = await loadRateWindow(ctx, from, b.to, { market: false });
  if (!win.ok) return win.result;
  const w = win.value, rooms = Array.isArray(b.roomTypeIds) && b.roomTypeIds.length ? new Set(b.roomTypeIds) : null, plans = Array.isArray(b.ratePlanIds) && b.ratePlanIds.length ? new Set(b.ratePlanIds) : null;
  const cells = [...w.cells].flatMap(([key, state]) => {
    const [roomTypeId, ratePlanId, stayDate] = key.split("|"), obs = w.observations.get(key);
    if (state.entryRate === null || (rooms && !rooms.has(roomTypeId)) || (plans && !plans.has(ratePlanId))) return [];
    return [{ roomTypeId, ratePlanId, stayDate, state, updatedAt: state.updatedAt ?? "", pmsRate: obs?.rate ?? null, pmsAt: obs?.at ?? null, pmsStatus: obs?.status ?? null, pendingRecommendation: w.recommendations.get(key)?.rate ?? null }];
  });
  const p = buildPublication({ roomTypes: w.config.roomTypes, plans: w.config.plans, bounds: w.config.bounds, locks: w.config.locks, today, nowIso: ctx.now().toISOString(), currency: ctx.hotel.currency, maxObservationAgeHours: 72, onlyDifferences: b.onlyDifferences !== false, cells });
  if (!p.lines.length) return ko(p.identical ? `Rien à publier : les ${p.identical} tarifs décidés sont identiques au dernier relevé PMS.` : "Aucun tarif décidé dans Flowtym sur cette période.", 422, { code: "NOTHING_TO_PUBLISH" });
  if (p.lines.length > 10_000) return ko("Plus de 10 000 lignes : réduisez la période", 422);
  const { data, error } = await ctx.supabase.from("hotel_rate_publication_sets").insert({
    organization_id: ctx.hotel.organization_id, hotel_id: ctx.hotel.id, status: p.ready ? "ready_simulation" : "blocked", stay_from: from, stay_to: b.to, lines: p.lines,
    summary: { ready: p.ready, excluded: p.excluded, withWarnings: p.withWarnings, identical: p.identical }, note: text(b.note), created_by: ctx.profile.id,
  }).select("id,status").single();
  return error ? rateError(error, "Préparation de la publication") : ok({ id: data.id, status: data.status, summary: { ready: p.ready, excluded: p.excluded, withWarnings: p.withWarnings, identical: p.identical }, notice: PUBLICATION_NOTICE }, 201);
}

async function publications(ctx: HotelContext, id: string | null): Promise<ModuleResult> {
  const cols = "id,status,stay_from,stay_to,summary,note,created_by,created_at,cancelled_at";
  if (!id) {
    const { data, error } = await ctx.supabase.from("hotel_rate_publication_sets").select(cols).eq("hotel_id", ctx.hotel.id).order("created_at", { ascending: false }).limit(50);
    if (error) return rateError(error, "Lecture des publications préparées");
    const names = await userNames(ctx, data.map((p: Json) => p.created_by));
    return ok({ notice: PUBLICATION_NOTICE, publications: data.map((p: Json) => ({ id: p.id, status: p.status, from: p.stay_from, to: p.stay_to, summary: p.summary, note: p.note, by: names.get(p.created_by) ?? null, createdAt: p.created_at, cancelledAt: p.cancelled_at })) });
  }
  const { data, error } = await ctx.supabase.from("hotel_rate_publication_sets").select(`${cols},lines`).eq("hotel_id", ctx.hotel.id).eq("id", id).maybeSingle();
  if (error) return rateError(error, "Lecture de la publication");
  if (!data) return ko("Publication introuvable", 404);
  // Un lot préparé est une photo : on dit combien de tarifs ont changé depuis.
  const win = await loadRateWindow(ctx, data.stay_from, data.stay_to, { market: false });
  const changedSince = win.ok ? data.lines.filter((l: Json) => win.value.cells.get(cellKey(l.roomTypeId, l.ratePlanId, l.stayDate))?.version !== l.version).length : null;
  return ok({ notice: PUBLICATION_NOTICE, publication: { id: data.id, status: data.status, from: data.stay_from, to: data.stay_to, summary: data.summary, note: data.note, createdAt: data.created_at, lines: data.lines, changedSince } });
}

export const rateCalendarModule: HotelModule = async (ctx) => {
  const [head, id = null, action = null, ...more] = ctx.path.split("/");
  if (more.length || (id !== null && head !== "publications" && !isId(id))) return null;
  if (ctx.method === "GET") {
    if (action) return null;
    if (head === "calendar" && !id) return await calendar(ctx);
    if (head === "demand" && !id) return await demandRoute(ctx);
    if (head === "night" && !id) return await night(ctx);
    if (head === "change-sets") return await changeSets(ctx, id);
    if (head === "locks" && !id) return await locksRoute(ctx);
    if (head === "publications" && (id === null || isId(id))) return await publications(ctx, id);
    return null;
  }
  const known = [["simulate"], ["apply"], ["reject"], ["locks"], ["bounds"]].some(([h]) => h === head && !id) || (head === "change-sets" && action === "undo") || (head === "locks" && action === "release") || (head === "publications" && (id === "prepare" || action === "cancel"));
  if (!known) return null;
  if (!isManager(ctx.profile)) return ko("Droits Revenue Manager ou administrateur requis pour modifier les tarifs", 403);
  if (head === "simulate") return await simulate(ctx);
  const b: Json = await ctx.readJson().catch(() => null) ?? {}, sb = ctx.supabase, h = ctx.hotel.id;
  if (head === "apply") {
    if (!isId(b.simulationId) || typeof b.hash !== "string") return ko("simulationId et hash obligatoires");
    const { data, error } = await sb.rpc("apply_rate_change_set", { p_hotel_id: h, p_change_set_id: b.simulationId, p_hash: b.hash, p_reason: text(b.reason) });
    return error ? rateError(error, "Application") : ok({ result: data, published: false });
  }
  if (head === "change-sets") {
    const { data, error } = await sb.rpc("undo_rate_change_set", { p_hotel_id: h, p_change_set_id: id, p_reason: text(b.reason) });
    return error ? rateError(error, "Annulation") : ok({ result: data });
  }
  if (head === "reject") {
    if (!Array.isArray(b.recommendationIds) || !b.recommendationIds.length || !b.recommendationIds.every(isId)) return ko("Recommandations à refuser obligatoires");
    const { data, error } = await sb.rpc("reject_rate_recommendations", { p_hotel_id: h, p_ids: b.recommendationIds, p_reason_code: "rate_calendar", p_reason: text(b.reason) });
    return error ? rateError(error, "Refus") : ok({ rejected: data });
  }
  if (head === "locks") {
    if (action) {
      const { error } = await sb.rpc("release_rate_lock", { p_hotel_id: h, p_lock_id: id, p_reason: text(b.reason) });
      return error ? rateError(error, "Levée du verrou") : ok({ released: id });
    }
    if (!Array.isArray(b.locks) || !b.locks.length || b.locks.length > 200) return ko("De 1 à 200 verrous attendus");
    if (!text(b.reason) || text(b.reason)!.length < 3) return ko("Motif du verrou obligatoire (3 caractères au moins)", 422);
    if (b.expiresOn && (!isIsoDate(b.expiresOn) || b.expiresOn < hotelToday(ctx.now(), ctx.hotel.timezone))) return ko("Date de fin du verrou invalide ou passée", 422);
    if (!b.locks.every((l: Json) => isIsoDate(l?.stayFrom) && isIsoDate(l?.stayTo) && l.stayFrom <= l.stayTo && (!l.roomTypeId || isId(l.roomTypeId)) && (!l.ratePlanId || isId(l.ratePlanId)))) return ko("Période, typologie ou plan de verrou invalide", 422);
    const { data, error } = await sb.rpc("create_rate_locks", { p_hotel_id: h, p_locks: b.locks.map((l: Json) => ({ room_type_id: l.roomTypeId ?? null, rate_plan_id: l.ratePlanId ?? null, stay_from: l.stayFrom, stay_to: l.stayTo, weekdays: Array.isArray(l.weekdays) && l.weekdays.length ? l.weekdays : null, reason: text(b.reason), expires_on: b.expiresOn || null })) });
    return error ? rateError(error, "Verrouillage") : ok({ created: data.length }, 201);
  }
  if (head === "bounds") {
    const x = b.bound ?? {};
    const { data, error } = await sb.rpc("save_rate_bound", { p_hotel_id: h, p_reason: text(b.reason), p_bound: { id: x.id ?? null, version: x.version ?? null, room_type_id: x.roomTypeId ?? null, stay_from: x.stayFrom ?? null, stay_to: x.stayTo ?? null, floor_amount: num(x.floor), ceiling_amount: num(x.ceiling), label: text(x.label, 120), is_active: x.isActive !== false } });
    return error ? rateError(error, "Enregistrement de la borne") : ok({ id: data.id });
  }
  if (id === "prepare") return await preparePublication(ctx, b);
  if (!isId(id)) return null;
  const { data, error } = await sb.from("hotel_rate_publication_sets").update({ status: "cancelled", cancelled_by: ctx.profile.id, cancelled_at: ctx.now().toISOString() }).eq("hotel_id", h).eq("id", id).is("cancelled_at", null).select("id");
  return error ? rateError(error, "Annulation de la publication") : data.length ? ok({ cancelled: id }) : ko("Publication introuvable ou déjà annulée", 409);
};
