/** Journal d'activité : réunit les journaux existants, sans les recopier. */
import { ko, ok, type ModuleResult, type OrgContext } from "../types.ts";
import { adminError, isUuid, targetOrg, text } from "./common.ts";

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
type Source = { table: string; columns: string; action: string; actor: string; at: string; map: (r: Row) => Row };
const SOURCES: Record<string, Source> = {
  access: { table: "organization_access_audit_logs", columns: "id,created_at,hotel_id,actor_user_id,actor_email,target_email,action,before_state,after_state,reason_text", action: "action", actor: "actor_user_id", at: "created_at",
    map: (r) => ({ action: r.action, target: r.target_email, before: r.before_state, after: r.after_state, reason: r.reason_text }) },
  settings: { table: "hotel_settings_audit_logs", columns: "id,created_at,hotel_id,actor_user_id,action_type,entity_type,before_state,after_state,reason_text", action: "action_type", actor: "actor_user_id", at: "created_at",
    // Le détail n'est renvoyé que pour la fiche hôtel : les autres états sont volumineux et techniques.
    map: (r) => r.action_type === "hotel_profile_updated" ? { action: r.action_type, target: null, before: r.before_state, after: r.after_state, reason: r.reason_text }
      : { action: r.action_type, target: r.entity_type === "hotel" ? null : r.entity_type, reason: r.reason_text } },
  decisions: { table: "rm_decision_audit_logs", columns: "id,created_at,hotel_id,actor_user_id,action_type,stay_date,previous_rate,final_rate,reason_text", action: "action_type", actor: "actor_user_id", at: "created_at",
    map: (r) => ({ action: r.action_type, target: r.stay_date, before: r.previous_rate === null ? null : { rate: r.previous_rate }, after: r.final_rate === null ? null : { rate: r.final_rate }, reason: r.reason_text }) },
  planning: { table: "hotel_planning_audit_logs", columns: "id,created_at,hotel_id,actor_user_id,entity_type,stay_date,origin,reason_text", action: "entity_type", actor: "actor_user_id", at: "created_at",
    map: (r) => ({ action: r.entity_type, target: r.stay_date, reason: r.reason_text }) },
  imports: { table: "data_ingestion_jobs", columns: "id,created_at,hotel_id,created_by,job_type,source_system,status,records_written", action: "job_type", actor: "created_by", at: "created_at",
    map: (r) => ({ action: r.job_type, target: r.source_system, after: { status: r.status, recordsWritten: r.records_written }, reason: null }) },
};
const LIMIT = 50, MAX_OFFSET = 1000;

export async function activity(ctx: OrgContext, action: string): Promise<ModuleResult | null> {
  if (action || ctx.method !== "GET") return null;
  const q = ctx.searchParams;
  const org = targetOrg(ctx, q.get("organizationId"));
  if (typeof org !== "string") return org;
  const offset = Number(q.get("offset") ?? 0);
  if (!Number.isInteger(offset) || offset < 0 || offset > MAX_OFFSET) return ko("Affinez les filtres : le journal se parcourt sur 1 050 lignes au plus", 422);
  const source = q.get("source"), hotelId = q.get("hotelId"), actorId = q.get("actorId"), contains = text(q.get("action"), 60);
  if (source && !Object.hasOwn(SOURCES, source)) return ko("Source inconnue", 400);
  if ((hotelId && !isUuid(hotelId)) || (actorId && !isUuid(actorId))) return ko("Filtre invalide", 400);
  const from = q.get("from"), to = q.get("to");
  if ([from, to].some((d) => d && Number.isNaN(Date.parse(d)))) return ko("Date invalide", 400);

  const chosen = source ? [source] : Object.keys(SOURCES);
  const [results, team] = await Promise.all([
    Promise.all(chosen.map((name) => {
      const s = SOURCES[name];
      let query = ctx.supabase.from(s.table).select(s.columns).eq("organization_id", org);
      if (hotelId) query = query.eq("hotel_id", hotelId);
      if (actorId) query = query.eq(s.actor, actorId);
      if (contains) query = query.ilike(s.action, `%${contains.replace(/[%_\\,()]/g, "")}%`);
      if (from) query = query.gte(s.at, new Date(from).toISOString());
      if (to) query = query.lt(s.at, new Date(to).toISOString());
      // offset + LIMIT + 1 lignes par source suffisent pour trier exactement la page demandée.
      return query.order(s.at, { ascending: false }).order("id").limit(offset + LIMIT + 1);
    })),
    ctx.supabase.rpc("admin_list_members", { p_organization_id: org }),
  ]);
  const failed = results.find((r) => r.error);
  if (failed) return adminError(failed.error, "Lecture du journal");
  if (team.error) return adminError(team.error, "Lecture du journal");
  const names = new Map<string, string>((team.data as Row[]).map((m) => [m.id, m.fullName || m.email]));
  const merged = results.flatMap((r, i) => (r.data as Row[]).map((row) => {
    const s = SOURCES[chosen[i]], actor = row[s.actor] as string | null;
    return { id: `${chosen[i]}:${row.id}`, at: row[s.at] as string, source: chosen[i], hotelId: row.hotel_id ?? null, actorId: actor, actor: (actor && names.get(actor)) || row.actor_email || (actor ? "Compte FLOWTYM" : null), ...s.map(row) };
  })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
  return ok({ entries: merged.slice(offset, offset + LIMIT), hasMore: merged.length > offset + LIMIT, offset, limit: LIMIT, nature: "observed", source: "Journaux FLOWTYM", asOf: ctx.now().toISOString() });
}
