// deno-lint-ignore-file no-explicit-any
/** Connecteurs PMS / CM : /hotels/{id}/connectors/… — voir docs/api/connectors.md. Simulation seulement : aucun appel réseau, aucune table métier écrite. */
import { shiftDate } from "../_shared/demandForecast.ts";
import { FlowtymPmsWriteFormat } from "../_shared/connectivity/adapters/flowtymPms.ts";
import { isSimulatedProvider, SCENARIOS, simulatedConnector, simulatedHttp, type Scenario } from "../_shared/connectivity/adapters/syntheticFixtures.ts";
import { FLOW_LABELS, READ_FLOWS, WRITE_FLOWS, type ConnectorWriteFormat, type FlowRecord, type ReadFlow, type WriteBatch } from "../_shared/connectivity/connectorPorts.ts";
import { DOCS_CHECKED_ON, findProvider, PROVIDER_STATUSES, PROVIDERS } from "../_shared/connectivity/providers.ts";
import { ConnectorError, withCallBudget } from "../_shared/connectivity/resilience.ts";
import { contentKey, outcomeOf, reconcileSnapshot, runRead } from "../_shared/connectivity/syncEngine.ts";
import { summarizeFeeds, type IngestionJobRow } from "../_shared/connectivity/syncStatus.ts";
import { AuthorisedWriteTransport, MAX_WRITE_ITEMS, SimulationWriteTransport } from "../_shared/connectivity/writeTransport.ts";
import { dbError, hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTICE = "Simulation : données synthétiques, aucun appel au fournisseur, aucune donnée de l'hôtel modifiée.";
const JOB_COLUMNS = "id,provider,flow,direction,mode,scenario,status,attempts,max_attempts,next_attempt_at,last_error,cursor_after,created_at,finished_at,metrics:result->metrics";
const WINDOW_DAYS = 30, MAX_CALLS = 60;

const jobView = (j: any) => ({
  id: j.id, provider: j.provider, providerName: findProvider(j.provider)?.name ?? j.provider, flow: j.flow, flowLabel: FLOW_LABELS[j.flow as ReadFlow] ?? j.flow, direction: j.direction, mode: j.mode, scenario: j.scenario, status: j.status,
  attempts: j.attempts, maxAttempts: j.max_attempts, nextAttemptAt: ["queued", "retry_scheduled"].includes(j.status) ? j.next_attempt_at : null, error: j.last_error, cursor: j.cursor_after, createdAt: j.created_at, finishedAt: j.finished_at, metrics: j.metrics ?? null,
});

async function overview(ctx: HotelContext): Promise<ModuleResult> {
  const { supabase, hotel } = ctx, now = ctx.now();
  const [jobs, lastOk, circuits, connections, imports] = await Promise.all([
    supabase.from("connector_sync_jobs").select(JOB_COLUMNS).eq("hotel_id", hotel.id).order("created_at", { ascending: false }).order("id").limit(50),
    supabase.from("connector_sync_jobs").select("provider,flow,direction,finished_at").eq("hotel_id", hotel.id).eq("status", "succeeded").order("finished_at", { ascending: false }).limit(500),
    supabase.from("connector_circuit_states").select("provider,consecutive_failures,open_until").eq("hotel_id", hotel.id),
    supabase.from("integration_connections").select("id,provider,connection_name,connection_status,credential_secret_ref,last_success_at,last_error_at,last_error_code").eq("hotel_id", hotel.id).order("connection_name"),
    supabase.from("data_ingestion_jobs").select("id,source_system,job_type,status,started_at,finished_at,created_at,records_read,records_written,records_rejected,error_summary,metadata").eq("hotel_id", hotel.id).order("created_at", { ascending: false }).limit(500),
  ]);
  for (const r of [jobs, lastOk, circuits, connections, imports]) if (r.error) return dbError(r.error, "Lecture des connecteurs");
  const seen = new Map<string, { provider: string; flow: string; flowLabel: string; direction: string; lastSuccessAt: string; ageHours: number }>();
  for (const j of lastOk.data ?? []) {
    const key = `${j.provider}|${j.flow}|${j.direction}`;
    if (!seen.has(key)) seen.set(key, { provider: findProvider(j.provider)?.name ?? j.provider, flow: j.flow, flowLabel: FLOW_LABELS[j.flow as ReadFlow], direction: j.direction, lastSuccessAt: j.finished_at, ageHours: Math.round((now.getTime() - Date.parse(j.finished_at)) / 360_000) / 10 });
  }
  return ok({
    asOf: now.toISOString(), notice: NOTICE, canManage: isManager(ctx.profile), docsCheckedOn: DOCS_CHECKED_ON, statuses: PROVIDER_STATUSES, flows: FLOW_LABELS,
    providers: PROVIDERS.map((p) => ({ ...p, simulatedReads: isSimulatedProvider(p.id) ? READ_FLOWS.filter((f) => p.reads[f] === "simulated") : [], simulatedWrites: WRITE_FLOWS.filter((f) => p.writes[f] === "simulated") })),
    // Données réellement entrées dans l'hôtel (fichiers, saisie, API) : distinctes des simulations.
    feeds: summarizeFeeds((imports.data ?? []) as IngestionJobRow[], now),
    connections: (connections.data ?? []).map((c: any) => ({ id: c.id, provider: c.provider, name: c.connection_name, status: c.connection_status, hasSecretReference: !!c.credential_secret_ref, lastSuccessAt: c.last_success_at, lastErrorAt: c.last_error_at, lastErrorCode: c.last_error_code })),
    jobs: (jobs.data ?? []).map(jobView), simulatedFreshness: [...seen.values()],
    circuits: (circuits.data ?? []).map((c: any) => ({ provider: findProvider(c.provider)?.name ?? c.provider, failures: c.consecutive_failures, openUntil: c.open_until && Date.parse(c.open_until) > now.getTime() ? c.open_until : null })),
  });
}

async function detail(ctx: HotelContext): Promise<ModuleResult> {
  const id = ctx.searchParams.get("id") ?? "";
  if (!UUID.test(id)) return ko("Identifiant de job invalide", 400);
  const [job, events] = await Promise.all([
    ctx.supabase.from("connector_sync_jobs").select(`${JOB_COLUMNS},request,result`).eq("hotel_id", ctx.hotel.id).eq("id", id).maybeSingle(),
    ctx.supabase.from("connector_sync_events").select("id,kind,attempt,detail,created_at,actor:users(full_name)").eq("hotel_id", ctx.hotel.id).eq("job_id", id).order("created_at").order("id"),
  ]);
  if (job.error || events.error) return dbError(job.error ?? events.error, "Lecture du job");
  if (!job.data) return ko("Job introuvable", 404);
  const { state: _state, ...result } = (job.data.result ?? {}) as Record<string, unknown>;
  const { items, ...request } = job.data.request as { items?: unknown[] };
  return ok({ job: jobView(job.data), request: { ...request, ...(items ? { items: items.length } : {}) }, result: job.data.result ? result : null, events: (events.data ?? []).map((e: any) => ({ id: e.id, kind: e.kind, attempt: e.attempt, detail: e.detail, at: e.created_at, by: e.actor?.full_name ?? null })) });
}

const rpcError = (e: { message?: string; code?: string }, action: string) => e.message?.includes("IDEMPOTENCY_KEY_REUSED") ? ko("Cette clé d'idempotence a déjà servi pour une autre demande", 409, { code: "IDEMPOTENCY_KEY_REUSED" })
  : e.message?.includes("LEASE_LOST") ? ko("Ce job a été repris par un autre exécuteur", 409, { code: "LEASE_LOST" }) : dbError(e as never, action);

async function enqueueRead(ctx: HotelContext, b: Record<string, unknown>): Promise<ModuleResult> {
  const provider = b.provider, flow = b.flow as ReadFlow, scenario = (b.scenario ?? "nominal") as Scenario, key = b.idempotencyKey;
  if (!isSimulatedProvider(provider)) return ko("Aucune lecture simulée pour ce fournisseur : son format n'a pas été écrit", 422, { code: "FLOW_NOT_VERIFIED" });
  if (findProvider(provider)?.reads[flow] !== "simulated") return ko("Ce flux n'est pas pris en charge pour ce fournisseur", 422, { code: "FLOW_NOT_VERIFIED" });
  if (!SCENARIOS.includes(scenario)) return ko("Scénario inconnu", 400);
  if (typeof key !== "string" || key.length < 8 || key.length > 150) return ko("Clé d'idempotence obligatoire (8 à 150 caractères)", 400);
  if (b.incremental !== undefined && typeof b.incremental !== "boolean") return ko("Type de lecture invalide", 400);
  const existing = await ctx.supabase.from("connector_sync_jobs").select("id,status,provider,flow,scenario").eq("hotel_id", ctx.hotel.id).eq("idempotency_key", `read:${key}`).maybeSingle();
  if (existing.error) return dbError(existing.error, "Lecture des jobs");
  // Le repère d'un job rejoué ne doit pas être recalculé : la demande d'origine fait foi.
  if (existing.data) return existing.data.provider === provider && existing.data.flow === flow && existing.data.scenario === scenario ? ok({ job: { id: existing.data.id, status: existing.data.status, created: false } }) : rpcError({ message: "IDEMPOTENCY_KEY_REUSED" }, "");
  const last = await ctx.supabase.from("connector_sync_jobs").select("id,cursor_after").eq("hotel_id", ctx.hotel.id).eq("provider", provider).eq("flow", flow).eq("direction", "read").eq("status", "succeeded").order("finished_at", { ascending: false }).limit(1).maybeSingle();
  if (last.error) return dbError(last.error, "Lecture des jobs");
  const incremental = b.incremental === true && flow === "reservations";
  if (incremental && !last.data) return ko("Une première lecture complète est nécessaire avant une lecture incrémentale", 422);
  const from = hotelToday(ctx.now(), ctx.hotel.timezone);
  const { data, error } = await ctx.supabase.rpc("enqueue_connector_job", {
    p_hotel_id: ctx.hotel.id, p_provider: provider, p_flow: flow, p_direction: "read", p_scenario: scenario, p_idempotency_key: `read:${key}`,
    p_request: { from, to: shiftDate(from, WINDOW_DAYS - 1), modifiedSince: incremental ? last.data!.cursor_after?.modifiedSince ?? null : null, baseJobId: last.data?.id ?? null },
  });
  return error ? rpcError(error, "Mise en file") : ok({ job: data }, data.created ? 201 : 200);
}

async function writes(ctx: HotelContext, b: Record<string, unknown>): Promise<ModuleResult> {
  const { supabase, hotel } = ctx, { from, to, mode } = b, flow = b.flow as "rates" | "restrictions", provider = findProvider(String(b.provider));
  if (!provider) return ko("Fournisseur inconnu", 404);
  if (!["preview", "simulate", "live"].includes(String(mode))) return ko("Mode inconnu : preview, simulate ou live", 400);
  if (!WRITE_FLOWS.includes(flow)) return ko("Seuls les tarifs et les restrictions peuvent être préparés", 400);
  if (!isIsoDate(from) || !isIsoDate(to) || from > to || shiftDate(from, 91) < to) return ko("Période invalide (92 nuits au plus)", 400);
  if (provider.writes[flow] !== "simulated") return ko("Le format d'écriture de ce fournisseur n'est pas écrit ou pas vérifié", 422, { code: "WRITE_FORMAT_NOT_VERIFIED" });
  const { data: rows, error } = await supabase.from("hotel_rate_calendar_entries").select("id,version,stay_date,rate_amount,currency,min_stay,max_stay,closed_to_arrival,closed_to_departure,stop_sell,room:hotel_room_types(code),plan:hotel_rate_plans(code)")
    .eq("hotel_id", hotel.id).gte("stay_date", from).lte("stay_date", to).order("stay_date").order("id").limit(MAX_WRITE_ITEMS + 1);
  if (error) return dbError(error, "Lecture du planning tarifaire");
  if (rows.length > MAX_WRITE_ITEMS) return ko(`Plus de ${MAX_WRITE_ITEMS} lignes : réduisez la période`, 413);
  const base = (r: any) => ({ stayDate: r.stay_date as string, roomTypeCode: r.room?.code as string, ratePlanCode: r.plan?.code as string });
  const batch: WriteBatch = flow === "rates"
    ? { flow, items: rows.filter((r: any) => r.rate_amount !== null).map((r: any) => ({ ...base(r), amount: Number(r.rate_amount), currency: String(r.currency).trim() })) }
    : { flow, items: rows.map((r: any) => ({ ...base(r), minStay: r.min_stay, maxStay: r.max_stay, closedToArrival: r.closed_to_arrival, closedToDeparture: r.closed_to_departure, stopSell: r.stop_sell })) };
  if (!batch.items.length) return ko("Aucune ligne au planning tarifaire sur cette période", 422);
  const bounds = await rateBounds(ctx);
  if ("status" in bounds) return bounds;
  const format = writeFormat(), 
    // Versions comprises : revenir plus tard à un ancien tarif est une nouvelle demande, pas un doublon.
    key = await contentKey(`write:${provider.id}:${flow}`, { hotel: hotel.id, items: batch.items, versions: rows.map((r: any) => [r.id, r.version]) });
  try {
    if (mode === "live") { await new AuthorisedWriteTransport(format, bounds, null, null, ctx.now).write(batch, { idempotencyKey: key, dryRun: false }); return ko("Envoi réel refusé", 403, { code: "WRITE_NOT_AUTHORISED" }); }
    const receipt = await new SimulationWriteTransport(format, bounds).write(batch, { idempotencyKey: key, dryRun: true });
    if (mode === "preview") return ok({ sent: false, items: receipt.items, idempotencyKey: key, request: { ...receipt.request, body: { ...(receipt.request.body as object), items: batch.items.slice(0, 20) } }, shown: Math.min(20, batch.items.length), notice: "Aperçu : rien n'a été envoyé." });
  } catch (e) {
    if (e instanceof ConnectorError) return ko(e.message, e.code === "WRITE_NOT_AUTHORISED" ? 403 : 422, { code: e.code });
    throw e;
  }
  const job = await supabase.rpc("enqueue_connector_job", { p_hotel_id: hotel.id, p_provider: provider.id, p_flow: flow, p_direction: "write", p_scenario: "nominal", p_idempotency_key: key, p_request: { from, to, items: batch.items } });
  return job.error ? rpcError(job.error, "Mise en file") : ok({ job: job.data }, job.data.created ? 201 : 200);
}

const writeFormat = (): ConnectorWriteFormat => new FlowtymPmsWriteFormat({ baseUrl: "https://simulation.invalid", propertyId: "SIMULATION" });
async function rateBounds(ctx: HotelContext): Promise<{ minRate: number | null; maxRate: number | null } | ModuleResult> {
  // Même priorité que le moteur : paramètres RM, sinon fiche de l'hôtel.
  const [h, p] = await Promise.all([
    ctx.supabase.from("hotels").select("rate_floor,rate_ceiling").eq("id", ctx.hotel.id).maybeSingle(),
    ctx.supabase.from("hotel_parameters_profiles").select("floor_rate,ceiling_rate").eq("hotel_id", ctx.hotel.id).maybeSingle(),
  ]);
  if (h.error || p.error) return dbError(h.error ?? p.error, "Lecture des bornes tarifaires");
  const n = (v: unknown) => v === null || v === undefined ? null : Number(v);
  return { minRate: n(p.data?.floor_rate) ?? n(h.data?.rate_floor), maxRate: n(p.data?.ceiling_rate) ?? n(h.data?.rate_ceiling) };
}

async function execute(ctx: HotelContext, job: any): Promise<{ result: Record<string, unknown>; cursorAfter: unknown }> {
  const asOf = ctx.now().toISOString();
  if (job.direction === "write") {
    const bounds = await rateBounds(ctx);
    if ("status" in bounds) throw new ConnectorError("UNEXPECTED", "Bornes tarifaires illisibles");
    const r = await new SimulationWriteTransport(writeFormat(), bounds).write({ flow: job.flow, items: job.request.items }, { idempotencyKey: job.idempotency_key, dryRun: true });
    return { result: { simulation: true, notice: "Simulation : demande préparée et contrôlée, rien n'a été envoyé.", metrics: { prepared: r.items, sent: 0 }, sample: job.request.items.slice(0, 10) }, cursorAfter: null };
  }
  let previous: FlowRecord[] = [];
  if (job.request.baseJobId) {
    const base = await ctx.supabase.from("connector_sync_jobs").select("state:result->state").eq("hotel_id", ctx.hotel.id).eq("id", job.request.baseJobId).maybeSingle();
    if (base.error) throw new ConnectorError("UNEXPECTED", "État précédent illisible");
    previous = (base.data?.state ?? []) as FlowRecord[];
  }
  const { http, calls } = withCallBudget(simulatedHttp(job.provider, { scenario: job.scenario, attempt: job.attempts, from: job.request.from, asOf }), MAX_CALLS);
  const read = await runRead(simulatedConnector(job.provider, http, asOf, ctx.hotel.timezone || "Europe/Paris"), job.flow, { window: { from: job.request.from, to: job.request.to }, modifiedSince: job.request.modifiedSince ?? null, asOf });
  const { summary, state } = reconcileSnapshot(previous, read.records, job.request.modifiedSince ? "delta" : "full");
  return {
    result: {
      simulation: true, notice: NOTICE, metrics: { received: read.records.length, rejected: read.skipped.length, duplicates: read.duplicates, pages: read.pages, calls: calls(), ...summary, missingKeys: undefined },
      missingKeys: summary.missingKeys, sample: read.records.slice(0, 10).map((r) => r.data), skipped: read.skipped.slice(0, 20), state: state.slice(-200),
    }, cursorAfter: read.cursorAfter,
  };
}

async function run(ctx: HotelContext): Promise<ModuleResult> {
  const { data: claimed, error } = await ctx.supabase.rpc("claim_connector_jobs", { p_hotel_id: ctx.hotel.id, p_limit: 5, p_lease_seconds: 60 });
  if (error) return rpcError(error, "Réservation des jobs");
  const processed = [];
  for (const job of claimed ?? []) {
    let args: Record<string, unknown>;
    try {
      const done = await execute(ctx, job);
      args = { p_outcome: "succeeded", p_result: done.result, p_error: null, p_retry_in_seconds: null, p_cursor_after: done.cursorAfter, p_outage: false };
    } catch (e) {
      const o = outcomeOf(e, job.attempts, job.max_attempts, Math.random());
      args = { p_outcome: o.outcome, p_result: null, p_error: o.error, p_retry_in_seconds: o.retryInSeconds, p_cursor_after: null, p_outage: o.outage };
    }
    const closed = await ctx.supabase.rpc("complete_connector_job", { p_hotel_id: ctx.hotel.id, p_job_id: job.id, p_lease_token: job.lease_token, ...args });
    if (closed.error) return rpcError(closed.error, "Clôture du job");
    processed.push(closed.data);
  }
  return ok({ processed });
}

export const connectorsModule: HotelModule = async (ctx) => {
  if (ctx.method === "GET") return ctx.path === "overview" ? overview(ctx) : ctx.path === "job" ? detail(ctx) : null;
  if (!["jobs", "writes", "run", "requeue", "cancel"].includes(ctx.path)) return null;
  if (!isManager(ctx.profile)) return ko("Droits revenue manager ou administrateur requis", 403);
  let b: Record<string, unknown>;
  try { b = await ctx.readJson(); } catch { return ko("Corps JSON invalide", 400); }
  if (!b || typeof b !== "object" || Array.isArray(b)) return ko("Le corps doit être un objet", 400);
  if (ctx.path === "jobs") return enqueueRead(ctx, b);
  if (ctx.path === "writes") return writes(ctx, b);
  if (ctx.path === "run") return run(ctx);
  if (!UUID.test(String(b.jobId))) return ko("Identifiant de job invalide", 400);
  const { data, error } = await ctx.supabase.rpc(ctx.path === "requeue" ? "requeue_connector_job" : "cancel_connector_job", { p_hotel_id: ctx.hotel.id, p_job_id: b.jobId });
  return error ? rpcError(error, ctx.path === "requeue" ? "Relance" : "Annulation") : ok({ job: data });
};
