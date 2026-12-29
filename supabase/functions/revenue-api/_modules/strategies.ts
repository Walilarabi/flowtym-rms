/** Stratégies tarifaires : catalogue, affectations, aperçu, simulation et essai manuel. Contrat : docs/api/strategies.md. */
// deno-lint-ignore-file no-explicit-any
import type { CellRecommendation, CellResult } from "../_shared/pricingEngine.ts";
import { ENGINE_VERSION, impactContextFor, STRATEGY_ENGINE_VERSION } from "../_shared/pricingEngine.ts";
import { DEFAULT_ELASTICITY, estimateImpact, type ImpactEstimate } from "../_shared/priceImpact.ts";
import {
  ambiguousOverlaps, parseStrategyParams, resolveStrategy, STRATEGY_CATALOG, STRATEGY_KINDS, type EffectiveStrategy, type StrategyKind,
} from "../_shared/pricingStrategy.ts";
import { daysBetween, shiftDate } from "../_shared/demandForecast.ts";
import { dbError, hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";
import { runPricingEngine, type EngineRun } from "./lib/engineRun.ts";
import { loadPricingContext, loadStrategies, loadYieldContext } from "./lib/yieldContext.ts";

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const FORBIDDEN = ko("Modification réservée au revenue manager ou à l'administrateur", 403);
export const CONFLICT = ko("Modifié entre-temps par un autre utilisateur. Rechargez puis recommencez.", 409, { code: "VERSION_CONFLICT" });
export const reasonOf = (b: any) => typeof b?.reason === "string" && b.reason.trim() ? b.reason.trim().slice(0, 500) : null;
export async function bodyOf(ctx: HotelContext): Promise<any | null> {
  try { const b = await ctx.readJson(); return b && typeof b === "object" && !Array.isArray(b) ? b : null; } catch { return null; }
}
/** Insertion ou mise à jour sous verrou optimiste ; version et journal sont tenus par la base. */
export async function saveVersioned(ctx: HotelContext, table: string, id: string | null, expectedVersion: unknown, row: Record<string, unknown>, label: string): Promise<ModuleResult> {
  if (id === null) {
    const { data, error } = await ctx.supabase.from(table).insert({ ...row, organization_id: ctx.hotel.organization_id, hotel_id: ctx.hotel.id }).select("*").single();
    return error ? dbError(error, label) : ok({ data }, 201);
  }
  if (!Number.isInteger(expectedVersion)) return ko("Version attendue obligatoire pour une modification", 400);
  const { data, error } = await ctx.supabase.from(table).update(row).eq("id", id).eq("hotel_id", ctx.hotel.id).eq("version", expectedVersion).select("*");
  if (error) return dbError(error, label);
  return data?.length ? ok({ data: data[0] }) : CONFLICT;
}
export function periodOf(ctx: HotelContext, maxDays: number): { from: string; to: string } | ModuleResult {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const from = ctx.searchParams.get("from") ?? today, to = ctx.searchParams.get("to") ?? shiftDate(today, 13);
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) return ko("Période invalide : from et to au format AAAA-MM-JJ", 400);
  if (from < today) return ko("La période commence au plus tôt aujourd'hui", 400);
  if (daysBetween(from, to) >= maxDays) return ko(`Période limitée à ${maxDays} nuits`, 413);
  return { from, to };
}

