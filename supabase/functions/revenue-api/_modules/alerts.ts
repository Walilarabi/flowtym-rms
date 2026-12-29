/** Alertes : évaluation, liste, cycle de vie, seuils. Routes : docs/api/alerts.md. */
import { ALERT_RULE_CODES, ALERT_RULES, detectAlerts, parseThresholds, THRESHOLDS } from "../_shared/alertDetectors.ts";
import { loadAlertInput } from "./lib/alertInputs.ts";
import { body, LoadError, loadTeam, nameOf, readRows, rpcError, text, UUID } from "./lib/operations.ts";
import { dbError, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const COLUMNS = "id,rule_code,priority,score,score_parts,title,summary,stay_from,stay_to,facts,suggested_action,target_tab,nature,source,data_as_of,status,assigned_to,snoozed_until,resolved_at,resolved_by,resolution_kind,resolution_note,first_detected_at,last_detected_at,occurrences,version";
/** Aucun envoi externe n'existe : l'interface l'affiche tel quel. */
const NOTIFICATIONS = [{ channel: "email", label: "E-mail", connected: false }, { channel: "slack", label: "Slack", connected: false }];

async function loadSettings(ctx: HotelContext) {
  const { data, error } = await ctx.supabase.from("hotel_alert_settings").select("thresholds,disabled_rules,version,updated_at").eq("hotel_id", ctx.hotel.id).maybeSingle();
  if (error) return { error, value: null };
  const parsed = parseThresholds(data?.thresholds ?? {});
  // Un réglage devenu invalide (borne modifiée) retombe sur les valeurs par défaut, et on le dit.
  const p = parsed.ok ? parsed : parseThresholds({}) as Extract<ReturnType<typeof parseThresholds>, { ok: true }>;
  return { error: null, value: { thresholds: p.value, overrides: p.overrides, disabledRules: (data?.disabled_rules ?? []) as string[], version: Number(data?.version ?? 0), updatedAt: data?.updated_at ?? null, invalid: parsed.ok ? null : parsed.errors } };
}
async function lastRun(ctx: HotelContext) {
  const { data, error } = await ctx.supabase.from("hotel_alert_runs").select("evaluated_at,evaluated_rules,unavailable,counts").eq("hotel_id", ctx.hotel.id).order("evaluated_at", { ascending: false }).limit(1).maybeSingle();
  return { data, error };
}

async function list(ctx: HotelContext): Promise<ModuleResult> {
  const view = ctx.searchParams.get("view") ?? "active";
  if (!["active", "resolved"].includes(view)) return ko("view : active ou resolved");
  const [settings, run, team] = await Promise.all([loadSettings(ctx), lastRun(ctx), loadTeam(ctx)]);
  if (settings.error) return dbError(settings.error, "Lecture des réglages d'alerte");
  if (run.error) return dbError(run.error, "Lecture des évaluations");
  // deno-lint-ignore no-explicit-any
  let rows: any[];
  if (view === "active") rows = await readRows("Alertes", () => ctx.supabase.from("hotel_alerts").select(COLUMNS).eq("hotel_id", ctx.hotel.id).neq("status", "resolved").order("score", { ascending: false }).order("id"), 5000);
  else {
    const { data, error } = await ctx.supabase.from("hotel_alerts").select(COLUMNS).eq("hotel_id", ctx.hotel.id).eq("status", "resolved").order("resolved_at", { ascending: false }).limit(200);
    if (error) return dbError(error, "Lecture des alertes");
    rows = data;
  }
  const s = settings.value!;
  return ok({
    alerts: rows.map((r) => ({ ...r, ruleLabel: ALERT_RULES[r.rule_code as keyof typeof ALERT_RULES] ?? r.rule_code, assigneeName: nameOf(team, r.assigned_to), resolvedByName: nameOf(team, r.resolved_by) })),
    team, canManage: isManager(ctx.profile), notifications: NOTIFICATIONS,
    lastEvaluation: run.data ? { at: run.data.evaluated_at, counts: run.data.counts, evaluated: run.data.evaluated_rules, unavailable: run.data.unavailable } : null,
    settings: { version: s.version, updatedAt: s.updatedAt, overrides: s.overrides, disabledRules: s.disabledRules, invalid: s.invalid, specs: THRESHOLDS, rules: ALERT_RULES },
  });
}

/** Idempotent : deux évaluations de suite mettent à jour les mêmes alertes. */
export async function evaluateAlerts(ctx: HotelContext, ifOlderThanMinutes: number | null): Promise<ModuleResult> {
  if (!isManager(ctx.profile)) return ko("Droits revenue manager ou administrateur requis", 403);
  const [settings, run] = await Promise.all([loadSettings(ctx), lastRun(ctx)]);
  if (settings.error) return dbError(settings.error, "Lecture des réglages d'alerte");
  if (run.error) return dbError(run.error, "Lecture des évaluations");
  if (ifOlderThanMinutes !== null && run.data && ctx.now().getTime() - Date.parse(run.data.evaluated_at) < ifOlderThanMinutes * 60_000) return ok({ evaluated: false, lastEvaluatedAt: run.data.evaluated_at });
  const s = settings.value!;
  const result = detectAlerts(await loadAlertInput(ctx, s.thresholds, s.disabledRules));
  // Une règle désactivée referme ses alertes ; une règle sans données ne referme rien.
  const covered = [...result.evaluated, ...ALERT_RULE_CODES.filter((r) => s.disabledRules.includes(r))];
  const { data, error } = await ctx.supabase.rpc("sync_hotel_alerts", { p_hotel_id: ctx.hotel.id, p_evaluated_rules: covered, p_alerts: result.alerts, p_unavailable: result.skipped });
  if (error) return rpcError(error, "Enregistrement des alertes");
  return ok({ evaluated: true, counts: data, detected: result.alerts.length, skipped: result.skipped });
}

async function saveSettings(ctx: HotelContext): Promise<ModuleResult> {
  if (!isManager(ctx.profile)) return ko("Droits revenue manager ou administrateur requis", 403);
  const b = await body(ctx), parsed = parseThresholds(b.thresholds);
  if (!parsed.ok) return ko(parsed.errors[0], 400, parsed.errors);
  const disabled = Array.isArray(b.disabledRules) ? [...new Set(b.disabledRules)] : [];
  if (disabled.some((r) => !ALERT_RULE_CODES.includes(r))) return ko("Règle inconnue");
  const { error } = await ctx.supabase.rpc("save_hotel_alert_settings", { p_hotel_id: ctx.hotel.id, p_thresholds: parsed.overrides, p_disabled_rules: disabled, p_version: Number(b.version ?? 0) });
  return error ? rpcError(error, "Enregistrement des seuils") : ok({ saved: true });
}

const ACTIONS = ["acknowledge", "assign", "snooze", "reopen", "resolve", "note"];
export const alertsModule: HotelModule = async (ctx) => {
  try {
    if (ctx.method === "GET" && ctx.path === "") return await list(ctx);
    if (ctx.method === "POST" && ctx.path === "evaluate") {
      const b = await body(ctx), m = b.ifOlderThanMinutes;
      if (m !== undefined && !(typeof m === "number" && m >= 0 && m <= 1440)) return ko("ifOlderThanMinutes : entre 0 et 1440");
      return await evaluateAlerts(ctx, m ?? null);
    }
    if (ctx.method === "POST" && ctx.path === "settings") return await saveSettings(ctx);
    const [id, action, extra] = ctx.path.split("/");
    if (!UUID.test(id ?? "") || !action || extra) return null;
    if (ctx.method === "GET" && action === "history") {
      const [{ data, error }, team] = await Promise.all([ctx.supabase.from("hotel_alert_events").select("id,action,origin,actor_user_id,detail,note,created_at")
        .eq("hotel_id", ctx.hotel.id).eq("alert_id", id).order("created_at", { ascending: false }).limit(200), loadTeam(ctx)]);
      if (error) return dbError(error, "Lecture de l'historique");
      // deno-lint-ignore no-explicit-any
      return ok({ events: data.map((e: any) => ({ id: e.id, action: e.action, origin: e.origin, at: e.created_at, note: e.note, detail: e.detail, actor: nameOf(team, e.actor_user_id), assignee: e.action === "assigned" ? nameOf(team, e.detail?.to) : null })) });
    }
    if (ctx.method !== "POST" || !ACTIONS.includes(action)) return null;
    if (!isManager(ctx.profile)) return ko("Droits revenue manager ou administrateur requis", 403);
    const b = await body(ctx);
    if (!Number.isInteger(b.version)) return ko("version obligatoire");
    if (action === "assign" && b.assigneeId !== null && !UUID.test(b.assigneeId ?? "")) return ko("Personne désignée invalide");
    if (action === "snooze" && !Number.isFinite(Date.parse(b.until ?? ""))) return ko("Date de fin de pause invalide");
    const { data, error } = await ctx.supabase.rpc("act_on_hotel_alert", { p_hotel_id: ctx.hotel.id, p_alert_id: id, p_action: action, p_version: b.version,
      p_assignee: action === "assign" ? b.assigneeId : null, p_snoozed_until: action === "snooze" ? new Date(b.until).toISOString() : null, p_note: text(b.note, 2000) });
    return error ? rpcError(error, "Mise à jour de l'alerte") : ok({ status: data.status, version: data.version });
  } catch (e) {
    if (e instanceof LoadError) return ko(e.message, e.status);
    throw e;
  }
};
