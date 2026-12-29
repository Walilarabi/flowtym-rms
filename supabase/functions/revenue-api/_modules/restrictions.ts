/** Restrictions de séjour, surréservation et protection. Contrat : docs/api/restrictions.md. Rien n'est transmis à un PMS ou à un canal. */
// deno-lint-ignore-file no-explicit-any
import {
  comparableStays, dayRestrictions, evaluateStay, findStrandedNights, indexRules, pressureOf, reviewDateFor, simulateRestriction, suggestRestrictions,
  type DemandNight, type ObservedStay, type RestrictionDraft, type RestrictionRule, type StayContext,
} from "../_shared/stayRestrictions.ts";
import { decideOverbooking, estimateNoShow, protectionByWeekday, PROTECTION_LEAD_DAYS } from "../_shared/overbooking.ts";
import { adviseStayRestrictions } from "../_shared/restrictionAdvisor.ts";
import { loadDemandWindow } from "../_shared/demandWindow.ts";
import { readAllPages, truncatedReadMessage } from "../_shared/pagedRead.ts";
import { daysBetween, shiftDate } from "../_shared/demandForecast.ts";
import { dbError, hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";
import { configuredReservationSource, loadDemandForecast } from "./lib/nightly.ts";
import { loadYieldContext } from "./lib/yieldContext.ts";
import { bodyOf, CONFLICT, history, periodOf, reasonOf, saveVersioned } from "./strategies.ts";

type Fail = { ok: false; result: ModuleResult };
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const FORBIDDEN = ko("Modification réservée au revenue manager ou à l'administrateur", 403);
const MAX_LOS = 14;

async function structure(ctx: HotelContext) {
  const { supabase, hotel } = ctx;
  const [rooms, plans, rules, profile] = await Promise.all([
    supabase.from("hotel_room_types").select("id,code,name,rooms_count").eq("hotel_id", hotel.id).eq("is_active", true).order("name"),
    supabase.from("hotel_rate_plans").select("id,code,name").eq("hotel_id", hotel.id).eq("is_active", true).order("code"),
    supabase.from("hotel_rate_plan_rules").select("rate_plan_id,plan_nature,calculation_mode,relation_active").eq("hotel_id", hotel.id),
    supabase.from("hotel_parameters_profiles").select("demand_thresholds").eq("hotel_id", hotel.id).maybeSingle(),
  ]);
  const error = rooms.error ?? plans.error ?? rules.error ?? profile.error;
  if (error) return { ok: false as const, result: dbError(error, "Lecture des typologies et plans") };
  const code = profile.data?.demand_thresholds?.pricing_v1?.base_rate_plan_code;
  const discounted = new Set((rules.data as any[]).filter((r) => r.plan_nature === "derived" && r.relation_active && ["percent_minus", "fixed_minus"].includes(r.calculation_mode)).map((r) => r.rate_plan_id));
  const ratePlans = (plans.data as any[]).map((p) => ({ ...p, discounted: discounted.has(p.id) }));
  return { ok: true as const, roomTypes: rooms.data as any[], ratePlans, basePlan: ratePlans.find((p) => p.code === code) ?? ratePlans[0] ?? null };
}

const fromRow = (r: any): RestrictionRule => ({
  id: r.id, source: "rule", dateFrom: r.date_from, dateTo: r.date_to, weekdays: r.weekdays, roomTypeId: r.room_type_id, ratePlanId: r.rate_plan_id, channel: r.channel,
  minStayArrival: r.min_stay_arrival, minStayThrough: r.min_stay_through, maxStay: r.max_stay, closedToArrival: r.closed_to_arrival, closedToDeparture: r.closed_to_departure, stopSell: r.stop_sell,
});
const presentRule = (r: any) => ({
  ...fromRow(r), label: r.label, status: r.status, storage: r.storage, origin: r.origin, reason: r.reason, reviewDate: r.review_date, evidence: r.evidence, version: r.version, decidedAt: r.decided_at, updatedAt: r.updated_at,
});
const RULE_COLUMNS = "id,label,date_from,date_to,weekdays,room_type_id,rate_plan_id,channel,min_stay_arrival,min_stay_through,max_stay,closed_to_arrival,closed_to_departure,stop_sell,status,storage,origin,reason,review_date,evidence,version,decided_at,updated_at";

/** Restrictions en vigueur dans FLOWTYM : calendrier tarifaire + règles que le calendrier ne sait pas représenter. */
async function currentRules(ctx: HotelContext, from: string, to: string) {
  const a = shiftDate(from, -MAX_LOS), b = shiftDate(to, MAX_LOS);
  const [cal, own] = await Promise.all([
    readAllPages(() => ctx.supabase.from("hotel_rate_calendar_entries").select("id,room_type_id,rate_plan_id,stay_date,min_stay,max_stay,closed_to_arrival,closed_to_departure,stop_sell")
      .eq("hotel_id", ctx.hotel.id).gte("stay_date", a).lte("stay_date", b)
      .or("min_stay.gt.1,max_stay.not.is.null,closed_to_arrival.is.true,closed_to_departure.is.true,stop_sell.is.true").order("stay_date").order("id"), { maxRows: 100_000 }),
    readAllPages(() => ctx.supabase.from("hotel_restriction_rules").select(RULE_COLUMNS).eq("hotel_id", ctx.hotel.id).eq("status", "accepted").lte("date_from", b).gte("date_to", a).order("date_from").order("id"), { maxRows: 5000 }),
  ]);
  if (cal.status === "truncated") return { ok: false as const, result: ko(truncatedReadMessage("Calendrier tarifaire", 100_000), 413) };
  const error = (cal.error ?? own.error) as any;
  if (error) return { ok: false as const, result: dbError(error, "Lecture des restrictions") };
  const calendar = (cal.rows as any[]).map((r): RestrictionRule => ({
    id: r.id, source: "calendar", dateFrom: r.stay_date, dateTo: r.stay_date, weekdays: null, roomTypeId: r.room_type_id, ratePlanId: r.rate_plan_id, channel: null,
    minStayArrival: r.min_stay > 1 ? r.min_stay : null, minStayThrough: null, maxStay: r.max_stay, closedToArrival: r.closed_to_arrival, closedToDeparture: r.closed_to_departure, stopSell: r.stop_sell,
  }));
  const accepted = own.rows as any[], inCalendar = accepted.filter((r) => r.storage === "calendar").map(fromRow);
  const covered = indexRules(inCalendar);
  return {
    ok: true as const, effective: [...calendar, ...accepted.filter((r) => r.storage === "rule").map(fromRow)],
    /** Pour les propositions : une case posée par une restriction acceptée est attribuée à cette restriction, pas au calendrier. */
    forSuggestions: [...calendar.filter((c) => !covered(c.dateFrom, { roomTypeId: c.roomTypeId, ratePlanId: c.ratePlanId, channel: null }).length), ...accepted.map(fromRow)],
  };
}

/** Réservations de la source de référence, dernier état connu : 53 semaines passées et l'avenir. */
async function bookings(ctx: HotelContext, to: string, source: string | null) {
  const asOf = ctx.now().toISOString(), today = hotelToday(ctx.now(), ctx.hotel.timezone);
  if (!source) return { ok: true as const, rows: [] as any[], held: [] as any[], raw: [] as any[], reason: "Aucune source de réservations complète : importez l'export PMS et désignez la source de référence." as string | null };
  const w = await loadDemandWindow(ctx.supabase, ctx.hotel, { startDate: shiftDate(today, -392), endDate: to, asOf, sinceIso: asOf }, source);
  if (w.status === "error" || w.status === "truncated") return { ok: false as const, result: ko(w.error.message, w.status === "truncated" ? 413 : 400) };
  const own = (list: any[]) => list.filter((r) => r.source_system === source);
  // `rows` = demande ; `held` = chambres occupées à l'inventaire (écartées comprises, sauf lignes fictives) ; `raw` = tout.
  const raw = own("rawEvents" in w.window ? w.window.rawEvents : []);
  const fictitious = new Set("screening" in w.window ? w.window.screening.excluded.filter((e) => e.reason === "fictitious_room").map((e) => e.reservationKey) : []);
  return { ok: true as const, rows: own(w.window.events), held: raw.filter((r) => !fictitious.has(r.reservation_key)), raw, reason: null };
}
const ACTIVE = ["confirmed", "checked_out"];
function observedStays(rows: any[], planId: string | null): ObservedStay[] {
  return rows.filter((r) => ACTIVE.includes(r.status)).map((r) => {
    const nights = daysBetween(r.arrival_date, r.departure_date), rooms = Number(r.rooms_count ?? 1) || 1;
    // Montant hors taxes seulement : un montant de base inconnue fausserait le revenu net.
    const revenue = r.revenue_basis === "net_of_tax" && r.room_revenue !== null ? Number(r.room_revenue) : null;
    return { arrival: r.arrival_date, nights, rooms, roomTypeId: r.room_type_id, ratePlanId: planId, channel: r.channel, nightlyRevenue: revenue === null ? null : revenue / nights / rooms };
  }).filter((s) => s.nights > 0);
}

async function demand(ctx: HotelContext, from: string, to: string): Promise<{ ok: true; nights: DemandNight[]; source: string | null; modelVersion: string; asOf: string | null; unavailable: Array<{ field: string; reason: string }> } | Fail> {
  const f = await loadDemandForecast(ctx, from, to);
  if (!f.ok) return f;
  const booked = new Map(f.position.nights.map((n) => [n.date, n.rooms === null ? null : n.rooms + n.heldRooms])); // inventaire : chambres écartées comprises
  const missing = f.value.nights.filter((n) => n.p50 === null);
  return { ok: true, modelVersion: f.value.modelVersion, source: f.position.sources.reservations, asOf: f.position.sources.reservationsAsOf,
    nights: f.value.nights.map((n) => ({ date: n.date, capacity: n.capacity || null, booked: booked.get(n.date) ?? null, p50: n.p50, unconstrained: n.unconstrained })),
    unavailable: [...f.position.unavailable.filter((u) => u.field === "carnet"), ...(missing.length ? [{ field: "prévision", reason: `${missing.length} nuit(s) sans prévision : ${missing[0].reason}.` }] : [])] };
}

function contextFrom(q: { roomTypeId?: unknown; ratePlanId?: unknown; channel?: unknown }, s: { roomTypes: any[]; ratePlans: any[]; basePlan: any }): StayContext | ModuleResult {
  const roomTypeId = q.roomTypeId || (s.roomTypes[0]?.id ?? null), ratePlanId = q.ratePlanId || (s.basePlan?.id ?? null);
  if (!s.roomTypes.some((r) => r.id === roomTypeId)) return ko("Typologie introuvable ou inactive", 404);
  if (!s.ratePlans.some((p) => p.id === ratePlanId)) return ko("Plan tarifaire introuvable ou inactif", 404);
  return { roomTypeId: roomTypeId as string, ratePlanId: ratePlanId as string, channel: typeof q.channel === "string" && q.channel.trim() ? q.channel.trim() : null };
}

async function overview(ctx: HotelContext): Promise<ModuleResult> {
  const p = periodOf(ctx, 92);
  if ("status" in p) return p;
  const s = await structure(ctx);
  if (!s.ok) return s.result;
  const sel = contextFrom({ roomTypeId: ctx.searchParams.get("roomTypeId"), ratePlanId: ctx.searchParams.get("ratePlanId"), channel: ctx.searchParams.get("channel") }, s);
  if ("status" in sel) return sel;
  const today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const [d, rules, y, stored] = await Promise.all([
    demand(ctx, p.from, p.to), currentRules(ctx, p.from, p.to), loadYieldContext(ctx),
    ctx.supabase.from("hotel_restriction_rules").select(RULE_COLUMNS).eq("hotel_id", ctx.hotel.id).in("status", ["proposed", "accepted"]).gte("date_to", today).order("date_from").order("id").limit(500),
  ]);
  if (!d.ok) return d.result;
  if (!rules.ok) return rules.result;
  if (!y.ok) return y.result;
  if (stored.error) return dbError(stored.error, "Lecture des restrictions");
  const b = await bookings(ctx, shiftDate(p.to, 1), d.source);
  if (!b.ok) return b.result;
  const index = indexRules(rules.effective), room = s.roomTypes.find((r) => r.id === sel.roomTypeId);
  const sold = new Map<string, number>();
  let unmapped = 0;
  for (const r of b.held.filter((r) => ACTIVE.includes(r.status) && r.departure_date > p.from)) {
    if (!r.room_type_id) unmapped++;
    if (r.room_type_id !== sel.roomTypeId) continue;
    for (let x = r.arrival_date < p.from ? p.from : r.arrival_date; x < r.departure_date && x <= shiftDate(p.to, 1); x = shiftDate(x, 1)) sold.set(x, (sold.get(x) ?? 0) + (Number(r.rooms_count) || 1));
  }
  // Chambres libres de la typologie : inconnues si une réservation à venir n'a pas de typologie.
  const remaining = new Map<string, number>();
  if (!b.reason && !unmapped && room.rooms_count !== null) for (let x = p.from; x <= p.to; x = shiftDate(x, 1)) remaining.set(x, room.rooms_count - (sold.get(x) ?? 0));
  const stranded = findStrandedNights({ ...p, remaining, ctx: sel, index, maxLos: MAX_LOS });
  const stays = observedStays(b.rows, sel.ratePlanId);
  const suggestions = suggestRestrictions({ nights: d.nights, rules: rules.forSuggestions, ctx: sel, today, stranded }).map((x) => x.action === "create"
    ? { ...x, simulation: simulateRestriction({ comparable: comparableStays(stays, x.draft.dateFrom, x.draft.dateTo, today), baseline: rules.effective, candidate: [{ ...x.draft, id: "candidate", source: "rule" }], nights: d.nights, commissionPct: y.value.economics.commissionPct }) } : x);
  const known = new Set(((stored.data ?? []) as any[]).map((r) => r.evidence?.key).filter(Boolean));
  const advice = b.raw.length ? adviseStayRestrictions(b.raw, { asOf: ctx.now().toISOString() }) : null;
  return ok({
    ...p, today, asOf: ctx.now().toISOString(), nature: "computed", canEdit: isManager(ctx.profile), selected: sel, roomTypes: s.roomTypes, ratePlans: s.ratePlans,
    channels: [...new Set(b.rows.map((r) => (r.channel ?? "").trim()).filter(Boolean))].sort(),
    sources: { reservations: d.source, reservationsAsOf: d.asOf, forecastModel: d.modelVersion, commissionPct: y.value.economics.commissionPct, commission: y.value.sources.commission },
    nights: d.nights.map((n) => ({ ...n, pressure: pressureOf(n), loadPct: n.capacity && n.unconstrained !== null ? Math.round(100 * n.unconstrained / n.capacity) : null, roomsLeft: remaining.get(n.date) ?? null, restrictions: dayRestrictions(n.date, sel, index) })),
    stranded, suggestions: suggestions.filter((x) => !known.has(x.key)), rules: (stored.data as any[]).map((r) => ({ ...presentRule(r), reviewDue: r.review_date <= today })),
    lateCancellation: advice && { judgedBookings: advice.judgedBookings, warnings: advice.warnings, proposals: advice.proposals.map((q) => ({
      key: `late:${q.id}`, profile: q.profile, explanation: q.explanation, options: q.options, risks: q.risks, evidence: q.evidence,
      draft: q.maxNights === null && q.minNights > 1 ? { label: `${q.minNights - 1} nuits maximum en tarif flexible`, origin: "late_cancellation", dateFrom: today, dateTo: shiftDate(today, 27), weekdays: null, roomTypeId: null, ratePlanId: s.basePlan?.id ?? null, channel: null,
        minStayArrival: null, minStayThrough: null, maxStay: q.minNights - 1, closedToArrival: false, closedToDeparture: false, stopSell: false, reason: q.explanation.slice(0, 1000), reviewDate: shiftDate(today, 14) } : null,
    })).filter((q) => !known.has(q.key)) },
    unavailable: [...d.unavailable, ...(b.reason ? [{ field: "réservations", reason: b.reason }] : []), ...(unmapped ? [{ field: "chambres libres par typologie", reason: `${unmapped} réservation(s) sans typologie reconnue.` }] : []),
      ...(room.rooms_count === null ? [{ field: "chambres libres par typologie", reason: "Nombre de chambres de la typologie non renseigné." }] : [])],
  });
}

function parseDraft(b: any, today: string): { ok: true; draft: RestrictionDraft } | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  if (!b || typeof b !== "object") return bad("Restriction absente");
  if (!isIsoDate(b.dateFrom) || !isIsoDate(b.dateTo) || b.dateFrom > b.dateTo) return bad("Période invalide");
  if (b.dateFrom < today) return bad("La période commence au plus tôt aujourd'hui");
  if (daysBetween(b.dateFrom, b.dateTo) >= 92) return bad("Période limitée à 92 nuits");
  const int = (v: unknown, min: number, max: number) => v === null || v === undefined || v === "" ? null : Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? v as number : NaN;
  const minStayArrival = int(b.minStayArrival, 2, 60), minStayThrough = int(b.minStayThrough, 2, 60), maxStay = int(b.maxStay, 1, 365);
  if ([minStayArrival, minStayThrough].some(Number.isNaN)) return bad("Durée minimale : entier de 2 à 60 nuits");
  if (Number.isNaN(maxStay)) return bad("Durée maximale : entier de 1 à 365 nuits");
  const flags = { closedToArrival: b.closedToArrival === true, closedToDeparture: b.closedToDeparture === true, stopSell: b.stopSell === true };
  if (minStayArrival === null && minStayThrough === null && maxStay === null && !flags.closedToArrival && !flags.closedToDeparture && !flags.stopSell) return bad("Choisissez au moins une restriction");
  if (maxStay !== null && Math.max(minStayArrival ?? 0, minStayThrough ?? 0) > maxStay) return bad("Durée minimale supérieure à la durée maximale");
  const weekdays = Array.isArray(b.weekdays) && b.weekdays.length && b.weekdays.length < 7 ? [...new Set(b.weekdays as number[])].sort() : null;
  if (weekdays?.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return bad("Jours de semaine invalides");
  for (const k of ["roomTypeId", "ratePlanId"]) if (b[k] && !isId(b[k])) return bad("Typologie ou plan invalide");
  if (b.channel && (typeof b.channel !== "string" || b.channel.trim().length > 80)) return bad("Canal invalide");
  const reviewDate = isIsoDate(b.reviewDate) ? b.reviewDate : reviewDateFor(today, b.dateFrom, b.dateTo);
  if (reviewDate < today || reviewDate > b.dateTo) return bad("Date de réexamen entre aujourd'hui et la fin de la période");
  const origin = ["compression", "orphan_night", "late_cancellation", "room_protection"].includes(b.origin) ? b.origin : "manual";
  return { ok: true, draft: { dateFrom: b.dateFrom, dateTo: b.dateTo, weekdays, roomTypeId: b.roomTypeId || null, ratePlanId: b.ratePlanId || null, channel: b.channel?.trim() || null, minStayArrival, minStayThrough, maxStay, ...flags,
    label: typeof b.label === "string" ? b.label.trim().slice(0, 120) : "", origin, reason: typeof b.reason === "string" ? b.reason.trim().slice(0, 1000) : "", reviewDate } };
}

async function simulate(ctx: HotelContext, draft: RestrictionDraft) {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const a = draft.dateFrom > shiftDate(today, MAX_LOS) ? shiftDate(draft.dateFrom, -MAX_LOS) : today, z = shiftDate(draft.dateTo, MAX_LOS);
  const [s, d, rules, y] = await Promise.all([structure(ctx), demand(ctx, a, z), currentRules(ctx, draft.dateFrom, draft.dateTo), loadYieldContext(ctx)]);
  for (const x of [s, d, rules, y]) if (!x.ok) return x as Fail;
  if (!s.ok || !d.ok || !rules.ok || !y.ok) return { ok: false as const, result: ko("Lecture impossible") };
  if (draft.roomTypeId && !s.roomTypes.some((r) => r.id === draft.roomTypeId)) return { ok: false as const, result: ko("Typologie introuvable ou inactive", 404) };
  if (draft.ratePlanId && !s.ratePlans.some((r) => r.id === draft.ratePlanId)) return { ok: false as const, result: ko("Plan tarifaire introuvable ou inactif", 404) };
  const b = await bookings(ctx, draft.dateTo, d.source);
  if (!b.ok) return b;
  // La lecture des réservations ne porte pas le plan : tout l'échantillon est supposé vendu sur le plan visé.
  const comparable = comparableStays(observedStays(b.rows, draft.ratePlanId ?? s.basePlan?.id ?? null), draft.dateFrom, draft.dateTo, today);
  const simulation = simulateRestriction({ comparable, baseline: rules.effective, candidate: [{ ...draft, id: "candidate", source: "rule" }], nights: d.nights, commissionPct: y.value.economics.commissionPct });
  if (draft.ratePlanId) simulation.notes.push("Le plan tarifaire des réservations n'est pas lu : l'effet suppose que tous les séjours comparables étaient sur le plan visé, il est donc majoré.");
  if (b.reason) simulation.notes.unshift(b.reason);
  // Nuits rendues inachetables par la proposition, toutes chambres supposées libres.
  const ctxStay = { roomTypeId: draft.roomTypeId ?? s.roomTypes[0]?.id ?? null, ratePlanId: draft.ratePlanId ?? s.basePlan?.id ?? null, channel: draft.channel };
  const span = { from: draft.dateFrom, to: draft.dateTo, remaining: new Map(d.nights.map((n) => [n.date, n.capacity === null || n.booked === null ? 1 : n.capacity - n.booked])), ctx: ctxStay, maxLos: MAX_LOS };
  const old = new Set(findStrandedNights({ ...span, index: indexRules(rules.effective) }).filter((n) => n.cause === "restrictions").map((n) => n.date));
  const orphaned = findStrandedNights({ ...span, index: indexRules([...rules.effective, { ...draft, id: "candidate", source: "rule" }]) }).filter((n) => n.cause === "restrictions" && !old.has(n.date)).map((n) => n.date);
  return { ok: true as const, simulation, orphaned, comparable: { weeks: comparable.weeks, from: comparable.sourceFrom, to: comparable.sourceTo }, pressure: d.nights.filter((n) => n.date >= draft.dateFrom && n.date <= draft.dateTo).map((n) => ({ date: n.date, pressure: pressureOf(n) })) };
}

async function simulateRoute(ctx: HotelContext): Promise<ModuleResult> {
  const p = parseDraft(await bodyOf(ctx), hotelToday(ctx.now(), ctx.hotel.timezone));
  if (!p.ok) return ko(p.error, 422);
  const r = await simulate(ctx, p.draft);
  return r.ok ? ok({ persisted: false, asOf: ctx.now().toISOString(), draft: p.draft, simulation: r.simulation, orphaned: r.orphaned, comparable: r.comparable, pressure: r.pressure }) : r.result;
}

async function save(ctx: HotelContext): Promise<ModuleResult> {
  if (!isManager(ctx.profile)) return FORBIDDEN;
  const b = await bodyOf(ctx), p = parseDraft(b, hotelToday(ctx.now(), ctx.hotel.timezone));
  if (!p.ok) return ko(p.error, 422);
  if (b.id !== null && b.id !== undefined && !isId(b.id)) return ko("Identifiant invalide", 400);
  const d = p.draft;
  if (!d.label || !d.reason) return ko("Intitulé et motif obligatoires", 422);
  const r = await simulate(ctx, d);
  if (!r.ok) return r.result;
  const { byLos: _, ...simulation } = r.simulation;
  return await saveVersioned(ctx, "hotel_restriction_rules", b.id ?? null, b.expectedVersion, {
    label: d.label, date_from: d.dateFrom, date_to: d.dateTo, weekdays: d.weekdays, room_type_id: d.roomTypeId, rate_plan_id: d.ratePlanId, channel: d.channel, min_stay_arrival: d.minStayArrival,
    min_stay_through: d.minStayThrough, max_stay: d.maxStay, closed_to_arrival: d.closedToArrival, closed_to_departure: d.closedToDeparture, stop_sell: d.stopSell, origin: d.origin, reason: d.reason, review_date: d.reviewDate,
    evidence: { key: typeof b.key === "string" ? b.key.slice(0, 120) : null, simulatedAt: ctx.now().toISOString(), simulation, orphaned: r.orphaned, comparable: r.comparable }, change_reason: null,
  }, "Enregistrement de la restriction");
}

async function decide(ctx: HotelContext): Promise<ModuleResult> {
  if (!isManager(ctx.profile)) return FORBIDDEN;
  const b = await bodyOf(ctx);
  if (!b || !isId(b.id) || !["accept", "reject", "lift"].includes(b.action) || !Number.isInteger(b.expectedVersion)) return ko("id, action (accept, reject, lift) et expectedVersion obligatoires", 400);
  const { data, error } = await ctx.supabase.rpc("decide_restriction", { p_hotel_id: ctx.hotel.id, p_rule_id: b.id, p_action: b.action, p_expected_version: b.expectedVersion, p_reason: reasonOf(b) });
  if (error?.message?.includes("VERSION_CONFLICT")) return CONFLICT;
  if (error && /RATE_(BELOW|ABOVE)_PLAN/.test(error.message)) return ko("Un tarif du calendrier est hors des bornes de son plan : corrigez-le avant de poser la restriction.", 422);
  if (error) return dbError(error, "Décision sur la restriction");
  const row = Array.isArray(data) ? data[0] : data;
  return ok({ data: presentRule(row), sentExternally: false });
}

async function evaluate(ctx: HotelContext): Promise<ModuleResult> {
  const b = await bodyOf(ctx);
  if (!b || !isIsoDate(b.arrival) || !Number.isInteger(b.nights) || b.nights < 1 || b.nights > 60) return ko("Arrivée valide et durée de 1 à 60 nuits obligatoires", 400);
  if (b.arrival < hotelToday(ctx.now(), ctx.hotel.timezone)) return ko("Arrivée déjà passée", 422);
  const s = await structure(ctx);
  if (!s.ok) return s.result;
  const sel = contextFrom(b, s);
  if ("status" in sel) return sel;
  const rules = await currentRules(ctx, b.arrival, shiftDate(b.arrival, b.nights));
  if (!rules.ok) return rules.result;
  const index = indexRules(rules.effective), decision = evaluateStay({ ...sel, arrival: b.arrival, nights: b.nights }, index);
  const alternatives = decision.sellable ? [] : [0, 1, -1, 2, -2, 3].flatMap((x) => [0, 1, 2].map((n) => ({ arrival: shiftDate(b.arrival, x), nights: b.nights + n })))
    .filter((x) => x.arrival >= hotelToday(ctx.now(), ctx.hotel.timezone) && evaluateStay({ ...sel, ...x }, index).sellable).slice(0, 3);
  return ok({ ...sel, arrival: b.arrival, nights: b.nights, departure: shiftDate(b.arrival, b.nights), ...decision, alternatives, note: "Restrictions enregistrées dans FLOWTYM seulement ; la disponibilité des chambres et les réglages du PMS ne sont pas vérifiés." });
}

async function overbooking(ctx: HotelContext): Promise<ModuleResult> {
  const p = periodOf(ctx, 62);
  if ("status" in p) return p;
  const today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const [s, d, y, source] = await Promise.all([structure(ctx), demand(ctx, p.from, p.to), loadYieldContext(ctx), configuredReservationSource(ctx)]);
  if (!s.ok) return s.result;
  if (!d.ok) return d.result;
  if (!y.ok) return y.result;
  const b = await bookings(ctx, p.to, d.source ?? source);
  if (!b.ok) return b.result;
  const { settings, economics, adr, sources } = y.value, estimate = estimateNoShow(b.rows, { asOfDate: today });
  const margin = adr === null || economics.commissionPct === null || economics.variableCostPerRoom === null ? null : Math.round((adr * (1 - economics.commissionPct / 100) - economics.variableCostPerRoom) * 100) / 100;
  const netRows = b.rows.map((r) => r.revenue_basis === "net_of_tax" ? r : { ...r, room_revenue: null });
  const protection = protectionByWeekday(netRows, { asOfDate: today, commissionPct: economics.commissionPct, capacity: ctx.hotel.room_count });
  const discounted = s.ratePlans.filter((x) => x.discounted);
  return ok({
    ...p, asOf: ctx.now().toISOString(), nature: "recommendation", canEdit: isManager(ctx.profile), currency: ctx.hotel.currency,
    estimate, settings: { walkCost: settings.walkCost, maxPct: settings.overbookingMaxPct, minSample: settings.overbookingMinSample }, margin: { value: margin, adr, commissionPct: economics.commissionPct, commissionSource: sources.commission, variableCost: economics.variableCostPerRoom },
    protection, protectionLeadDays: PROTECTION_LEAD_DAYS, discountedPlans: discounted,
    nights: d.nights.map((n) => {
      const keep = protection[new Date(`${n.date}T00:00:00Z`).getUTCDay()].rooms, left = n.capacity === null || n.booked === null ? null : n.capacity - n.booked;
      return { date: n.date, capacity: n.capacity, booked: n.booked, unconstrained: n.unconstrained === null ? null : Math.round(n.unconstrained * 10) / 10, roomsLeft: left,
        overbooking: decideOverbooking({ capacity: n.capacity, unconstrained: n.unconstrained, estimate, minSample: settings.overbookingMinSample, netRoomMargin: margin, walkCost: settings.walkCost, maxPct: settings.overbookingMaxPct }),
        // Avant J-7 seulement : ensuite, la demande tardive à protéger est déjà là.
        protect: keep, protectionTriggered: keep > 0 && left !== null && left > 0 && left <= keep && daysBetween(today, n.date) > PROTECTION_LEAD_DAYS };
    }),
    unavailable: [...d.unavailable, ...(b.reason ? [{ field: "réservations", reason: b.reason }] : [])],
  });
}

export const restrictionsModule: HotelModule = async (ctx) => {
  switch (`${ctx.method} ${ctx.path}`) {
    case "GET ": return await overview(ctx);
    case "GET overbooking": return await overbooking(ctx);
    case "GET history": return await history(ctx, ["restriction"]);
    case "POST evaluate": return await evaluate(ctx);
    case "POST simulate": return await simulateRoute(ctx);
    case "POST save": return await save(ctx);
    case "POST decide": return await decide(ctx);
    default: return null;
  }
};