async function overview(ctx: HotelContext): Promise<ModuleResult> {
  const [y, s, rooms] = await Promise.all([
    loadYieldContext(ctx), loadStrategies(ctx),
    ctx.supabase.from("hotel_room_types").select("id,code,name,rooms_count").eq("hotel_id", ctx.hotel.id).eq("is_active", true).order("name"),
  ]);
  if (!y.ok) return y.result;
  if (!s.ok) return s.result;
  if (rooms.error) return dbError(rooms.error, "Lecture des typologies");
  const valid = new Set(s.strategies.map((x) => x.id)), { economics, settings, elasticity, sources, adr } = y.value;
  return ok({
    engineVersion: ENGINE_VERSION, strategyEngineVersion: STRATEGY_ENGINE_VERSION, canEdit: isManager(ctx.profile), asOf: ctx.now().toISOString(), today: hotelToday(ctx.now(), ctx.hotel.timezone), currency: ctx.hotel.currency,
    catalog: STRATEGY_KINDS.map((kind) => {
      const needsCost = kind === "profit" && economics.variableCostPerRoom === null, needsCommission = ["net_revenue", "profit"].includes(kind) && economics.commissionPct === null;
      return { kind, ...STRATEGY_CATALOG[kind], unavailableReason: needsCost ? "Saisissez d'abord le coût variable par chambre occupée." : needsCommission ? "Commission inconnue : saisissez-la ou importez le coût de distribution." : null };
    }),
    strategies: s.strategyRows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, params: s.strategies.find((x) => x.id === r.id)?.params ?? null, invalid: !valid.has(r.id), version: r.version, updatedAt: r.updated_at })),
    assignments: s.assignmentRows.map((r) => ({
      id: r.id, strategyId: r.strategy_id, roomTypeId: r.room_type_id, dateFrom: r.date_from, dateTo: r.date_to, weekdays: r.weekdays, priority: r.priority, version: r.version, createdAt: r.created_at,
    })),
    ambiguousOverlaps: ambiguousOverlaps(s.assignments),
    roomTypes: rooms.data, settings, economics: { ...economics, adr, sources }, elasticity, defaultElasticity: DEFAULT_ELASTICITY,
  });
}

async function saveStrategy(ctx: HotelContext): Promise<ModuleResult> {
  if (!isManager(ctx.profile)) return FORBIDDEN;
  const b = await bodyOf(ctx);
  if (!b) return ko("Corps JSON invalide", 400);
  const id = b.id ?? null;
  if (id !== null && !isId(id)) return ko("Identifiant invalide", 400);
  if (b.archived === true && id) return await saveVersioned(ctx, "hotel_pricing_strategies", id, b.expectedVersion, { is_archived: true, change_reason: reasonOf(b) }, "Archivage de la stratégie");
  if (typeof b.name !== "string" || !b.name.trim() || b.name.trim().length > 80) return ko("Nom de 1 à 80 caractères obligatoire", 400);
  const parsed = parseStrategyParams(b.kind, b.params);
  if (!parsed.ok) return ko(parsed.error, 422);
  // On n'enregistre que l'écart au modèle : une évolution du modèle garde les choix de l'hôtel.
  const base = STRATEGY_CATALOG[b.kind as StrategyKind].params as Record<string, unknown>;
  const params = Object.fromEntries(Object.entries(parsed.params).filter(([k, v]) => v !== base[k]));
  return await saveVersioned(ctx, "hotel_pricing_strategies", id, b.expectedVersion, { name: b.name.trim(), kind: b.kind, params, change_reason: reasonOf(b) }, "Enregistrement de la stratégie");
}

