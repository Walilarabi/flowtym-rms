/** Automatisation : modes, garde-fous, simulation, arrêt d'urgence. Routes : docs/api/automation.md. */
import { defaultGuardrails, GUARDRAIL_LIMITS, parseGuardrails, type RateChange } from "../_shared/automationGuardrails.ts";
import { rollbackRun, simulateRun, type ChannelFault, type RunCandidate, type SimulatedChannel } from "../_shared/automationRunner.ts";
import { shiftDate } from "../_shared/demandForecast.ts";
import { loadPricingSettings } from "./lib/alertInputs.ts";
import { loadNightlyPosition } from "./lib/nightly.ts";
import { body, LoadError, loadTeam, nameOf, readRows, rpcError, text, UUID } from "./lib/operations.ts";
import { dbError, hotelToday, isManager, ko, MFA_REQUIRED, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const num = (v: unknown): number | null => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const cell = (r: { room_type_id: string; rate_plan_id: string; stay_date: string }) => `${r.room_type_id}|${r.rate_plan_id}|${r.stay_date}`;
const uncell = (k: string) => { const [room_type_id, rate_plan_id, stay_date] = k.split("|"); return { room_type_id, rate_plan_id, stay_date }; };
const RUN = "id,kind,parent_run_id,mode,status,counts,reconciliation,actor_user_id,created_at";

async function settingsOf(ctx: HotelContext) {
  const { data, error } = await ctx.supabase.from("hotel_automation_settings").select("*").eq("hotel_id", ctx.hotel.id).maybeSingle();
  if (error) return { error, row: null };
  return { error: null, row: data ?? { mode: "observation", guardrails: {}, guardrails_confirmed_at: null, emergency_stop: false, version: 0 } };
}

async function overview(ctx: HotelContext): Promise<ModuleResult> {
  const h = ctx.hotel.id;
  const [s, pre, runs, events, sim, team, pricing] = await Promise.all([settingsOf(ctx), ctx.supabase.rpc("automation_prerequisites", { p_hotel_id: h }),
    ctx.supabase.from("hotel_automation_runs").select(RUN).eq("hotel_id", h).order("sequence", { ascending: false }).limit(20),
    ctx.supabase.from("hotel_automation_events").select("id,action,detail,actor_user_id,created_at").eq("hotel_id", h).order("created_at", { ascending: false }).limit(50),
    ctx.supabase.from("hotel_simulated_channel_rates").select("stay_date", { count: "exact", head: true }).eq("hotel_id", h), loadTeam(ctx), loadPricingSettings(ctx)]);
  const failed = [s, pre, runs, events, sim].find((r) => r.error);
  if (failed) return dbError(failed.error, "Lecture de l'automatisation");
  const r = s.row, saved = r.guardrails_confirmed_at !== null;
  const undone = new Set(runs.data.map((x: { parent_run_id: string | null }) => x.parent_run_id).filter(Boolean));
  return ok({
    mode: r.mode, version: r.version, emergencyStop: r.emergency_stop ? { at: r.emergency_stop_at, reason: r.emergency_stop_reason, by: nameOf(team, r.emergency_stop_by) } : null,
    guardrails: saved ? r.guardrails : defaultGuardrails(pricing.floor, pricing.ceiling), guardrailsSavedAt: r.guardrails_confirmed_at, limits: GUARDRAIL_LIMITS,
    prerequisites: pre.data, autopilotAvailable: pre.data.every((p: { ok: boolean }) => p.ok), confirmationText: `ACTIVER ${ctx.hotel.name}`,
    // deno-lint-ignore no-explicit-any
    runs: runs.data.map((x: any) => ({ ...x, actorName: nameOf(team, x.actor_user_id), rolledBack: undone.has(x.id) })),
    // deno-lint-ignore no-explicit-any
    events: events.data.map((e: any) => ({ ...e, actorName: nameOf(team, e.actor_user_id) })), simulatedRates: sim.count ?? 0, canManage: isManager(ctx.profile), aal: ctx.aal, currency: ctx.hotel.currency.trim(),
  });
}

/** Lit tout ce qu'exigent les garde-fous et lance la simulation. Rien ne sort de la base FLOWTYM. */
async function simulate(ctx: HotelContext, fault: ChannelFault): Promise<ModuleResult> {
  const { supabase, hotel } = ctx, now = ctx.now(), nowIso = now.toISOString(), today = hotelToday(now, hotel.timezone), end = shiftDate(today, 120), dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
  const s = await settingsOf(ctx);
  if (s.error) return dbError(s.error, "Lecture des réglages");
  if (!s.row.guardrails_confirmed_at) return ko("Enregistrez d'abord les garde-fous : la simulation les applique tels quels", 422);
  const parsed = parseGuardrails(s.row.guardrails);
  if (!parsed.ok) return ko("Garde-fous invalides : corrigez-les avant de simuler", 422, parsed.errors);
  const { data: last, error: lastError } = await supabase.from("hotel_automation_runs").select("id").eq("hotel_id", hotel.id).order("sequence", { ascending: false }).limit(1).maybeSingle();
  if (lastError) return dbError(lastError, "Lecture des exécutions");
  const pending = await readRows("Recommandations", () => supabase.from("daily_rate_intelligence").select("id,room_type_id,rate_plan_id,stay_date,currency,current_bar,suggested_bar,confidence_score,data_quality_status,occupancy_pct,updated_at")
    .eq("hotel_id", hotel.id).eq("recommendation_status", "pending").not("room_type_id", "is", null).not("rate_plan_id", "is", null).gte("stay_date", today).lte("stay_date", end).order("stay_date").order("id"));
  // « Maintenir » n'est pas un changement : rien à exécuter.
  const recos = pending.filter((r) => num(r.suggested_bar) !== null && num(r.current_bar) !== num(r.suggested_bar));
  const plans = [...new Set(recos.map((r) => r.rate_plan_id))];
  const [observations, channelRows, rules, recentRuns, planningLogs, position] = await Promise.all([
    plans.length ? readRows("Tarifs en place", () => supabase.from("hotel_rate_plan_observations").select("id,room_type_id,rate_plan_id,stay_date,snapshot_at,rate_amount").eq("hotel_id", hotel.id).in("rate_plan_id", plans)
      .eq("availability_status", "available").in("source_status", ["live", "imported"]).not("rate_amount", "is", null).gte("stay_date", shiftDate(today, -28)).lte("stay_date", shiftDate(end, 28))
      .gte("snapshot_at", new Date(now.getTime() - 8 * 86_400_000).toISOString()).order("snapshot_at", { ascending: false }).order("id"), 100_000) : [],
    readRows("Canal simulé", () => supabase.from("hotel_simulated_channel_rates").select("room_type_id,rate_plan_id,stay_date,rate_amount").eq("hotel_id", hotel.id).order("stay_date").order("room_type_id").order("rate_plan_id")),
    readRows("Règles de plans", () => supabase.from("hotel_rate_plan_rules").select("id,rate_plan_id,floor_amount,ceiling_amount").eq("hotel_id", hotel.id).order("id"), 500),
    readRows("Exécutions récentes", () => supabase.from("hotel_automation_runs").select("id,kind,parent_run_id,status,created_at").eq("hotel_id", hotel.id).gte("created_at", dayAgo).order("created_at").order("id"), 5000),
    readRows("Modifications récentes", () => supabase.from("hotel_planning_audit_logs").select("id,room_type_id,rate_plan_id,stay_date,before_state,after_state,created_at").eq("hotel_id", hotel.id).eq("entity_type", "rate").gte("created_at", dayAgo).order("created_at").order("id")),
    loadNightlyPosition(ctx, today, today, { withLastYear: false }),
  ]);
  if (!position.ok) return position.result;
  const undone = new Set(recentRuns.map((r) => r.parent_run_id).filter(Boolean)), effective = recentRuns.filter((r) => r.kind === "run" && r.status === "completed" && !undone.has(r.id));
  const runItems = effective.length ? await readRows("Changements simulés récents", () => supabase.from("hotel_automation_run_items").select("id,run_id,room_type_id,rate_plan_id,stay_date,previous_rate,proposed_rate").eq("hotel_id", hotel.id)
    .eq("outcome", "would_apply").in("run_id", effective.map((r) => r.id)).order("id")) : [];
  const history = new Map<string, RateChange[]>(), pushHistory = (k: string, h: RateChange) => { const l = history.get(k); if (l) l.push(h); else history.set(k, [h]); };
  const runAt = new Map(effective.map((r) => [r.id, r.created_at]));
  for (const i of runItems) pushHistory(cell(i), { at: runAt.get(i.run_id), from: Number(i.previous_rate), to: Number(i.proposed_rate) });
  // Les changements faits à la main dans FLOWTYM comptent aussi dans le cumul et la fréquence.
  for (const l of planningLogs) { const from = num(l.before_state?.rate_amount), to = num(l.after_state?.rate_amount); if (from && to && from !== to) pushHistory(cell(l), { at: l.created_at, from, to }); }
  const observed = new Map<string, { rate: number; at: string }>();
  for (const o of observations) { const k = cell(o); if (!observed.has(k)) observed.set(k, { rate: Number(o.rate_amount), at: o.snapshot_at }); }
  const channel: SimulatedChannel = new Map([...observed].map(([k, v]) => [k, v.rate]));
  for (const c of channelRows) channel.set(cell(c), Number(c.rate_amount));
  const rule = new Map(rules.map((r) => [r.rate_plan_id, r]));
  const candidates: RunCandidate[] = recos.map((r) => ({ key: cell(r), recommendationId: r.id, change: {
    stayDate: r.stay_date, currency: String(r.currency).trim(), hotelCurrency: hotel.currency.trim(), currentRate: num(r.current_bar), proposedRate: num(r.suggested_bar),
    planFloor: num(rule.get(r.rate_plan_id)?.floor_amount), planCeiling: num(rule.get(r.rate_plan_id)?.ceiling_amount), confidence: num(r.confidence_score), qualityStatus: r.data_quality_status, occupancyPct: num(r.occupancy_pct),
    recommendationAt: r.updated_at, reservationsAt: position.value.sources.reservationsAsOf, rateObservedAt: observed.get(cell(r))?.at ?? null, history: history.get(cell(r)) ?? [],
    neighbourRates: [-28, -21, -14, -7, 7, 14, 21, 28].flatMap((d) => { const v = observed.get(cell({ ...r, stay_date: shiftDate(r.stay_date, d) })); return v ? [v.rate] : []; }),
  } }));
  const run = simulateRun(candidates, parsed.value, { now: nowIso, today, emergencyStop: !!s.row.emergency_stop }, channel, fault);
  const byId = new Map(recos.map((r) => [r.id, r]));
  const { data, error } = await supabase.rpc("record_automation_run", { p_hotel_id: hotel.id, p_expected_last_run: last?.id ?? null,
    p_run: { kind: "run", status: run.status, guardrails: parsed.value, counts: { ...run.counts, pending: pending.length, hold: pending.length - recos.length }, reconciliation: { ...run.reconciliation, fault } },
    p_items: run.items.map((i) => ({ ...uncell(i.key), recommendation_id: i.recommendationId, currency: byId.get(i.recommendationId)!.currency, previous_rate: i.previousRate, proposed_rate: i.proposedRate, outcome: i.outcome, rules: i.rules, channel_rate_after: i.channelRateAfter, reconciliation: i.reconciliation })),
    p_channel: run.status === "completed" ? run.items.filter((i) => i.outcome === "would_apply").map((i) => ({ ...uncell(i.key), rate_amount: i.proposedRate })) : [] });
  return error ? rpcError(error, "Enregistrement de la simulation") : ok({ simulation: true, runId: data, status: run.status, counts: run.counts, reconciliation: run.reconciliation }, 201);
}

async function runDetail(ctx: HotelContext, id: string): Promise<ModuleResult> {
  const [run, items, types, plans, team] = await Promise.all([ctx.supabase.from("hotel_automation_runs").select(RUN + ",guardrails").eq("hotel_id", ctx.hotel.id).eq("id", id).maybeSingle(),
    readRows("Journal de l'exécution", () => ctx.supabase.from("hotel_automation_run_items").select("id,recommendation_id,room_type_id,rate_plan_id,stay_date,currency,previous_rate,proposed_rate,outcome,rules,channel_rate_after,reconciliation,daily_rate_intelligence(recommendation_status)").eq("hotel_id", ctx.hotel.id).eq("run_id", id).order("stay_date").order("id")),
    readRows("Typologies", () => ctx.supabase.from("hotel_room_types").select("id,name").eq("hotel_id", ctx.hotel.id).order("id"), 500), readRows("Plans", () => ctx.supabase.from("hotel_rate_plans").select("id,code").eq("hotel_id", ctx.hotel.id).order("id"), 500), loadTeam(ctx)]);
  if (run.error) return dbError(run.error, "Lecture de l'exécution");
  if (!run.data) return ko("Exécution introuvable pour cet hôtel", 404);
  const t = new Map(types.map((x) => [x.id, x.name])), p = new Map(plans.map((x) => [x.id, x.code]));
  return ok({ run: { ...run.data, actorName: nameOf(team, run.data.actor_user_id) }, items: items.map(({ daily_rate_intelligence: d, ...i }) => ({ ...i, roomType: t.get(i.room_type_id) ?? "", plan: p.get(i.rate_plan_id) ?? "", recommendationStatus: d?.recommendation_status ?? null })) });
}

async function rollback(ctx: HotelContext, id: string): Promise<ModuleResult> {
  const { supabase, hotel } = ctx;
  const { data: run, error } = await supabase.from("hotel_automation_runs").select("id,kind,status,guardrails").eq("hotel_id", hotel.id).eq("id", id).maybeSingle();
  if (error) return dbError(error, "Lecture de l'exécution");
  if (!run) return ko("Exécution introuvable pour cet hôtel", 404);
  if (run.kind !== "run" || run.status !== "completed") return ko("Cette exécution n'a rien à annuler", 422);
  const { data: last } = await supabase.from("hotel_automation_runs").select("id").eq("hotel_id", hotel.id).order("sequence", { ascending: false }).limit(1).maybeSingle();
  const [items, channelRows] = await Promise.all([readRows("Journal de l'exécution", () => supabase.from("hotel_automation_run_items").select("id,recommendation_id,room_type_id,rate_plan_id,stay_date,currency,previous_rate,proposed_rate").eq("hotel_id", hotel.id).eq("run_id", id).eq("outcome", "would_apply").order("id")),
    readRows("Canal simulé", () => supabase.from("hotel_simulated_channel_rates").select("room_type_id,rate_plan_id,stay_date,rate_amount").eq("hotel_id", hotel.id).order("stay_date").order("room_type_id").order("rate_plan_id"))]);
  if (!items.length) return ko("Cette exécution n'a appliqué aucun tarif", 422);
  const res = rollbackRun(items.map((i) => ({ key: cell(i), previousRate: num(i.previous_rate), proposedRate: num(i.proposed_rate) })), new Map(channelRows.map((c) => [cell(c), Number(c.rate_amount)])));
  const source = new Map(items.map((i) => [cell(i), i])), restored = res.items.filter((i) => i.outcome === "restored");
  const saved = await supabase.rpc("record_automation_run", { p_hotel_id: hotel.id, p_expected_last_run: last?.id ?? null,
    p_run: { kind: "rollback", parent_run_id: id, status: res.status, guardrails: run.guardrails, counts: { restored: restored.length, conflicts: res.items.length - restored.length }, reconciliation: {} },
    p_items: res.items.map((i) => ({ ...uncell(i.key), recommendation_id: source.get(i.key)!.recommendation_id, currency: source.get(i.key)!.currency, previous_rate: i.from, proposed_rate: i.to, outcome: i.outcome, rules: [], channel_rate_after: res.channel.get(i.key) ?? null, reconciliation: i.outcome === "restored" ? "matched" : "mismatch" })),
    p_channel: restored.map((i) => ({ ...uncell(i.key), rate_amount: i.to })) });
  if (saved.error?.code === "23505") return ko("Cette exécution a déjà été annulée", 409);
  return saved.error ? rpcError(saved.error, "Retour arrière") : ok({ simulation: true, runId: saved.data, status: res.status, restored: restored.length, conflicts: res.items.length - restored.length }, 201);
}

/** Assistance : enregistre la décision humaine « accepter » pour les propositions retenues par la simulation. */
async function acceptRun(ctx: HotelContext, id: string): Promise<ModuleResult> {
  const { supabase, hotel } = ctx, b = await body(ctx), s = await settingsOf(ctx);
  if (s.error) return dbError(s.error, "Lecture des réglages");
  if (s.row.mode !== "assistance") return ko("La validation groupée n'existe qu'en mode Assistance", 422);
  if (s.row.emergency_stop) return ko("Arrêt d'urgence enclenché : aucune validation groupée", 422);
  if (!Array.isArray(b.itemIds) || !b.itemIds.length || b.itemIds.length > 200 || b.itemIds.some((x: unknown) => !UUID.test(String(x)))) return ko("Sélectionnez entre 1 et 200 propositions");
  const parsed = parseGuardrails(s.row.guardrails);
  if (!parsed.ok) return ko("Garde-fous invalides", 422);
  const { data: run, error } = await supabase.from("hotel_automation_runs").select("id,kind,status,created_at,guardrails").eq("hotel_id", hotel.id).eq("id", id).maybeSingle();
  if (error) return dbError(error, "Lecture de l'exécution");
  if (!run || run.kind !== "run") return ko("Simulation introuvable pour cet hôtel", 404);
  if (run.status !== "completed" || ctx.now().getTime() - Date.parse(run.created_at) > 4 * 3_600_000) return ko("Simulation annulée ou de plus de 4 heures : relancez-la avant de valider", 422);
  // Relus par le même analyseur : jsonb ne conserve pas l'ordre des clés.
  const used = parseGuardrails(run.guardrails);
  if (!used.ok || JSON.stringify(used.value) !== JSON.stringify(parsed.value)) return ko("Les garde-fous ont changé depuis cette simulation : relancez-la", 422);
  const items = (await readRows("Journal", () => supabase.from("hotel_automation_run_items").select("id,recommendation_id,proposed_rate,previous_rate,outcome").eq("hotel_id", hotel.id).eq("run_id", id).order("id"))).filter((i) => b.itemIds.includes(i.id));
  const ids = items.filter((i) => i.outcome === "would_apply" && i.recommendation_id).map((i) => i.recommendation_id);
  const current = new Map((ids.length ? await readRows("Recommandations", () => supabase.from("daily_rate_intelligence").select("id,suggested_bar,current_bar,recommendation_status").eq("hotel_id", hotel.id).in("id", ids).order("id")) : []).map((r) => [r.id, r]));
  const accepted: string[] = [], refused: Array<{ itemId: string; reason: string }> = [];
  for (const itemId of b.itemIds as string[]) {
    const i = items.find((x) => x.id === itemId), r = i && current.get(i.recommendation_id);
    if (!i || i.outcome !== "would_apply" || !r) { refused.push({ itemId, reason: "Proposition non retenue par la simulation" }); continue; }
    if (r.recommendation_status !== "pending") { refused.push({ itemId, reason: "Déjà décidée" }); continue; }
    if (num(r.suggested_bar) !== num(i.proposed_rate) || num(r.current_bar) !== num(i.previous_rate)) { refused.push({ itemId, reason: "La recommandation a changé depuis la simulation" }); continue; }
    const d = await supabase.rpc("record_rm_decision", { p_hotel_id: hotel.id, p_rate_intelligence_id: r.id, p_action: "accept", p_applied_rate: null, p_applied_min_stay: null, p_reason_code: "automation_assistance", p_reason_text: `Validation groupée, simulation ${id}` });
    if (d.error) refused.push({ itemId, reason: "Décision refusée par la base" }); else accepted.push(r.id);
  }
  if (accepted.length) await supabase.rpc("log_automation_acceptance", { p_hotel_id: hotel.id, p_detail: { run_id: id, accepted: accepted.length, refused: refused.length, recommendation_ids: accepted } });
  return ok({ accepted: accepted.length, refused, published: false });
}

export const automationModule: HotelModule = async (ctx) => {
  const { supabase, hotel, path } = ctx;
  try {
    if (ctx.method === "GET") {
      if (path === "") return await overview(ctx);
      return path.startsWith("runs/") && UUID.test(path.slice(5)) ? await runDetail(ctx, path.slice(5)) : null;
    }
    if (!isManager(ctx.profile)) return ko("Droits revenue manager ou administrateur requis", 403);
    const [head, id, action] = path.split("/");
    if (head === "runs" && UUID.test(id ?? "")) return action === "rollback" ? await rollback(ctx, id) : action === "accept" ? await acceptRun(ctx, id) : null;
    const b = await body(ctx);
    if (path === "emergency-stop") {
      const { error } = await supabase.rpc("automation_emergency_stop", { p_hotel_id: hotel.id, p_reason: text(b.reason, 500) });
      return error ? rpcError(error, "Arrêt d'urgence") : ok({ stopped: true });
    }
    if (path === "restart") {
      if (ctx.aal !== "aal2") return MFA_REQUIRED;
      const { error } = await supabase.rpc("automation_restart", { p_hotel_id: hotel.id, p_note: text(b.note, 500) });
      return error ? rpcError(error, "Reprise") : ok({ stopped: false });
    }
    if (path === "guardrails") {
      const parsed = parseGuardrails(b.guardrails);
      if (!parsed.ok) return ko(parsed.errors[0], 400, parsed.errors);
      const { data, error } = await supabase.rpc("save_automation_guardrails", { p_hotel_id: hotel.id, p_guardrails: parsed.value, p_version: Number(b.version ?? 0) });
      return error ? rpcError(error, "Enregistrement des garde-fous") : ok({ version: data.version });
    }
    if (path === "mode") {
      if (!["observation", "assistance", "autopilot"].includes(b.mode)) return ko("Mode inconnu");
      if (b.mode === "autopilot" && ctx.aal !== "aal2") return MFA_REQUIRED;
      const { data, error } = await supabase.rpc("set_automation_mode", { p_hotel_id: hotel.id, p_mode: b.mode, p_version: Number(b.version ?? 0), p_confirmation: typeof b.confirmation === "string" ? b.confirmation : null });
      if (error) return rpcError(error, "Changement de mode");
      return data.changed ? ok({ mode: data.mode }) : ko(`Activation refusée. Il manque : ${data.missing.map((m: { label: string }) => m.label).join(" ; ")}`, 422, { code: "AUTOPILOT_PREREQUISITES_MISSING", missing: data.missing });
    }
    if (path === "simulate") return ["none", "rejected", "wrong_value"].includes(b.fault ?? "none") ? await simulate(ctx, b.fault ?? "none") : ko("Incident simulé inconnu");
    if (path === "simulated-channel/reset") {
      const { error } = await supabase.rpc("reset_simulated_channel", { p_hotel_id: hotel.id });
      return error ? rpcError(error, "Remise à zéro du canal simulé") : ok({ reset: true });
    }
    return null;
  } catch (e) {
    if (e instanceof LoadError) return ko(e.message, e.status);
    throw e;
  }
};
