/**
 * Assistant RMS : catalogue d'outils en lecture (pour FLOWTYM AI) et réponses composées par règles.
 * Aucun modèle de langage n'est appelé. Seule écriture : l'historique privé de l'utilisateur.
 */
import { answerToText, composeAnswer, composeOther, type Answer } from "../_shared/assistantComposer.ts";
import { PHRASING_STATUS } from "../_shared/assistantGrounding.ts";
import { focusOf, INTENTS, readQuestion, type Intent } from "../_shared/assistantIntents.ts";
import { planTools } from "../_shared/assistantPlan.ts";
import { suggestQuestions } from "../_shared/assistantSuggestions.ts";
import { redactPersonal } from "../_shared/assistantText.ts";
import { catalogue, toolKey, TOOLS_VERSION, type Missing, type ToolOutput } from "../_shared/assistantTools.ts";
import { shiftDate } from "../_shared/demandForecast.ts";
import { checkInput, runTool, toolError } from "./lib/assistantTools.ts";
import type { ToolCache, ToolInput } from "./lib/assistantToolKit.ts";
import { configuredReservationSource } from "./lib/nightly.ts";
import { requireFeature } from "./lib/entitlements.ts";
import { body, LoadError, text, UUID } from "./lib/operations.ts";
import { dbError, hotelToday, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const CONVERSATIONS = "assistant_conversations", MESSAGES = "assistant_messages", MAX_QUESTION = 500;
/** Une lecture en échec ne bloque pas la réponse : elle devient une donnée manquante, avec son motif. */
async function gather(ctx: HotelContext, calls: Array<{ tool: Parameters<typeof runTool>[1]; input: Record<string, unknown> }>, cache: ToolCache) {
  const failures: Missing[] = [], outputs: ToolOutput[] = [];
  await Promise.all(calls.map(async (c, i) => {
    const invalid = checkInput(c.tool, c.input);
    if (invalid.length) { failures.push({ field: c.tool, reason: invalid.join(" ; ") }); return; }
    try { outputs[i] = await runTool(ctx, c.tool, c.input as ToolInput, cache); } catch (e) {
      if (!(e instanceof LoadError)) throw e;
      failures.push({ field: catalogue().find((d) => d.key === c.tool)?.label ?? c.tool, reason: e.message });
    }
  }));
  return { outputs: outputs.filter(Boolean), failures };
}

async function answer(ctx: HotelContext, question: string, previous: Intent | null): Promise<Answer> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), r = readQuestion(question, today, previous);
  if (r.kind === "refused") return composeOther("refused", { refusal: r.refusal });
  if (r.kind === "help") return composeOther("help", {});
  if (r.kind === "unknown") return composeOther("unknown", { suggestions: r.suggestions });
  if (r.kind === "period_error") return composeOther("error", { text: r.error });
  if (r.kind === "ambiguous") return composeOther("clarification", { suggestions: r.candidates });
  const plan = planTools(r.intent, r.period, today);
  if (plan.kind === "clarify") return composeOther("clarification", { text: plan.text, questions: plan.choices, intent: r.intent });
  if (plan.kind === "impossible") return composeOther("error", { text: plan.text, intent: r.intent });
  const [{ outputs, failures }, source] = await Promise.all([gather(ctx, plan.calls, new Map()), configuredReservationSource(ctx)]);
  return composeAnswer({ focus: focusOf(question), synthetic: /^synthetic/i.test(source ?? ""), intent: r.intent, outputs, failures, period: plan.period, notes: plan.notes, since: plan.since, now: ctx.now().toISOString() });
}