async function saveAssignment(ctx: HotelContext): Promise<ModuleResult> {
  if (!isManager(ctx.profile)) return FORBIDDEN;
  const b = await bodyOf(ctx);
  if (!b) return ko("Corps JSON invalide", 400);
  const id = b.id ?? null;
  if (id !== null && !isId(id)) return ko("Identifiant invalide", 400);
  if (b.isActive === false && id) return await saveVersioned(ctx, "hotel_pricing_strategy_assignments", id, b.expectedVersion, { is_active: false, change_reason: reasonOf(b) }, "Retrait de l'affectation");
  const dateFrom = b.dateFrom || null, dateTo = b.dateTo || null, roomTypeId = b.roomTypeId || null, priority = b.priority ?? 0;
  const weekdays = Array.isArray(b.weekdays) && b.weekdays.length && b.weekdays.length < 7 ? [...new Set(b.weekdays)].sort() : null;
  if (!isId(b.strategyId)) return ko("Stratégie obligatoire", 400);
  if (roomTypeId !== null && !isId(roomTypeId)) return ko("Typologie invalide", 400);
  if ((dateFrom === null) !== (dateTo === null) || (dateFrom !== null && (!isIsoDate(dateFrom) || !isIsoDate(dateTo) || dateFrom > dateTo))) return ko("Indiquez une date de début et une date de fin valides, ou aucune des deux", 400);
  if (weekdays && weekdays.some((d) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6)) return ko("Jours de semaine invalides", 400);
  if (!Number.isInteger(priority) || priority < 0 || priority > 100) return ko("Priorité entière de 0 à 100", 400);
  return await saveVersioned(ctx, "hotel_pricing_strategy_assignments", id, b.expectedVersion,
    { strategy_id: b.strategyId, room_type_id: roomTypeId, date_from: dateFrom, date_to: dateTo, weekdays, priority, change_reason: reasonOf(b) }, "Enregistrement de l'affectation");
}

async function saveSettings(ctx: HotelContext): Promise<ModuleResult> {
  if (!isManager(ctx.profile)) return FORBIDDEN;
  const b = await bodyOf(ctx);
  if (!b) return ko("Corps JSON invalide", 400);
  const row: Record<string, unknown> = { change_reason: reasonOf(b) };
  const fields: Array<[string, string, string, number, number]> = [
    ["variableCostPerRoom", "variable_cost_per_room", "Coût variable", 0, 10000], ["commissionPct", "commission_pct", "Commission", 0, 99.99], ["walkCost", "walk_cost", "Coût de délogement", 1, 100000],
    ["elasticityLow", "elasticity_low", "Élasticité (peu sensible)", -5, 0], ["elasticityCentral", "elasticity_central", "Élasticité centrale", -5, 0], ["elasticityHigh", "elasticity_high", "Élasticité (très sensible)", -5, 0],
  ];
  for (const [key, column, label, min, max] of fields) {
    const v = b[key] ?? null;
    if (v !== null && (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)) return ko(`${label} : nombre entre ${min} et ${max}, ou vide`, 400);
    row[column] = v;
  }
  const e = [row.elasticity_low, row.elasticity_central, row.elasticity_high] as Array<number | null>;
  if (e.some((v) => v === null) && e.some((v) => v !== null)) return ko("Renseignez les trois élasticités, ou aucune", 422);
  if (e[0] !== null && !((e[0] as number) >= (e[1] as number) && (e[1] as number) >= (e[2] as number))) return ko("Élasticités attendues de la moins sensible à la plus sensible, par exemple −0,6 / −1,2 / −2", 422);
  for (const [key, column, label, min, max, int] of [["overbookingMaxPct", "overbooking_max_pct", "Plafond de surréservation", 0, 20, false], ["overbookingMinSample", "overbooking_min_sample", "Effectif minimal", 50, 10000, true]] as const) {
    const v = b[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) return ko(`${label} : nombre ${int ? "entier " : ""}entre ${min} et ${max}`, 400);
    row[column] = v;
  }
  const { data, error } = await ctx.supabase.from("hotel_yield_settings").select("id").eq("hotel_id", ctx.hotel.id).maybeSingle();
  if (error) return dbError(error, "Lecture des paramètres");
  const saved = await saveVersioned(ctx, "hotel_yield_settings", data?.id ?? null, b.expectedVersion, row, "Enregistrement des paramètres");
  // Deux créations simultanées : la seconde est un conflit, pas un doublon à résoudre par l'utilisateur.
  return !data && saved.status === 409 ? CONFLICT : saved;
}

