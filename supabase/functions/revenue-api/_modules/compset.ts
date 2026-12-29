/** Rate shopper : /hotels/{id}/compset/… — voir docs/api/compset.md. Lecture de relevés autorisés seulement, aucune collecte. */
import {
  buildParity, buildRateGrid, compsetQuality, detectRateChanges, EXCLUSION_LABELS, nightHistory, summarizePositioning,
  type Availability, type CategoryMapping, type CompsetCriteria, type CompsetMember, type CompsetObservation, type OwnChannelObservation, type OwnRate,
} from "../_shared/compset.ts";
import { daysBetween, shiftDate } from "../_shared/demandForecast.ts";
import { readAllPages, truncatedReadMessage } from "../_shared/pagedRead.ts";
import { dbError, hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const MAX_ROWS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const num = (v: unknown): number | null => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const str = (v: unknown): string | null => typeof v === "string" && v.trim() !== "" ? v.trim() : null;

class Stop extends Error { constructor(readonly result: ModuleResult) { super("stop"); } }
// deno-lint-ignore no-explicit-any
async function all(label: string, build: () => any): Promise<any[]> {
  const r = await readAllPages(build, { maxRows: MAX_ROWS });
  if (r.status === "truncated") throw new Stop(ko(`${truncatedReadMessage(label, MAX_ROWS)} Réduisez la période.`, 413));
  if (r.status === "error") throw new Stop(dbError(r.error, `Lecture (${label})`));
  return r.rows;
}

async function configuration(ctx: HotelContext) {
  const { supabase, hotel } = ctx;
  const [groups, members, competitors, mappings, roomTypes, plans, params] = await Promise.all([
    all("groupes", () => supabase.from("hotel_compset_groups").select("id,name,kind,description,is_active,version,updated_at").eq("hotel_id", hotel.id).order("kind").order("name").order("id")),
    all("membres", () => supabase.from("hotel_compset_members").select("id,group_id,competitor_id,weight,active_from,active_to").eq("hotel_id", hotel.id).order("id")),
    all("concurrents", () => supabase.from("competitor_hotels").select("id,competitor_name,stars,room_count,distance_meters,is_active").eq("hotel_id", hotel.id).order("competitor_name").order("id")),
    all("correspondances", () => supabase.from("hotel_competitor_category_mappings").select("id,competitor_id,competitor_label,room_type_id,quality,updated_at").eq("hotel_id", hotel.id).order("id")),
    all("catégories", () => supabase.from("hotel_room_types").select("id,code,name").eq("hotel_id", hotel.id).order("code").order("id")),
    all("plans", () => supabase.from("hotel_rate_plans").select("id,code,name").eq("hotel_id", hotel.id).order("code").order("id")),
    supabase.from("hotel_parameters_profiles").select("demand_thresholds").eq("hotel_id", hotel.id).maybeSingle(),
  ]);
  if (params.error) throw new Stop(dbError(params.error, "Lecture des paramètres"));
  return { groups, members, competitors, mappings, roomTypes, plans, pricing: (params.data?.demand_thresholds?.pricing_v1 ?? {}) as Record<string, unknown> };
}
type Config = Awaited<ReturnType<typeof configuration>>;

function selectMembers(cfg: Config, groupId: string | null): { group: { id: string | null; name: string; kind: string; implicit: boolean }; members: CompsetMember[] } {
  const g = groupId ? cfg.groups.find((x) => x.id === groupId) : cfg.groups.find((x) => x.kind === "primary" && x.is_active) ?? cfg.groups.find((x) => x.is_active);
  if (groupId && !g) throw new Stop(ko("Groupe introuvable", 404));
  const name = new Map(cfg.competitors.map((c) => [c.id, c.competitor_name as string]));
  if (g) return {
    group: { id: g.id, name: g.name, kind: g.kind, implicit: false },
    members: cfg.members.filter((m) => m.group_id === g.id).map((m) => ({ competitorId: m.competitor_id, name: name.get(m.competitor_id) ?? "Concurrent", weight: Number(m.weight), activeFrom: m.active_from, activeTo: m.active_to }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
  return {
    group: { id: null, name: "Tous les concurrents déclarés", kind: "implicit", implicit: true },
    members: cfg.competitors.filter((c) => c.is_active).map((c) => ({ competitorId: c.id, name: c.competitor_name, weight: 1, activeFrom: null, activeTo: null })),
  };
}

function readCriteria(ctx: HotelContext, cfg: Config, asOf: string): CompsetCriteria {
  const q = ctx.searchParams, p = cfg.pricing;
  const pick = (key: string, fallback: string | null) => { const v = q.get(key); return v === "all" ? null : v ?? fallback; };
  const intParam = (key: string, fallback: number | null, max: number) => {
    const raw = q.get(key);
    if (raw === null) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new Stop(ko(`Paramètre ${key} invalide`, 400));
    return n;
  };
  const refType = cfg.roomTypes.find((r) => r.code === p.compset_reference_room_type_code)?.id ?? null;
  const roomTypeId = q.get("roomTypeId") ?? refType ?? cfg.roomTypes[0]?.id ?? null;
  if (roomTypeId && !cfg.roomTypes.some((r) => r.id === roomTypeId)) throw new Stop(ko("Catégorie introuvable", 404));
  return {
    asOf, currency: ctx.hotel.currency || "EUR", maxAgeHours: num(p.max_observation_age_hours) ?? 72, roomTypeId,
    los: intParam("los", num(p.compset_los) ?? 1, 60), guests: intParam("guests", num(p.compset_pos) ?? 2, 20),
    channel: pick("channel", str(p.compset_channel)), plan: pick("plan", str(p.compset_rate_plan)),
    referenceLabel: str(p.compset_room_type), referenceRoomTypeId: refType,
  };
}

/** Relevés des deux tables existantes. Un relevé sans identifiant est rapproché par le nom déclaré. */
async function loadObservations(ctx: HotelContext, cfg: Config, from: string, to: string, since: string | null): Promise<CompsetObservation[]> {
  const { supabase, hotel } = ctx;
  const byName = new Map(cfg.competitors.map((c) => [String(c.competitor_name).trim().toLowerCase(), c.id as string]));
  // deno-lint-ignore no-explicit-any
  const window = (q: any) => (since ? q.gte("observed_at", since) : q).gte("stay_date", from).lte("stay_date", to).lte("observed_at", ctx.now().toISOString()).order("stay_date").order("id");
  const [imported, lighthouse] = await Promise.all([
    all("relevés concurrents", () => window(supabase.from("hotel_competitor_rate_observations")
      .select("id,competitor_id,competitor_name,stay_date,observed_at,source_system,rate_amount,availability_status,room_type_label,rate_plan_label,los_nights,guests_count,breakfast_included,refundable,channel,currency").eq("hotel_id", hotel.id))),
    all("relevés Lighthouse", () => window(supabase.from("lighthouse_rate_observations")
      .select("id,competitor_id,competitor_name,stay_date,observed_at,rate_amount,availability_status,room_type,rate_plan,los,pos,channel,currency").eq("hotel_id", hotel.id).in("source_status", ["live", "imported"]))),
  ]);
  const id = (r: { competitor_id: string | null; competitor_name: string }) => r.competitor_id ?? byName.get(String(r.competitor_name).trim().toLowerCase()) ?? null;
  const status = (s: string): Availability => s === "error" ? "unknown" : s as Availability;
  return [
    ...imported.map((r): CompsetObservation => ({ id: r.id, competitorId: id(r), competitorName: r.competitor_name, stayDate: r.stay_date, observedAt: r.observed_at, source: r.source_system, status: status(r.availability_status), rate: num(r.rate_amount), currency: r.currency, roomLabel: r.room_type_label, planLabel: r.rate_plan_label, los: num(r.los_nights), guests: num(r.guests_count), channel: r.channel, breakfast: r.breakfast_included, refundable: r.refundable })),
    ...lighthouse.map((r): CompsetObservation => ({ id: r.id, competitorId: id(r), competitorName: r.competitor_name, stayDate: r.stay_date, observedAt: r.observed_at, source: "lighthouse", status: status(r.availability_status), rate: num(r.rate_amount), currency: r.currency, roomLabel: r.room_type, planLabel: r.rate_plan, los: num(r.los), guests: num(r.pos), channel: r.channel, breakfast: null, refundable: null })),
  ];
}

/** Tarif de l'hôtel pour la catégorie choisie : planning tarifaire d'abord, sinon dernier tarif importé du PMS. */
async function loadOwnRates(ctx: HotelContext, cfg: Config, roomTypeId: string | null, from: string, to: string): Promise<{ rates: Map<string, OwnRate>; plan: string | null }> {
  const out = new Map<string, OwnRate>();
  const plan = cfg.plans.find((p) => p.code === cfg.pricing.base_rate_plan_code) ?? cfg.plans.find((p) => p.code === "BAR");
  if (!roomTypeId || !plan) return { rates: out, plan: null };
  // deno-lint-ignore no-explicit-any
  const scope = (q: any) => q.eq("hotel_id", ctx.hotel.id).eq("room_type_id", roomTypeId).eq("rate_plan_id", plan.id).gte("stay_date", from).lte("stay_date", to);
  const [observed, planned] = await Promise.all([
    all("tarifs importés", () => scope(ctx.supabase.from("hotel_rate_plan_observations").select("id,stay_date,rate_amount,snapshot_at,source_system,availability_status")).in("source_status", ["imported", "live"]).order("snapshot_at").order("id")),
    all("planning tarifaire", () => scope(ctx.supabase.from("hotel_rate_calendar_entries").select("id,stay_date,rate_amount,stop_sell,updated_at")).order("stay_date").order("id")),
  ]);
  for (const r of observed) out.set(r.stay_date, { rate: num(r.rate_amount), source: r.source_system, asOf: r.snapshot_at, stopSell: ["sold_out", "closed", "zero"].includes(r.availability_status) });
  for (const r of planned) if (r.rate_amount !== null || r.stop_sell) out.set(r.stay_date, { rate: num(r.rate_amount) ?? out.get(r.stay_date)?.rate ?? null, source: "planning tarifaire", asOf: r.updated_at, stopSell: r.stop_sell });
  return { rates: out, plan: plan.code };
}

async function analysis(ctx: HotelContext): Promise<ModuleResult> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), from = ctx.searchParams.get("from") ?? today, days = Number(ctx.searchParams.get("days") ?? 30);
  if (!isIsoDate(from) || !Number.isInteger(days) || days < 1 || days > 92) return ko("Période invalide (92 nuits au plus)", 400);
  const threshold = Number(ctx.searchParams.get("changePct") ?? 3);
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) return ko("Seuil de variation invalide", 400);
  const to = shiftDate(from, days - 1), asOf = ctx.now().toISOString();
  const cfg = await configuration(ctx), criteria = readCriteria(ctx, cfg, asOf);
  const { group, members } = selectMembers(cfg, ctx.searchParams.get("groupId"));
  // Deux relevés suffisent à la grille ; au-delà, l'historique d'une nuit se lit séparément.
  const lookbackDays = Math.max(21, Math.ceil(criteria.maxAgeHours / 24) + 14);
  const [observations, own] = await Promise.all([
    loadObservations(ctx, cfg, from, to, new Date(ctx.now().getTime() - lookbackDays * 86_400_000).toISOString()), loadOwnRates(ctx, cfg, criteria.roomTypeId, from, to),
  ]);
  const dates = Array.from({ length: days }, (_, i) => shiftDate(from, i)), minimumHotels = num(cfg.pricing.minimum_compset_hotels) ?? 3;
  const grid = buildRateGrid({ dates, members, observations, mappings: toMappings(cfg), own: own.rates, criteria, minimumHotels });
  const quality = compsetQuality(grid.days, members);
  const expected = quality.reduce((s, q) => s + q.expected, 0), observed = quality.reduce((s, q) => s + q.observed, 0), fresh = quality.reduce((s, q) => s + q.fresh, 0);
  const excluded = Object.values(grid.exclusions).reduce((s, n) => s + (n ?? 0), 0);
  const unavailable = [
    ...(!members.length ? [{ field: "grille", reason: "Aucun concurrent déclaré : ajoutez-les dans les réglages du compset." }] : []),
    ...(members.length && !observed ? [{ field: "tarifs concurrents", reason: "Aucun relevé comparable sur la période : importez un export ou saisissez des relevés." }] : []),
    ...(!own.rates.size ? [{ field: "tarif de l'hôtel", reason: "Aucun tarif au planning ni importé pour cette catégorie." }] : []),
  ];
  return ok({
    from, to, today, asOf, nature: "observed", group, members, criteria: { ...criteria, ownPlan: own.plan }, minimumHotels, thresholdPct: threshold, lookbackDays,
    days: grid.days, changes: detectRateChanges(grid.days, threshold),
    positioning: [30, 60, 90].map((h) => ({ horizon: h, ...(days >= h ? summarizePositioning(grid.days.slice(0, h)) : { nights: 0, compared: 0, averageIndex: null, above: 0, aligned: 0, below: 0 }), complete: days >= h })),
    quality: {
      rows: quality, coveragePct: expected ? Math.round(1000 * observed / expected) / 10 : null, freshPct: observed ? Math.round(1000 * fresh / observed) / 10 : null,
      comparablePct: grid.comparable + excluded ? Math.round(1000 * grid.comparable / (grid.comparable + excluded)) / 10 : null, observations: grid.comparable + excluded, comparable: grid.comparable,
      approximate: grid.approximate, unspecified: grid.unspecified, outsideGroup: grid.outsideGroup,
      exclusions: Object.entries(grid.exclusions).map(([reason, count]) => ({ reason, label: EXCLUSION_LABELS[reason as keyof typeof EXCLUSION_LABELS], count })),
    },
    sources: [...new Set(observations.map((o) => o.source))].sort(), unavailable,
  });
}

const toMappings = (cfg: Config): CategoryMapping[] => cfg.mappings.map((m) => ({ competitorId: m.competitor_id, label: m.competitor_label, roomTypeId: m.room_type_id, quality: m.quality }));

async function history(ctx: HotelContext): Promise<ModuleResult> {
  const date = ctx.searchParams.get("date");
  if (!isIsoDate(date)) return ko("Date invalide", 400);
  const cfg = await configuration(ctx), criteria = readCriteria(ctx, cfg, ctx.now().toISOString());
  const { group, members } = selectMembers(cfg, ctx.searchParams.get("groupId"));
  const plan = cfg.plans.find((p) => p.code === cfg.pricing.base_rate_plan_code) ?? cfg.plans.find((p) => p.code === "BAR");
  const [observations, own, audit] = await Promise.all([
    loadObservations(ctx, cfg, date, date, null),
    !criteria.roomTypeId || !plan ? Promise.resolve([]) : all("tarifs importés", () => ctx.supabase.from("hotel_rate_plan_observations").select("id,snapshot_at,rate_amount,source_system").eq("hotel_id", ctx.hotel.id).eq("room_type_id", criteria.roomTypeId).eq("rate_plan_id", plan.id).eq("stay_date", date).in("source_status", ["imported", "live"]).not("rate_amount", "is", null).order("snapshot_at").order("id")),
    !criteria.roomTypeId || !plan ? Promise.resolve([]) : all("journal du planning", () => ctx.supabase.from("hotel_planning_audit_logs").select("id,created_at,after_state").eq("hotel_id", ctx.hotel.id).eq("entity_type", "rate").eq("room_type_id", criteria.roomTypeId).eq("rate_plan_id", plan.id).eq("stay_date", date).order("created_at").order("id")),
  ]);
  const ownPoints = [
    ...own.map((r) => ({ observedAt: r.snapshot_at as string, rate: num(r.rate_amount), source: r.source_system as string })),
    ...audit.map((r) => ({ observedAt: r.created_at as string, rate: num(r.after_state?.rate_amount), source: "planning tarifaire" })),
  ].filter((p) => p.rate !== null).sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  return ok({ date, nature: "observed", asOf: criteria.asOf, group, criteria, series: nightHistory(observations, members, toMappings(cfg), criteria), own: ownPoints });
}

async function parity(ctx: HotelContext): Promise<ModuleResult> {
  const from = ctx.searchParams.get("from") ?? hotelToday(ctx.now(), ctx.hotel.timezone), to = ctx.searchParams.get("to") ?? shiftDate(from, 30);
  if (!isIsoDate(from) || !isIsoDate(to) || from > to || daysBetween(from, to) > 91) return ko("Période invalide (92 nuits au plus)", 400);
  const cfg = await configuration(ctx), criteria = readCriteria(ctx, cfg, ctx.now().toISOString());
  const [manual, lighthouse] = await Promise.all([
    all("relevés par canal", () => ctx.supabase.from("hotel_own_channel_rate_observations").select("id,stay_date,channel,is_direct,observed_at,availability_status,rate_amount,currency,los_nights,guests_count,conditions,source_system").eq("hotel_id", ctx.hotel.id).gte("stay_date", from).lte("stay_date", to).order("stay_date").order("id")),
    all("tarif Lighthouse de l'hôtel", () => ctx.supabase.from("lighthouse_market_observations").select("id,stay_date,source_channel,observed_at,hotel_lowest_rate,hotel_availability_status,los_nights,guests_count,currency").eq("hotel_id", ctx.hotel.id).in("source_status", ["imported", "live"]).gte("stay_date", from).lte("stay_date", to).order("stay_date").order("id")),
  ]);
  const same = (c: string) => c.trim().toUpperCase() === criteria.currency.toUpperCase();
  const rows: OwnChannelObservation[] = [
    ...manual.filter((r) => same(r.currency)).map((r) => ({ id: r.id, stayDate: r.stay_date, channel: r.channel, observedAt: r.observed_at, rate: num(r.rate_amount), status: r.availability_status, los: r.los_nights, guests: r.guests_count, source: r.source_system, conditions: r.conditions, direct: r.is_direct })),
    ...lighthouse.filter((r) => same(r.currency) && (num(r.hotel_lowest_rate) || r.hotel_availability_status === "epuise")).map((r) => ({ id: r.id, stayDate: r.stay_date, channel: r.source_channel, observedAt: r.observed_at, rate: num(r.hotel_lowest_rate) || null, status: num(r.hotel_lowest_rate) ? "available" as const : "sold_out" as const, los: num(r.los_nights), guests: num(r.guests_count), source: "lighthouse", conditions: "tarif le plus bas", direct: /direct|brand|site officiel/i.test(r.source_channel) })),
  ];
  const nights = buildParity(rows, { asOf: criteria.asOf, maxAgeHours: criteria.maxAgeHours, tolerancePct: 1, los: criteria.los ?? 1, guests: criteria.guests ?? 2 });
  return ok({
    from, to, asOf: criteria.asOf, nature: "observed", los: criteria.los ?? 1, guests: criteria.guests ?? 2, tolerancePct: 1, maxAgeHours: criteria.maxAgeHours, nights,
    unavailable: nights.length ? [] : [{ field: "parité", reason: "Aucun relevé des tarifs de l'hôtel par canal pour cette durée et ce nombre de personnes. Saisissez au moins un relevé du canal direct et un d'un autre canal." }],
  });
}

async function settings(ctx: HotelContext): Promise<ModuleResult> {
  const cfg = await configuration(ctx), today = hotelToday(ctx.now(), ctx.hotel.timezone), criteria = readCriteria(ctx, cfg, ctx.now().toISOString());
  const [observations, audit] = await Promise.all([
    loadObservations(ctx, cfg, today, shiftDate(today, 60), new Date(ctx.now().getTime() - 30 * 86_400_000).toISOString()),
    ctx.supabase.from("hotel_compset_audit_logs").select("id,action,entity_id,after_state,created_at,actor:users(full_name)").eq("hotel_id", ctx.hotel.id).order("created_at", { ascending: false }).limit(20),
  ]);
  if (audit.error) return dbError(audit.error, "Lecture du journal");
  const labels = new Map<string, number>(), channels = new Set<string>(), orphans = new Map<string, number>();
  for (const o of observations) {
    if (o.channel) channels.add(o.channel);
    if (!o.competitorId) { orphans.set(o.competitorName, (orphans.get(o.competitorName) ?? 0) + 1); continue; }
    if (o.roomLabel) { const k = JSON.stringify([o.competitorId, o.roomLabel.trim()]); labels.set(k, (labels.get(k) ?? 0) + 1); }
  }
  return ok({
    canManage: isManager(ctx.profile), roomTypes: cfg.roomTypes, channels: [...channels].sort(), reference: { label: criteria.referenceLabel, roomTypeId: criteria.referenceRoomTypeId },
    defaults: { roomTypeId: criteria.roomTypeId, los: criteria.los, guests: criteria.guests, channel: criteria.channel, plan: criteria.plan, maxAgeHours: criteria.maxAgeHours },
    groups: cfg.groups.map((g) => ({ id: g.id, name: g.name, kind: g.kind, description: g.description, isActive: g.is_active, version: g.version, members: cfg.members.filter((m) => m.group_id === g.id).map((m) => ({ competitorId: m.competitor_id, weight: Number(m.weight), activeFrom: m.active_from, activeTo: m.active_to })) })),
    competitors: cfg.competitors.map((c) => {
      const own = cfg.mappings.filter((m) => m.competitor_id === c.id);
      return {
        id: c.id, name: c.competitor_name, stars: c.stars, roomCount: c.room_count, distanceMeters: c.distance_meters, isActive: c.is_active,
        mappingsUpdatedAt: own.reduce<string | null>((a, m) => !a || m.updated_at > a ? m.updated_at : a, null),
        mappings: own.map((m) => ({ label: m.competitor_label, roomTypeId: m.room_type_id, quality: m.quality })),
        observedLabels: [...labels].map(([k, count]) => ({ key: JSON.parse(k) as [string, string], count })).filter((x) => x.key[0] === c.id).map((x) => ({ label: x.key[1], count: x.count })),
      };
    }),
    unmatchedNames: [...orphans].map(([name, count]) => ({ name, count })),
    // deno-lint-ignore no-explicit-any
    audit: (audit.data ?? []).map((a: any) => ({ id: a.id, action: a.action, at: a.created_at, by: a.actor?.full_name ?? null, name: a.after_state?.name ?? a.after_state?.competitor_name ?? cfg.competitors.find((c) => c.id === a.entity_id)?.competitor_name ?? null })),
  });
}

const conflict = (e: { message?: string } | null, action: string) => e?.message?.includes("VERSION_CONFLICT")
  ? ko("Ces réglages ont été modifiés entre-temps. Rechargez avant d'enregistrer.", 409, { code: "VERSION_CONFLICT" }) : e?.message && /invalid input|violates check/i.test(e.message) ? ko("Valeur refusée : vérifiez poids (0 à 100), dates et champs obligatoires", 422) : dbError(e as never, action);

async function write(ctx: HotelContext): Promise<ModuleResult | null> {
  if (!["groups", "competitors", "mappings", "own-rates"].includes(ctx.path)) return null;
  if (!isManager(ctx.profile)) return ko("Droits revenue manager ou administrateur requis", 403);
  let b: Record<string, unknown>;
  try { b = await ctx.readJson(); } catch { return ko("Corps JSON invalide", 400); }
  if (!b || typeof b !== "object" || Array.isArray(b)) return ko("Le corps doit être un objet", 400);
  const p_hotel_id = ctx.hotel.id;
  if (ctx.path === "groups") {
    if (!str(b.name) || !["primary", "secondary", "custom"].includes(String(b.kind)) || !Array.isArray(b.members)) return ko("Nom, type et concurrents obligatoires", 400);
    if (b.members.some((m) => !m || !UUID.test(String(m.competitorId)))) return ko("Concurrent invalide", 400);
    if (b.id && (!UUID.test(String(b.id)) || !Number.isInteger(b.version))) return ko("Identifiant et version obligatoires pour modifier un groupe", 400);
    const { data, error } = await ctx.supabase.rpc("save_compset_group", { p_hotel_id, p_group_id: b.id ?? null, p_name: b.name, p_kind: b.kind, p_description: str(b.description), p_is_active: b.isActive !== false, p_expected_version: b.version ?? null, p_members: b.members });
    if (error?.code === "23505") return ko(/primary/.test(error.message) ? "Un compset principal actif existe déjà : désactivez-le ou changez son type" : "Un groupe de ce nom existe déjà, ou un concurrent est en double", 409);
    return error ? conflict(error, "Enregistrement du groupe") : ok({ group: data });
  }
  if (ctx.path === "competitors") {
    if (!str(b.name)) return ko("Nom du concurrent obligatoire", 400);
    const { data, error } = await ctx.supabase.rpc("create_compset_competitor", { p_hotel_id, p_name: b.name, p_stars: num(b.stars), p_room_count: num(b.roomCount), p_distance_meters: num(b.distanceMeters) });
    if (error?.code === "23505") return ko("Ce concurrent existe déjà", 409);
    return error ? conflict(error, "Ajout du concurrent") : ok({ competitor: data }, 201);
  }
  if (ctx.path === "mappings") {
    if (!UUID.test(String(b.competitorId)) || !Array.isArray(b.mappings)) return ko("Concurrent et correspondances obligatoires", 400);
    const { data, error } = await ctx.supabase.rpc("save_competitor_category_mappings", { p_hotel_id, p_competitor_id: b.competitorId, p_mappings: b.mappings, p_expected_updated_at: b.expectedUpdatedAt ?? null });
    return error ? conflict(error, "Enregistrement des correspondances") : ok({ result: data });
  }
  const rows = Array.isArray(b.rows) ? b.rows : [];
  if (!rows.length || rows.length > 100) return ko("De 1 à 100 relevés par envoi", 400);
  const now = ctx.now(), observedAt = str(b.observedAt) ?? now.toISOString();
  if (!Number.isFinite(Date.parse(observedAt)) || Date.parse(observedAt) > now.getTime() + 60_000) return ko("Date de relevé invalide ou dans le futur", 400);
  const status = ["available", "sold_out", "closed"];
  for (const r of rows) {
    if (!isIsoDate(r?.stayDate) || !str(r.channel) || typeof r.direct !== "boolean" || !status.includes(r.status)) return ko("Relevé incomplet : nuit, canal, type de canal et disponibilité obligatoires", 400);
    if (r.status === "available" && !((num(r.rate) ?? 0) > 0)) return ko("Un canal disponible exige un tarif supérieur à 0", 422);
  }
  const { error } = await ctx.supabase.from("hotel_own_channel_rate_observations").insert(rows.map((r) => ({
    organization_id: ctx.hotel.organization_id, hotel_id: ctx.hotel.id, stay_date: r.stayDate, channel: str(r.channel), is_direct: r.direct, observed_at: new Date(observedAt).toISOString(),
    availability_status: r.status, rate_amount: r.status === "available" ? num(r.rate) : null, currency: ctx.hotel.currency || "EUR", los_nights: num(r.los) ?? 1, guests_count: num(r.guests) ?? 2, conditions: str(r.conditions), created_by: ctx.profile.id,
  })));
  if (error?.code === "23505") return ko("Ce relevé existe déjà pour ce canal et cet instant", 409);
  return error ? conflict(error, "Enregistrement des relevés") : ok({ saved: rows.length }, 201);
}

export const compsetModule: HotelModule = async (ctx) => {
  try {
    if (ctx.method === "POST") return await write(ctx);
    if (ctx.path === "analysis") return await analysis(ctx);
    if (ctx.path === "history") return await history(ctx);
    if (ctx.path === "parity") return await parity(ctx);
    if (ctx.path === "settings") return await settings(ctx);
    return null;
  } catch (e) {
    if (e instanceof Stop) return e.result;
    throw e;
  }
};
