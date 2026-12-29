/** Groupes et déplacement : /hotels/{id}/groups/… Contrat : docs/api/groups.md. */
import { analyzeGroup, dateAlternatives, groupScenarios, weightedTransientAdr, GROUP_ENGINE_VERSION, type GroupInputs, type GroupNightContext } from "../_shared/groupDisplacement.ts";
import { daysBetween, shiftDate } from "../_shared/demandForecast.ts";
import { calculateVariationPct } from "../_shared/kpi.ts";
import { readAllPages } from "../_shared/pagedRead.ts";
import { loadDemandForecast, loadNightlyPosition } from "./lib/nightly.ts";
import { isVersionConflict } from "./lib/budgetLanding.ts";
import { dbError, hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST = "id,name,reference,arrival,departure,room_nights,peak_rooms,currency,proposed_rate,option_date,release_date,cutoff_date,status,decision,decided_rate,decided_at,in_pms,version,inputs_version,updated_at";
const OPEN = ["inquiry", "offered", "option"];
const MAX_SHIFT = 14;
const conflict = () => ko("Ce dossier a été modifié entre-temps. Rechargez-le avant de recommencer.", 409, { code: "VERSION_CONFLICT" });
const writeError = (e: { code?: string; message?: string }, action: string) => isVersionConflict(e) ? conflict()
  : e.code === "23514" ? ko("Une valeur du dossier est hors limites (dates, pourcentages, montants) ou contient une adresse e-mail.", 422) : dbError(e, action);

type Row = Record<string, unknown>;
/** Valide la saisie et renvoie à la fois la ligne à enregistrer et les entrées du calcul. */
export function parseGroup(body: Row | null): { ok: true; payload: Row; input: GroupInputs } | { ok: false; error: string } {
  const b = body ?? {}, errors: string[] = [];
  const number = (key: string, label: string, min: number, max: number, belowMax = false): number | null => {
    const v = b[key];
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    if (typeof v === "boolean" || !Number.isFinite(n) || n < min || n > max || (belowMax && n === max)) { errors.push(`${label} invalide`); return null; }
    return n;
  };
  const text = (key: string, label: string, max: number): string | null => {
    const v = typeof b[key] === "string" ? (b[key] as string).trim() : "";
    if (v.length > max) errors.push(`${label} trop long (${max} caractères au plus)`);
    if (v.includes("@")) errors.push(`${label} : pas d'adresse e-mail ni de donnée personnelle`);
    return v || null;
  };
  const date = (key: string, label: string): string | null => {
    const v = b[key];
    if (v === null || v === undefined || v === "") return null;
    if (!isIsoDate(v)) { errors.push(`${label} invalide`); return null; }
    return v;
  };
  const name = text("name", "Nom du dossier", 120);
  if (!name || name.length < 2) errors.push("Nom du dossier obligatoire");
  const arrival = date("arrival", "Date d'arrivée"), departure = date("departure", "Date de départ");
  if (!arrival || !departure) errors.push("Dates d'arrivée et de départ obligatoires");
  else if (departure <= arrival || daysBetween(arrival, departure) > 62) errors.push("Le séjour doit durer de 1 à 62 nuits");
  const blocks: GroupInputs["blocks"] = [];
  for (const x of Array.isArray(b.blocks) ? b.blocks as Row[] : []) {
    const rooms = Number(x?.rooms), type = x?.room_type_id ?? null;
    if (rooms === 0) continue;
    if (!isIsoDate(x?.date) || !Number.isInteger(rooms) || rooms < 0 || rooms > 5000 || (type !== null && !(typeof type === "string" && UUID.test(type)))) { errors.push("Bloc de chambres invalide"); break; }
    if (arrival && departure && (x.date < arrival || x.date >= departure)) { errors.push("Une nuit du bloc est hors du séjour"); break; }
    blocks.push({ date: x.date, room_type_id: type as string | null, rooms });
  }
  if (!blocks.length) errors.push("Indiquez au moins une chambre");
  const total = blocks.reduce((s, x) => s + x.rooms, 0), free = number("free_room_nights", "Nuitées gratuites", 0, 100_000) ?? 0;
  if (!Number.isInteger(free) || (total > 0 && free >= total)) errors.push("Les nuitées gratuites doivent rester inférieures au total du bloc");
  const rate = number("proposed_rate", "Tarif proposé", 0, 100_000);
  const payload: Row = {
    name, reference: text("reference", "Référence", 60), arrival, departure, blocks, proposed_rate: rate || null, free_room_nights: free,
    commission_pct: number("commission_pct", "Commission", 0, 100, true), variable_cost_per_room: number("variable_cost_per_room", "Coût variable", 0, 100_000),
    meals_revenue: number("meals_revenue", "CA restauration", 0, 1e9), meals_margin_pct: number("meals_margin_pct", "Marge restauration", 0, 100),
    meeting_revenue: number("meeting_revenue", "CA séminaire", 0, 1e9), meeting_margin_pct: number("meeting_margin_pct", "Marge séminaire", 0, 100),
    transient_distribution_pct: number("transient_distribution_pct", "Distribution des individuels", 0, 100, true),
    transient_ancillary_margin: number("transient_ancillary_margin", "Marge annexe des individuels", 0, 100_000),
    max_negotiation_gap_pct: number("max_negotiation_gap_pct", "Écart négociable", 0, 100) ?? 25,
    option_date: date("option_date", "Date d'option"), release_date: date("release_date", "Date de rétrocession"), cutoff_date: date("cutoff_date", "Date limite de liste"),
    deposit_terms: text("deposit_terms", "Conditions d'acompte", 500), notes: text("notes", "Notes", 1000), in_pms: b.in_pms === true,
  };
  if (errors.length) return { ok: false, error: [...new Set(errors)].join(" ; ") };
  return { ok: true, payload, input: toInput(payload) };
}
const n = (v: unknown): number | null => v === null || v === undefined ? null : Number(v);
function toInput(r: Row): GroupInputs {
  return {
    arrival: r.arrival as string, departure: r.departure as string, blocks: r.blocks as GroupInputs["blocks"], proposedRate: n(r.proposed_rate), freeRoomNights: Number(r.free_room_nights ?? 0),
    commissionPct: n(r.commission_pct), variableCostPerRoom: n(r.variable_cost_per_room), mealsRevenue: n(r.meals_revenue), mealsMarginPct: n(r.meals_margin_pct),
    meetingRevenue: n(r.meeting_revenue), meetingMarginPct: n(r.meeting_margin_pct), transientDistributionPct: n(r.transient_distribution_pct),
    transientAncillaryMargin: n(r.transient_ancillary_margin), maxNegotiationGapPct: Number(r.max_negotiation_gap_pct ?? 25),
  };
}

/** Coût de distribution : saisi au dossier, sinon paramètre de l'hôtel, sinon mesuré sur 365 nuits réalisées. */
async function distribution(ctx: HotelContext, given: number | null): Promise<{ pct: number | null; source: string }> {
  if (given !== null) return { pct: given, source: "saisi au dossier" };
  const { data } = await ctx.supabase.from("hotel_parameters_profiles").select("distribution_cost_pct").eq("hotel_id", ctx.hotel.id).maybeSingle();
  if (data?.distribution_cost_pct !== null && data?.distribution_cost_pct !== undefined) return { pct: Number(data.distribution_cost_pct), source: "paramètres de l'hôtel" };
  const today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const past = await loadNightlyPosition(ctx, shiftDate(today, -365), shiftDate(today, -1), { withLastYear: false });
  const nights = past.ok ? past.value.nights.filter((x) => x.distributionCost !== null && x.revenue !== null) : [];
  const revenue = nights.reduce((s, x) => s + (x.revenue as number), 0);
  if (nights.length < 60 || revenue <= 0) return { pct: null, source: "inconnu" };
  return { pct: Math.round(nights.reduce((s, x) => s + (x.distributionCost as number), 0) / revenue * 1000) / 10, source: `mesuré sur ${nights.length} nuits réalisées` };
}

const list = (v: unknown, min: number, max: number, count: number): number[] | null => {
  if (!Array.isArray(v)) return null;
  const out = [...new Set(v.map(Number))].filter((x) => Number.isFinite(x) && x >= min && x <= max).slice(0, count);
  return out.length ? out.sort((a, b) => a - b) : null;
};

async function computeAnalysis(ctx: HotelContext, input: GroupInputs, selfId: string | null, inPms: boolean, options: Row): Promise<{ ok: true; value: Row & { analysis: ReturnType<typeof analyzeGroup> } } | { ok: false; result: ModuleResult }> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone);
  if (inPms) return { ok: false, result: ko("Ce bloc est déjà compté dans le carnet PMS : l'analyse de déplacement le compterait deux fois.", 422, { code: "ALREADY_IN_PMS" }) };
  if (input.arrival < today) return { ok: false, result: ko("L'arrivée est passée : aucune analyse de déplacement possible.", 422) };
  const from = shiftDate(input.arrival, -MAX_SHIFT) < today ? today : shiftDate(input.arrival, -MAX_SHIFT), to = shiftDate(input.departure, MAX_SHIFT - 1);
  const [forecast, dist, others, types, snaps] = await Promise.all([
    loadDemandForecast(ctx, from, to), distribution(ctx, input.transientDistributionPct),
    ctx.supabase.from("hotel_group_requests").select("id,name,status,blocks").eq("hotel_id", ctx.hotel.id).in("status", ["option", "confirmed"]).eq("in_pms", false).lte("arrival", to).gt("departure", from).limit(1000),
    ctx.supabase.from("hotel_room_types").select("id,code,name,rooms_count").eq("hotel_id", ctx.hotel.id),
    readAllPages(() => ctx.supabase.from("hotel_inventory_snapshots").select("id,room_type_id,stay_date,rooms_available,snapshot_at").eq("hotel_id", ctx.hotel.id).in("source_status", ["real", "imported"])
      .not("room_type_id", "is", null).gte("stay_date", input.arrival).lt("stay_date", input.departure).gte("snapshot_at", new Date(ctx.now().getTime() - 3 * 86_400_000).toISOString()).order("snapshot_at").order("id"), { maxRows: 50_000 }),
  ]);
  if (!forecast.ok) return forecast;
  if (others.error) return { ok: false, result: dbError(others.error, "Lecture des autres groupes") };
  const confirmed = new Map<string, number>(), optional = new Map<string, number>(), otherNames = new Set<string>();
  for (const g of others.data ?? []) {
    if (g.id === selfId) continue;
    const target = g.status === "confirmed" ? confirmed : optional;
    for (const x of g.blocks) { target.set(x.date, (target.get(x.date) ?? 0) + Number(x.rooms)); if (x.date >= input.arrival && x.date < input.departure) otherNames.add(g.name); }
  }
  const position = new Map(forecast.position.nights.map((x) => [x.date, x]));
  // Inventaire : une réservation écartée de la demande occupe toujours sa chambre.
  const physicalRooms = (n: { rooms: number | null; heldRooms: number } | undefined) => !n || n.rooms === null ? null : n.rooms + n.heldRooms;
  const context: GroupNightContext[] = forecast.value.nights.map((f) => ({
    date: f.date, capacity: position.get(f.date)?.capacity ?? null, booked: physicalRooms(position.get(f.date)), forecast: f,
    otherConfirmed: confirmed.get(f.date) ?? 0, otherOptions: optional.get(f.date) ?? 0,
  }));
  const full: GroupInputs = { ...input, transientDistributionPct: dist.pct };
  const analysis = analyzeGroup(full, context);
  if (otherNames.size) analysis.assumptions.push(`Autres groupes hors PMS pris en compte sur ces dates : ${[...otherNames].slice(0, 5).join(", ")}.`);

  // Typologies : contrôle d'information, le déplacement se calcule à l'échelle de l'hôtel.
  const typeById = new Map((types.data ?? []).map((t: Row) => [t.id, t]));
  const available = new Map((snaps.status === "ok" ? snaps.rows : []).map((s) => [`${s.room_type_id}|${s.stay_date}`, s.rooms_available === null ? null : Number(s.rooms_available)]));
  const typeWarnings: string[] = [];
  const worst = new Map<string, { rooms: number; limit: number; physical: boolean; date: string }>();
  for (const b of input.blocks) {
    if (!b.room_type_id) continue;
    const t = typeById.get(b.room_type_id) as Row | undefined;
    if (!t) return { ok: false, result: ko("Typologie inconnue pour cet hôtel", 422) };
    const physical = t.rooms_count === null ? null : Number(t.rooms_count), free = available.get(`${b.room_type_id}|${b.date}`) ?? null;
    const limit = physical !== null && b.rooms > physical ? physical : free !== null && b.rooms > free ? free : null;
    const w = worst.get(b.room_type_id);
    if (limit !== null && (!w || b.rooms - limit > w.rooms - w.limit)) worst.set(b.room_type_id, { rooms: b.rooms, limit, physical: limit === physical, date: b.date });
  }
  for (const [id, w] of worst) typeWarnings.push(`${(typeById.get(id) as Row).name} : ${w.rooms} demandées le ${w.date.split("-").reverse().join("/")}, ${w.limit} ${w.physical ? "existantes" : "libres selon la dernière photo d'inventaire"}.`);

  const minimum = analysis.cases?.prudent.minimumRate ?? null;
  const reference = input.proposedRate ?? minimum ?? weightedTransientAdr(analysis.nights);
  const rates = list(options.scenarioRates, 1, 100_000, 8) ?? (reference ? [...new Set([0.9, 0.95, 1, 1.05, 1.1].map((k) => Math.max(1, Math.round(reference * k))))] : []);
  const sizes = list(options.scenarioSizes, 10, 300, 6) ?? [50, 75, 100, 125];
  const adr = weightedTransientAdr(analysis.nights);
  return { ok: true, value: {
    analysis, scenarios: rates.length ? groupScenarios(full, context, rates, sizes) : [], alternatives: dateAlternatives(full, context, MAX_SHIFT, today), typeWarnings,
    context: {
      nature: "recommendation", computedAt: ctx.now().toISOString(), currency: ctx.hotel.currency, transientAdr: adr,
      rateVsTransientPct: calculateVariationPct(input.proposedRate, adr), distributionPct: dist.pct, distributionSource: dist.source,
      forecastModel: forecast.value.modelVersion, reservationsSource: forecast.position.sources.reservations, reservationsAsOf: forecast.position.sources.reservationsAsOf,
    },
  } };
}