async function preview(ctx: HotelContext): Promise<ModuleResult> {
  const p = periodOf(ctx, 366);
  if ("status" in p) return p;
  const [s, rooms] = await Promise.all([loadStrategies(ctx), ctx.supabase.from("hotel_room_types").select("id,code,name").eq("hotel_id", ctx.hotel.id).eq("is_active", true).order("name")]);
  if (!s.ok) return s.result;
  if (rooms.error) return dbError(rooms.error, "Lecture des typologies");
  const nights = Array.from({ length: daysBetween(p.from, p.to) + 1 }, (_, i) => shiftDate(p.from, i)).map((date) => ({
    date, cells: (rooms.data as any[]).map((rt) => {
      const e = resolveStrategy(s.assignments, s.strategies, date, rt.id);
      return { roomTypeId: rt.id, strategy: e && { id: e.id, name: e.name, kind: e.kind, version: e.version, assignmentId: e.assignmentId, reason: e.reason, overridden: e.overridden.length } };
    }),
  }));
  return ok({ ...p, roomTypes: rooms.data, nights, nature: "computed" });
}

const iso = (v: unknown) => typeof v === "string" ? v : null;
function constraintsOf(c: CellRecommendation): string[] {
  const g = c.evidence.guardrails as any, choice = (c.evidence.strategy as any)?.choice, out = [`Plancher ${g.floor}, plafond ${g.ceiling}, variation maximale ${g.maxChangePct} % par calcul et sur 24 h`];
  if (g.dailyCapApplied) out.push("Variation limitée par le tarif observé il y a 24 h");
  if (c.evidence.cutHeldBelowMarket) out.push("Baisse retenue : tarif déjà sous la médiane concurrente");
  if (c.evidence.phantomHeld) out.push("Mouvement retenu : carnet susceptible d'annulations");
  if (c.evidence.roomTypeOrder) out.push("Mouvement retenu : la hiérarchie des typologies serait inversée");
  return [...out, ...(choice?.constraints ?? [])];
}
type Pricing = { demandByDate: any; elasticity: any; economics: any };
function present(run: EngineRun, pricing: Pricing) {
  const bases = new Map(run.baseCells.map((c) => [`${c.stayDate}|${c.roomType.id}`, c]));
  return run.cells.map((c: CellResult) => {
    const base = bases.get(`${c.stayDate}|${c.roomType.id}`);
    const head = { stayDate: c.stayDate, roomType: { id: c.roomType.id, code: c.roomType.code, name: c.roomType.name } };
    if (c.status === "skipped") return { ...head, status: "skipped" as const, reason: c.reason };
    const d = c.decision, e = c.evidence as any;
    const i = impactContextFor(pricing, c.stayDate, { currentRate: c.currentBar, roomTypeRooms: c.roomType.rooms_count, roomTypeLeft: c.roomsRemaining });
    return {
      ...head, status: d.deltaAmount === 0 ? "hold" as const : "recommendation" as const, strategyCode: d.strategyCode, sufficient: d.sufficient,
      leadDays: c.leadDays, current: c.currentBar, proposed: d.suggestedBar, deltaAmount: d.deltaAmount, deltaPct: d.deltaPct,
      withoutStrategy: base?.status === "recommendation" ? base.decision.suggestedBar : null,
      score: d.score, demandLevel: d.demandLevel, confidence: d.confidenceScore, quality: d.dataQualityStatus, occupancyPct: c.occupancyPct, roomsRemaining: c.roomsRemaining,
      factors: Object.entries(c.signals).filter(([, s]) => s.weight > 0).map(([key, s]) => ({ key, value: s.value === null ? null : Math.round(s.value), weight: s.weight, contribution: s.contributionPoints, missingReason: s.missingReason })),
      reasons: c.reasons, explanation: c.explanation, constraints: constraintsOf(c),
      data: { rateAt: iso(e.currentRateObservationAt), bookingsAt: iso(e.reservationSnapshotAt), inventoryAt: iso(e.inventorySnapshotAt) },
      impact: i ? estimateImpact(i, d.suggestedBar) : null,
      strategy: e.strategy ? { id: e.strategy.id, name: e.strategy.name, version: e.strategy.version, selectedBecause: e.strategy.selectedBecause, engineBar: e.strategy.engineBar, candidates: e.strategy.choice?.candidates ?? [] } : null,
      engineVersion: e.engineVersion,
    };
  }).sort((a, b) => a.stayDate.localeCompare(b.stayDate) || a.roomType.name.localeCompare(b.roomType.name, "fr"));
}
const sum = (list: Array<ImpactEstimate | null>, key: "revenue" | "rooms" | "netRevenue" | "contribution") => {
  const known = list.filter((x): x is ImpactEstimate => !!x && x.delta[key] !== null);
  if (!known.length) return null;
  const add = (f: "low" | "central" | "high") => Math.round(known.reduce((s, x) => s + (x.delta[key] as any)[f], 0) * 100) / 100;
  return { low: add("low"), central: add("central"), high: add("high") };
};

