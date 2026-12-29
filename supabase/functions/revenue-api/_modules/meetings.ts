/** Revenue Meeting : préparation figée, décisions, plan d'actions, clôture. Routes : docs/api/meetings.md. */
import { buildMeetingSnapshot, meetingPeriods, type MeetingCadence, type MeetingSnapshot } from "../_shared/meetingSnapshot.ts";
import { endOfMonthAhead, loadBudgetLandings, loadHorizon } from "./lib/alertInputs.ts";
import { body, LoadError, loadTeam, nameOf, readRows, rpcError, text, UUID } from "./lib/operations.ts";
import { dbError, hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const CADENCES = ["daily", "weekly", "monthly"];
const LABEL: Record<string, string> = { daily: "Point quotidien", weekly: "Revenue Meeting hebdomadaire", monthly: "Revenue Meeting mensuel" };
const MEETING = "id,cadence,meeting_date,title,participants,notes,status,created_at,updated_at,closed_at,closed_by,closing_record,version";
const ACTION = "id,meeting_id,title,owner_user_id,due_date,status,progress_note,completed_at,created_at,version";
const ACTION_STATUS = ["todo", "in_progress", "done", "cancelled"];

async function meeting(ctx: HotelContext, id: string) {
  const { data, error } = await ctx.supabase.from("hotel_revenue_meetings").select(MEETING).eq("hotel_id", ctx.hotel.id).eq("id", id).maybeSingle();
  if (error) throw new LoadError("Lecture de la réunion impossible");
  if (!data) throw new LoadError("Réunion introuvable pour cet hôtel", 404);
  return data;
}
/** Actions d'autres réunions encore ouvertes, ou terminées depuis moins de 45 jours. */
async function followUp(ctx: HotelContext, meetingId: string) {
  const since = new Date(ctx.now().getTime() - 45 * 86_400_000).toISOString(), today = hotelToday(ctx.now(), ctx.hotel.timezone);
  const [rows, meetings, team] = await Promise.all([
    readRows("Actions", () => ctx.supabase.from("hotel_meeting_actions").select(ACTION).eq("hotel_id", ctx.hotel.id).neq("meeting_id", meetingId)
      .or(`status.in.(todo,in_progress),updated_at.gte.${since}`).order("due_date", { nullsFirst: false }).order("id"), 5000),
    readRows("Réunions", () => ctx.supabase.from("hotel_revenue_meetings").select("id,title,meeting_date").eq("hotel_id", ctx.hotel.id).order("id"), 5000), loadTeam(ctx)]);
  const title = new Map(meetings.map((m) => [m.id, m.title]));
  return rows.map((a) => ({ ...a, ownerName: nameOf(team, a.owner_user_id), meetingTitle: title.get(a.meeting_id) ?? "", late: ["todo", "in_progress"].includes(a.status) && !!a.due_date && a.due_date < today }));
}

async function buildSnapshot(ctx: HotelContext, m: { id: string; cadence: MeetingCadence; meeting_date: string }): Promise<MeetingSnapshot> {
  const { supabase, hotel } = ctx, periods = meetingPeriods(m.cadence, m.meeting_date);
  const today = hotelToday(ctx.now(), hotel.timezone), first = periods.map((p) => p.from).sort()[0], last = periods.map((p) => p.to).sort().at(-1) as string;
  const monthFrom = today.slice(0, 8) + "01", landEnd = endOfMonthAhead(today, 3);
  const from = first < monthFrom ? first : monthFrom, to = last > landEnd ? last : landEnd;
  const [h, alerts, run, recos, types, impacts, actions] = await Promise.all([
    loadHorizon(ctx, from, to),
    readRows("Alertes", () => supabase.from("hotel_alerts").select("id,priority,score,title,summary,suggested_action").eq("hotel_id", hotel.id).in("status", ["open", "acknowledged"]).order("score", { ascending: false }).order("id"), 5000),
    supabase.from("hotel_alert_runs").select("evaluated_at").eq("hotel_id", hotel.id).order("evaluated_at", { ascending: false }).limit(1).maybeSingle(),
    readRows("Recommandations", () => supabase.from("daily_rate_intelligence").select("id,stay_date,room_type_id,current_bar,suggested_bar,delta_pct,confidence_score").eq("hotel_id", hotel.id).eq("recommendation_status", "pending")
      .gte("stay_date", today).lte("stay_date", to).order("stay_date").order("id")),
    readRows("Typologies", () => supabase.from("hotel_room_types").select("id,name").eq("hotel_id", hotel.id).order("id"), 500),
    readRows("Événements", () => supabase.from("event_hotel_impacts").select("id,final_rm_score,events(title),event_occurrences!event_hotel_impacts_occurrence_id_fkey(start_date,end_date)").eq("hotel_id", hotel.id).eq("impact_status", "validated").order("id"), 5000),
    followUp(ctx, m.id),
  ]);
  const budget = await loadBudgetLandings(ctx, today, 3, h.nights, h.forecast?.nights ?? []);
  const typeName = new Map(types.map((t) => [t.id, t.name])), changes = recos.filter((r) => Number(r.delta_pct ?? 0) !== 0);
  const num = (v: unknown) => v === null || v === undefined ? null : Number(v);
  return buildMeetingSnapshot({
    cadence: m.cadence, meetingDate: m.meeting_date, preparedAt: ctx.now().toISOString(), currency: hotel.currency, nights: h.nights, budget,
    sources: { reservations: h.position.sources.reservations, reservationsAsOf: h.position.sources.reservationsAsOf, historyAsOf: h.pastPosition?.sources.historyAsOf ?? null },
    alerts: { evaluatedAt: run.data?.evaluated_at ?? null, total: alerts.length, items: alerts.slice(0, 8).map((a) => ({ id: a.id, priority: a.priority, score: a.score, title: a.title, summary: a.summary, suggestedAction: a.suggested_action })) },
    recommendations: { pending: recos.length, changes: changes.length, items: changes.sort((a, b) => Math.abs(Number(b.delta_pct)) - Math.abs(Number(a.delta_pct)) || a.stay_date.localeCompare(b.stay_date)).slice(0, 10)
      .map((r) => ({ id: r.id, stayDate: r.stay_date, roomType: typeName.get(r.room_type_id) ?? "Typologie", current: num(r.current_bar), suggested: num(r.suggested_bar), deltaPct: num(r.delta_pct), confidence: num(r.confidence_score) })) },
    // Seuls les événements validés par un humain, qui touchent la période de la réunion.
    events: impacts.filter((i) => i.event_occurrences && i.event_occurrences.start_date <= to && i.event_occurrences.end_date >= m.meeting_date)
      .map((i) => ({ title: i.events?.title ?? "Événement", from: i.event_occurrences.start_date, to: i.event_occurrences.end_date, score: num(i.final_rm_score) })).sort((a, b) => a.from.localeCompare(b.from)).slice(0, 15),
    followUp: actions.map((a) => ({ id: a.id, title: a.title, owner: a.ownerName, dueDate: a.due_date, status: a.status, late: a.late, meetingTitle: a.meetingTitle })),
    unavailable: [...h.position.unavailable, ...(h.pastPosition?.unavailable ?? []).filter((u) => u.field === "réalisé"), ...(h.forecastUnavailable ? [{ field: "prévision", reason: h.forecastUnavailable }] : [])],
  });
}

async function detail(ctx: HotelContext, id: string): Promise<ModuleResult> {
  const m = await meeting(ctx, id), q = (t: string, cols: string) => ctx.supabase.from(t).select(cols).eq("hotel_id", ctx.hotel.id).eq("meeting_id", id);
  const [snap, decisions, actions, addenda, follow, team] = await Promise.all([
    q("hotel_meeting_snapshots", "id,snapshot,created_at").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    q("hotel_meeting_decisions", "id,title,detail,owner_user_id,due_date,expected_impact,created_at").order("created_at"),
    q("hotel_meeting_actions", ACTION).order("created_at"), q("hotel_meeting_addenda", "id,body,created_by,created_at").order("created_at"), followUp(ctx, id), loadTeam(ctx)]);
  const failed = [snap, decisions, actions, addenda].find((r) => r.error);
  if (failed) return dbError(failed.error, "Lecture de la réunion");
  // deno-lint-ignore no-explicit-any
  const named = (rows: any[]) => rows.map((r) => ({ ...r, ownerName: nameOf(team, r.owner_user_id) }));
  const { closing_record: closing, ...rest } = m;
  return ok({ meeting: { ...rest, closedByName: nameOf(team, m.closed_by) }, snapshot: snap.data?.snapshot ?? null, snapshotAt: snap.data?.created_at ?? null, decisions: named(decisions.data), actions: named(actions.data),
    addenda: addenda.data.map((a: { created_by: string }) => ({ ...a, authorName: nameOf(team, a.created_by) })), followUp: follow, closing: closing ? { actions: named(closing.actions ?? []), decisions: named(closing.decisions ?? []) } : null,
    team, canManage: isManager(ctx.profile) });
}

const ownerOf = (v: unknown): string | null | undefined => v === null || v === undefined || v === "" ? null : typeof v === "string" && UUID.test(v) ? v : undefined;
const dateOf = (v: unknown): string | null | undefined => v === null || v === undefined || v === "" ? null : isIsoDate(v) ? v : undefined;

async function write(ctx: HotelContext): Promise<ModuleResult | null> {
  const { supabase, hotel } = ctx, scope = { organization_id: hotel.organization_id, hotel_id: hotel.id }, b = await body(ctx), [id, action, extra] = ctx.path.split("/");
  if (ctx.path === "") {
    if (!CADENCES.includes(b.cadence) || !isIsoDate(b.date)) return ko("Cadence ou date invalide");
    const title = text(b.title, 160) ?? `${LABEL[b.cadence]} du ${new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${b.date}T00:00:00Z`))}`;
    const { data, error } = await supabase.from("hotel_revenue_meetings").insert({ ...scope, cadence: b.cadence, meeting_date: b.date, title, participants: text(b.participants, 500) }).select("id").single();
    if (error?.code === "23505") return ko("Une réunion de cette cadence existe déjà à cette date", 409);
    return error ? rpcError(error, "Création de la réunion") : ok({ id: data.id }, 201);
  }
  if (id === "actions" && UUID.test(action ?? "") && !extra) {
    if (!Number.isInteger(b.version)) return ko("version obligatoire");
    const patch: Record<string, unknown> = {};
    if (b.status !== undefined) { if (!ACTION_STATUS.includes(b.status)) return ko("Statut inconnu"); patch.status = b.status; }
    if (b.note !== undefined) patch.progress_note = text(b.note, 1000);
    if (b.dueDate !== undefined) { const d = dateOf(b.dueDate); if (d === undefined) return ko("Échéance invalide"); patch.due_date = d; }
    if (b.ownerId !== undefined) { const o = ownerOf(b.ownerId); if (o === undefined) return ko("Responsable invalide"); patch.owner_user_id = o; }
    if (!Object.keys(patch).length) return ko("Aucune modification");
    const { data, error } = await supabase.from("hotel_meeting_actions").update(patch).eq("hotel_id", hotel.id).eq("id", action).eq("version", b.version).select("id,status,version").maybeSingle();
    if (error) return rpcError(error, "Mise à jour de l'action");
    return data ? ok({ action: data }) : rpcError({ message: "VERSION_CONFLICT" }, "");
  }
  if (!UUID.test(id ?? "") || extra) return null;
  if (action === "decisions" || action === "actions") {
    const title = text(b.title, 300), due = dateOf(b.dueDate), owner = ownerOf(b.ownerId);
    if (!title) return ko("Le libellé est obligatoire");
    if (due === undefined || owner === undefined) return ko("Échéance ou responsable invalide");
    const row = { ...scope, meeting_id: id, title, due_date: due, owner_user_id: owner, ...(action === "decisions" ? { detail: text(b.detail, 2000), expected_impact: text(b.expectedImpact, 500) } : {}) };
    const { data, error } = await supabase.from(`hotel_meeting_${action}`).insert(row).select("id").single();
    return error ? rpcError(error, "Enregistrement") : ok({ id: data.id }, 201);
  }
  if (action === "remove-decision") {
    if (!UUID.test(b.decisionId ?? "")) return ko("Décision invalide");
    const { data, error } = await supabase.from("hotel_meeting_decisions").delete().eq("hotel_id", hotel.id).eq("meeting_id", id).eq("id", b.decisionId).select("id").maybeSingle();
    return error ? rpcError(error, "Retrait de la décision") : data ? ok({ removed: true }) : ko("Décision introuvable", 404);
  }
  if (action === "addenda") {
    const content = text(b.body, 5000);
    if (!content) return ko("L'addendum est vide");
    const { data, error } = await supabase.from("hotel_meeting_addenda").insert({ ...scope, meeting_id: id, body: content }).select("id").single();
    return error ? rpcError(error, "Ajout de l'addendum") : ok({ id: data.id }, 201);
  }
  if (!["prepare", "notes", "close"].includes(action ?? "")) return null;
  if (!Number.isInteger(b.version)) return ko("version obligatoire");
  if (action === "prepare") {
    const m = await meeting(ctx, id);
    if (m.status === "closed") return ko("Réunion clôturée : ses chiffres sont figés", 422);
    const { data, error } = await supabase.rpc("prepare_revenue_meeting", { p_hotel_id: hotel.id, p_meeting_id: id, p_version: b.version, p_snapshot: await buildSnapshot(ctx, m) });
    return error ? rpcError(error, "Préparation de la réunion") : ok({ version: data.version });
  }
  const patch = action === "close" ? { status: "closed" } : { notes: text(b.notes, 20000), participants: text(b.participants, 500) };
  const { data, error } = await supabase.from("hotel_revenue_meetings").update(patch).eq("hotel_id", hotel.id).eq("id", id).eq("version", b.version).select("id,version,status").maybeSingle();
  if (error) return rpcError(error, action === "close" ? "Clôture" : "Enregistrement des notes");
  return data ? ok({ version: data.version, status: data.status }) : rpcError({ message: "VERSION_CONFLICT" }, "");
}

export const meetingsModule: HotelModule = async (ctx) => {
  try {
    if (ctx.method === "GET" && ctx.path === "") {
      const [rows, open] = await Promise.all([
        ctx.supabase.from("hotel_revenue_meetings").select("id,cadence,meeting_date,title,status,closed_at").eq("hotel_id", ctx.hotel.id).order("meeting_date", { ascending: false }).order("created_at", { ascending: false }).limit(100),
        ctx.supabase.from("hotel_meeting_actions").select("id", { count: "exact", head: true }).eq("hotel_id", ctx.hotel.id).in("status", ["todo", "in_progress"])]);
      if (rows.error) return dbError(rows.error, "Lecture des réunions");
      return ok({ meetings: rows.data, openActions: open.count ?? null, today: hotelToday(ctx.now(), ctx.hotel.timezone), canManage: isManager(ctx.profile) });
    }
    if (ctx.method === "GET") return UUID.test(ctx.path) ? await detail(ctx, ctx.path) : null;
    if (!isManager(ctx.profile)) return ko("Droits revenue manager ou administrateur requis", 403);
    return await write(ctx);
  } catch (e) {
    if (e instanceof LoadError) return ko(e.message, e.status);
    throw e;
  }
};