export const groupsModule: HotelModule = async (ctx) => {
  const { supabase, hotel, method, path } = ctx;
  const today = hotelToday(ctx.now(), hotel.timezone);
  if (method === "GET" && path === "") {
    const [requests, analyses, types, params] = await Promise.all([
      readAllPages(() => supabase.from("hotel_group_requests").select(LIST).eq("hotel_id", hotel.id).order("arrival", { ascending: false }).order("id"), { maxRows: 5000 }),
      readAllPages(() => supabase.from("hotel_group_analyses").select("id,request_id,inputs_version,proposal,target_rate,created_at").eq("hotel_id", hotel.id).order("created_at").order("id"), { maxRows: 50_000 }),
      supabase.from("hotel_room_types").select("id,code,name,rooms_count").eq("hotel_id", hotel.id).order("name"),
      supabase.from("hotel_parameters_profiles").select("distribution_cost_pct").eq("hotel_id", hotel.id).maybeSingle(),
    ]);
    if (requests.status !== "ok") return requests.error ? dbError(requests.error, "Lecture des dossiers") : ko("Trop de dossiers à lire", 413);
    if (analyses.status !== "ok") return analyses.error ? dbError(analyses.error, "Lecture des analyses") : ko("Trop d'analyses à lire", 413);
    const latest = new Map(analyses.rows.map((a) => [a.request_id, a]));
    return ok({
      today, currency: hotel.currency, roomCount: hotel.room_count, canManage: isManager(ctx.profile), roomTypes: types.data ?? [], hotelDistributionPct: n(params.data?.distribution_cost_pct),
      requests: requests.rows.map((r) => {
        const a = latest.get(r.id) ?? null;
        const deadlines = !OPEN.includes(r.status) && r.status !== "confirmed" ? [] : ([["option", OPEN.includes(r.status) ? r.option_date : null], ["cutoff", r.cutoff_date], ["release", r.release_date]] as const)
          .filter(([, d]) => d).map(([kind, d]) => ({ kind, date: d as string, days: daysBetween(today, d as string) }));
        return { ...r, deadlines, analysis: a && { proposal: a.proposal, targetRate: n(a.target_rate), createdAt: a.created_at, current: a.inputs_version === r.inputs_version } };
      }),
    });
  }
  if (method === "POST" && path === "analyze") {
    const body = await ctx.readJson().catch(() => null);
    const parsed = parseGroup(body);
    if (!parsed.ok) return ko(parsed.error, 400);
    const r = await computeAnalysis(ctx, parsed.input, typeof body?.id === "string" ? body.id : null, parsed.payload.in_pms === true, body ?? {});
    return r.ok ? ok({ saved: false, ...r.value }) : r.result;
  }
  if (method === "POST" && path === "save") {
    const body = await ctx.readJson().catch(() => null);
    const parsed = parseGroup(body);
    if (!parsed.ok) return ko(parsed.error, 400);
    const id = typeof body?.id === "string" && UUID.test(body.id) ? body.id : null;
    const { data, error } = await supabase.rpc("save_group_request", { p_hotel_id: hotel.id, p_id: id, p_expected_version: Number.isInteger(body?.version) ? body.version : null, p_payload: parsed.payload, p_reason: typeof body?.reason === "string" ? body.reason : null });
    return error ? writeError(error, "Enregistrement du dossier") : ok({ request: data }, id ? 200 : 201);
  }
  const m = path.match(/^([0-9a-f-]{36})(?:\/(analyze|decision|status))?$/i);
  if (!m || !UUID.test(m[1])) return null;
  const { data: request, error } = await supabase.from("hotel_group_requests").select("*").eq("id", m[1]).eq("hotel_id", hotel.id).maybeSingle();
  if (error) return dbError(error, "Lecture du dossier");
  if (!request) return ko("Dossier introuvable", 404);
  if (method === "GET" && !m[2]) {
    const [events, last] = await Promise.all([
      supabase.from("hotel_group_events").select("id,action,request_version,before_state,after_state,reason_text,created_at,actor_user_id,users(full_name)").eq("request_id", request.id).order("created_at", { ascending: false }).limit(200),
      supabase.from("hotel_group_analyses").select("*").eq("request_id", request.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (events.error || last.error) return dbError(events.error ?? last.error, "Lecture du dossier");
    return ok({ request, analysis: last.data, events: (events.data ?? []).map((e: Row) => {
      const before = e.before_state as Row | null, after = e.after_state as Row;
      const ignored = ["version", "inputs_version", "updated_at", "updated_by", "decided_at", "room_nights", "peak_rooms"];
      return { id: e.id, action: e.action, version: e.request_version, reason: e.reason_text, at: e.created_at, actor: (e.users as Row | null)?.full_name ?? null,
        status: after.status, decision: after.decision, rate: n(after.decided_rate),
        changed: before ? Object.keys(after).filter((k) => !ignored.includes(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k])) : [] };
    }) });
  }
  if (method !== "POST") return null;
  if (!isManager(ctx.profile)) return ko("Action non autorisée pour votre rôle", 403);
  const body = await ctx.readJson().catch(() => ({})) ?? {};
  const version = Number.isInteger(body.version) ? body.version : null;
  if (m[2] === "analyze") {
    if (version !== request.version) return conflict();
    const r = await computeAnalysis(ctx, toInput(request), request.id, request.in_pms, body);
    if (!r.ok) return r.result;
    const { data, error: e } = await supabase.from("hotel_group_analyses").insert({
      organization_id: hotel.organization_id, hotel_id: hotel.id, request_id: request.id, inputs_version: request.inputs_version, engine_version: GROUP_ENGINE_VERSION,
      proposal: r.value.analysis.proposal, target_rate: r.value.analysis.targetRate, result: r.value, created_by: ctx.profile.id,
    }).select("id,created_at").single();
    return e ? dbError(e, "Enregistrement de l'analyse") : ok({ saved: true, analysisId: data.id, ...r.value }, 201);
  }
  if (m[2] === "decision") {
    const { data, error: e } = await supabase.rpc("decide_group_request", { p_hotel_id: hotel.id, p_id: request.id, p_expected_version: version, p_analysis_id: body.analysisId ?? null, p_decision: body.decision ?? null, p_rate: n(body.rate), p_reason: body.reason ?? null });
    return e ? writeError(e, "Enregistrement de la décision") : ok({ request: data });
  }
  if (m[2] === "status") {
    const { data, error: e } = await supabase.rpc("change_group_status", { p_hotel_id: hotel.id, p_id: request.id, p_expected_version: version, p_status: String(body.status ?? ""), p_reason: body.reason ?? null });
    return e ? writeError(e, "Changement de statut") : ok({ request: data });
  }
  return null;
};