/** Stratégie imposée à toute la période : enregistrée (strategyId) ou modèle non enregistré (kind). */
async function forcedStrategy(ctx: HotelContext): Promise<{ ok: true; strategy: "active" | "none" | EffectiveStrategy } | { ok: false; result: ModuleResult }> {
  const q = ctx.searchParams.get("strategy") ?? "active";
  if (q === "active" || q === "none") return { ok: true, strategy: q };
  const s = await loadStrategies(ctx);
  if (!s.ok) return s;
  const found = s.strategies.find((x) => x.id === q);
  return found ? { ok: true, strategy: { ...found, assignmentId: null, reason: "imposée pour la simulation", overridden: [] } } : { ok: false, result: ko("Stratégie introuvable", 404) };
}

async function simulate(ctx: HotelContext): Promise<ModuleResult> {
  const p = periodOf(ctx, 90);
  if ("status" in p) return p;
  const f = await forcedStrategy(ctx);
  if (!f.ok) return f.result;
  const run = await runPricingEngine(ctx, p.from, p.to, { strategy: f.strategy });
  if (!run.ok) return run.result;
  const pricing = run.plan ? { ok: true as const, value: run.plan } : await loadPricingContext(ctx, p.from, p.to);
  if (!pricing.ok) return pricing.result;
  const room = ctx.searchParams.get("roomTypeId");
  const cells = present(run, pricing.value).filter((c) => !room || c.roomType.id === room);
  const recos = cells.flatMap((c) => c.status === "skipped" ? [] : [c]), impacts = recos.map((c) => c.impact);
  return ok({
    ...p, asOf: run.asOf, nature: "recommendation", persisted: false, ratePlan: { code: run.ratePlan.code, name: run.ratePlan.name }, currency: ctx.hotel.currency,
    elasticity: pricing.value.elasticity, economics: pricing.value.economics,
    summary: {
      cells: cells.length, up: recos.filter((c) => c.deltaAmount > 0).length, down: recos.filter((c) => c.deltaAmount < 0).length, hold: recos.filter((c) => c.status === "hold").length,
      skipped: cells.length - recos.length, impactKnown: impacts.filter(Boolean).length, revenue: sum(impacts, "revenue"), rooms: sum(impacts, "rooms"), netRevenue: sum(impacts, "netRevenue"), contribution: sum(impacts, "contribution"),
    },
    cells,
  });
}