async function ask(ctx: HotelContext): Promise<ModuleResult> {
  const b = await body(ctx), raw = typeof b.question === "string" ? b.question.trim() : "", conversationId = b.conversationId ?? null;
  if (raw.length < 2 || raw.length > MAX_QUESTION) return ko(`Question obligatoire, ${MAX_QUESTION} caractères au plus`);
  if (conversationId !== null && (typeof conversationId !== "string" || !UUID.test(conversationId))) return ko("Conversation invalide");
  const db = ctx.supabase;
  let previous: Intent | null = null;
  if (conversationId) {
    const c = await db.from(CONVERSATIONS).select("id").eq("hotel_id", ctx.hotel.id).eq("id", conversationId).maybeSingle();
    if (c.error) return dbError(c.error, "Lecture de la conversation");
    if (!c.data) return ko("Conversation introuvable", 404);
    const last = await db.from(MESSAGES).select("intent").eq("conversation_id", conversationId).not("intent", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (last.data?.intent && Object.hasOwn(INTENTS, last.data.intent)) previous = last.data.intent as Intent;
  }
  const question = redactPersonal(raw), a = await answer(ctx, raw, previous), copy = answerToText(question, a);
  const saved = await save(ctx, conversationId, question, a);
  return ok({ question, answer: a, copyText: copy, conversationId: saved.conversationId, messageId: saved.messageId, saved: saved.error === null, saveError: saved.error });
}
async function save(ctx: HotelContext, conversationId: string | null, question: string, a: Answer): Promise<{ conversationId: string | null; messageId: string | null; error: string | null }> {
  const scope = { organization_id: ctx.hotel.organization_id, hotel_id: ctx.hotel.id, user_id: ctx.profile.id }, failed = { conversationId, messageId: null, error: "Réponse non enregistrée dans l'historique." };
  let id = conversationId;
  if (!id) {
    const c = await ctx.supabase.from(CONVERSATIONS).insert({ ...scope, title: question.slice(0, 120) }).select("id").single();
    if (c.error) return failed;
    id = c.data.id as string;
  }
  const m = await ctx.supabase.from(MESSAGES).insert({ ...scope, conversation_id: id, question, kind: a.kind, intent: a.intent, answer: a }).select("id").single();
  return m.error ? { ...failed, conversationId: id } : { conversationId: id, messageId: m.data.id, error: null };
}

const present = (m: Record<string, unknown>) => ({ id: m.id, question: m.question, answer: m.answer, copyText: answerToText(m.question as string, m.answer as Answer), feedback: m.feedback, feedbackNote: m.feedback_note, createdAt: m.created_at });
async function history(ctx: HotelContext, id: string | null): Promise<ModuleResult> {
  if (!id) {
    const { data, error } = await ctx.supabase.from(CONVERSATIONS).select("id,title,created_at").eq("hotel_id", ctx.hotel.id).order("created_at", { ascending: false }).limit(50);
    return error ? dbError(error, "Lecture de l'historique") : ok({ conversations: data.map((c: Record<string, unknown>) => ({ id: c.id, title: c.title, createdAt: c.created_at })) });
  }
  const c = await ctx.supabase.from(CONVERSATIONS).select("id,title,created_at").eq("hotel_id", ctx.hotel.id).eq("id", id).maybeSingle();
  if (c.error) return dbError(c.error, "Lecture de la conversation");
  if (!c.data) return ko("Conversation introuvable", 404);
  const m = await ctx.supabase.from(MESSAGES).select("id,question,answer,feedback,feedback_note,created_at").eq("conversation_id", id).order("created_at", { ascending: false }).order("id").limit(100);
  return m.error ? dbError(m.error, "Lecture de la conversation") : ok({ conversation: { id: c.data.id, title: c.data.title, createdAt: c.data.created_at }, messages: m.data.reverse().map(present) });
}
async function remove(ctx: HotelContext, id: string | null): Promise<ModuleResult> {
  let q = ctx.supabase.from(CONVERSATIONS).delete().eq("hotel_id", ctx.hotel.id).eq("user_id", ctx.profile.id);
  if (id) q = q.eq("id", id);
  const { data, error } = await q.select("id");
  return error ? dbError(error, "Suppression") : id && !data.length ? ko("Conversation introuvable", 404) : ok({ deleted: data.length });
}
async function feedback(ctx: HotelContext, id: string): Promise<ModuleResult> {
  const b = await body(ctx), value = b.feedback;
  if (value !== null && value !== "useful" && value !== "not_useful") return ko("Avis attendu : useful, not_useful ou null");
  const { data, error } = await ctx.supabase.from(MESSAGES).update({ feedback: value, feedback_note: value === null ? null : text(redactPersonal(String(b.note ?? "")), 500), feedback_at: value === null ? null : ctx.now().toISOString() })
    .eq("hotel_id", ctx.hotel.id).eq("id", id).select("id,feedback").maybeSingle();
  return error ? dbError(error, "Enregistrement de l'avis") : data ? ok({ messageId: data.id, feedback: data.feedback }) : ko("Réponse introuvable", 404);
}

async function suggestions(ctx: HotelContext): Promise<ModuleResult> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), soon = { from: today, to: shiftDate(today, 29) };
  const { outputs } = await gather(ctx, [{ tool: "rms.recommendations", input: soon }, { tool: "rms.position", input: soon }, { tool: "rms.pickup", input: soon }, { tool: "rms.groups", input: {} }, { tool: "rms.data_freshness", input: {} }], new Map());
  return ok({ suggestions: suggestQuestions(outputs) });
}

async function execute(ctx: HotelContext, name: string): Promise<ModuleResult> {
  const key = toolKey(name);
  if (!key) return ko("Outil inconnu", 404, { code: "UNKNOWN_TOOL" });
  let input: unknown;
  if (ctx.method === "POST") { try { input = await ctx.readJson(); } catch { return ko("Corps JSON invalide"); } } else {
    const schema = catalogue().find((t) => t.key === key)?.input_schema.properties ?? {};
    input = Object.fromEntries([...ctx.searchParams].map(([k, v]) => [k, schema[k]?.type === "integer" && /^\d+$/.test(v) ? Number(v) : v]));
  }
  const errors = checkInput(key, input ?? {});
  if (errors.length) return ko("Entrée invalide", 422, { code: "INVALID_INPUT", errors });
  try { return ok({ output: await runTool(ctx, key, (input ?? {}) as ToolInput) }); } catch (e) { return toolError(e); }
}

export const assistantModule: HotelModule = async (ctx) => {
  const [head, id = null, action = null, ...more] = ctx.path.split("/"), get = ctx.method === "GET";
  if (more.length) return null;
  const known = head === "tools" ? !action && (id !== null || get) : head === "status" || head === "suggestions" ? get && !id : head === "ask" ? !get && !id
    : head === "conversations" ? get ? !action && (!id || UUID.test(id)) : (id === "delete-all" && !action) || (!!id && UUID.test(id) && action === "delete") : head === "messages" ? !get && !!id && UUID.test(id) && action === "feedback" : false;
  if (!known) return null;
  // La suppression de son propre historique reste possible même si l'offre change.
  if (!(head === "conversations" && !get)) { const refused = await requireFeature(ctx, ctx.hotel.organization_id, "assistant"); if (refused) return refused; }
  if (head === "tools") return id ? await execute(ctx, id) : ok({ version: TOOLS_VERSION, readOnly: true, tools: catalogue() });
  if (head === "status") return ok({ phrasing: PHRASING_STATUS, toolsVersion: TOOLS_VERSION, tools: catalogue().length, intents: Object.keys(INTENTS).length });
  if (head === "suggestions") return await suggestions(ctx);
  if (head === "ask") return await ask(ctx);
  if (head === "messages") return await feedback(ctx, id as string);
  return get ? await history(ctx, id) : await remove(ctx, id === "delete-all" ? null : id);
};