/** L'utilisateur essaie un tarif : même impact, mêmes garde-fous, rien d'enregistré. */
async function whatIf(ctx: HotelContext): Promise<ModuleResult> {
  const b = await bodyOf(ctx), today = hotelToday(ctx.now(), ctx.hotel.timezone);
  if (!b || !isIsoDate(b.stayDate) || !isId(b.roomTypeId) || typeof b.rate !== "number" || !(b.rate > 0) || b.rate >= 100000) return ko("stayDate, roomTypeId et rate (positif) obligatoires", 400);
  if (b.stayDate < today) return ko("Nuit déjà passée", 422);
  const run = await runPricingEngine(ctx, b.stayDate, b.stayDate, { strategy: "active" });
  if (!run.ok) return run.result;
  const cell = run.cells.find((c) => c.roomType.id === b.roomTypeId);
  if (!cell) return ko("Typologie introuvable ou inactive", 404);
  if (cell.status === "skipped") return ko("Aucun tarif actuel exploitable pour cette nuit : l'impact ne peut pas être calculé", 422, { code: cell.reason });
  const pricing = run.plan ? { ok: true as const, value: run.plan } : await loadPricingContext(ctx, b.stayDate, b.stayDate);
  if (!pricing.ok) return pricing.result;
  const rate = Math.round(b.rate * 100) / 100, g = cell.evidence.guardrails as any, current = cell.currentBar, warnings: string[] = [];
  if (rate < g.floor) warnings.push(`Sous le plancher de ${g.floor} ${ctx.hotel.currency}.`);
  if (rate > g.ceiling) warnings.push(`Au-dessus du plafond de ${g.ceiling} ${ctx.hotel.currency}.`);
  if (Math.abs(rate - current) > current * g.maxChangePct / 100 + 0.005) warnings.push(`Variation supérieure à ${g.maxChangePct} % par rapport au tarif actuel.`);
  for (const o of run.cells) {
    if (o.status === "skipped" || o.roomType.id === cell.roomType.id) continue;
    if ((o.currentBar > current && rate >= o.currentBar) || (o.currentBar < current && rate <= o.currentBar)) warnings.push(`Inverse la hiérarchie avec ${o.roomType.name} (${o.currentBar} ${ctx.hotel.currency}).`);
  }
  const i = impactContextFor(pricing.value, b.stayDate, { currentRate: current, roomTypeRooms: cell.roomType.rooms_count, roomTypeLeft: cell.roomsRemaining });
  return ok({
    nature: "hypothesis", persisted: false, stayDate: b.stayDate, roomTypeId: b.roomTypeId, asOf: run.asOf, current, rate, engineProposal: cell.decision.suggestedBar, warnings,
    impact: i ? estimateImpact(i, rate) : null, engineImpact: i ? estimateImpact(i, cell.decision.suggestedBar) : null,
    unavailable: i ? [] : [{ field: "impact", reason: "Prévision de demande ou carnet indisponible pour cette nuit." }],
  });
}

export async function history(ctx: HotelContext, types: string[]): Promise<ModuleResult> {
  const { data, error } = await ctx.supabase.from("hotel_yield_journal").select("id,entity_type,entity_id,entity_version,before_state,after_state,reason_text,created_at,users(full_name)")
    .eq("hotel_id", ctx.hotel.id).in("entity_type", types).order("created_at", { ascending: false }).order("id").limit(100);
  if (error) return dbError(error, "Lecture du journal");
  return ok({ data: (data as any[]).map((r) => ({
    id: r.id, type: r.entity_type, entityId: r.entity_id, version: r.entity_version, before: r.before_state, after: r.after_state, reason: r.reason_text, at: r.created_at, author: r.users?.full_name ?? null,
  })) });
}

export const strategiesModule: HotelModule = async (ctx) => {
  const route = `${ctx.method} ${ctx.path}`;
  switch (route) {
    case "GET ": return await overview(ctx);
    case "GET preview": return await preview(ctx);
    case "GET simulate": return await simulate(ctx);
    case "GET history": return await history(ctx, ["strategy", "assignment", "settings"]);
    case "POST save": return await saveStrategy(ctx);
    case "POST assignments/save": return await saveAssignment(ctx);
    case "POST settings": return await saveSettings(ctx);
    case "POST what-if": return await whatIf(ctx);
    default: return null;
  }
};
