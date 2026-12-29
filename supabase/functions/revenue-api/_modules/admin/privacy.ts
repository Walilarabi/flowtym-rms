/** Export des données et demande de suppression. La suppression n'est jamais exécutée par l'application. */
import { ko, MFA_REQUIRED, ok, type ModuleResult, type OrgContext } from "../types.ts";
import { adminError, body, isUuid, targetOrg, text } from "./common.ts";

const PAGE = 1000, MAX_ROWS_PER_TABLE = 5000, MAX_ROWS_TOTAL = 40_000, PARALLEL = 6;
/** Référence de coffre : sans utilité pour le client, on ne la sort pas. */
const HIDDEN_COLUMNS = ["credential_secret_ref"];
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
type TableDef = { table_name: string; key_columns: string[] };

async function readTable(ctx: OrgContext, org: string, t: TableDef, offset: number, maxRows: number) {
  const rows: Row[] = [];
  while (rows.length < maxRows) {
    let query = ctx.supabase.from(t.table_name).select("*").eq("organization_id", org);
    for (const k of t.key_columns) query = query.order(k);
    const start = offset + rows.length;
    const { data, error } = await query.range(start, start + Math.min(PAGE, maxRows - rows.length) - 1);
    if (error) return { rows, nextOffset: null as number | null, error: error.message as string };
    if (!data.length) return { rows, nextOffset: null, error: null };
    for (const row of data) { for (const c of HIDDEN_COLUMNS) delete row[c]; rows.push(row); }
  }
  // Une ligne de plus existe-t-elle ? (sinon on annoncerait une suite vide)
  const { data } = await ctx.supabase.from(t.table_name).select(t.key_columns.join(",")).eq("organization_id", org).order(t.key_columns[0]).range(offset + rows.length, offset + rows.length);
  return { rows, nextOffset: data?.length ? offset + rows.length : null, error: null };
}

async function exportData(ctx: OrgContext, org: string, b: Row): Promise<ModuleResult> {
  if (ctx.aal !== "aal2") return MFA_REQUIRED;
  const { data: tables, error } = await ctx.supabase.rpc("exportable_tables");
  if (error) return adminError(error, "Export");

  if (b.table !== undefined) { // suite d'une table volumineuse, rattachée à l'export d'origine
    const t = (tables as TableDef[]).find((x) => x.table_name === b.table);
    if (!t || !isUuid(b.requestId) || !Number.isInteger(b.offset) || b.offset < 0) return ko("Suite d'export invalide", 400);
    const { data: request } = await ctx.supabase.from("privacy_requests").select("id").eq("id", b.requestId).eq("organization_id", org).eq("kind", "export")
      .eq("requested_by", ctx.profile.id).gte("requested_at", new Date(ctx.now().getTime() - 86_400_000).toISOString()).maybeSingle();
    if (!request) return ko("Export d'origine introuvable ou trop ancien : relancez un export", 409);
    const r = await readTable(ctx, org, t, b.offset, MAX_ROWS_PER_TABLE);
    return r.error ? ko(`Lecture de ${t.table_name} impossible`, 400) : ok({ table: t.table_name, offset: b.offset, rows: r.rows, nextOffset: r.nextOffset });
  }

  const request = await ctx.supabase.rpc("create_privacy_request", { p_organization_id: org, p_kind: "export", p_reason: text(b.reason) });
  if (request.error) return adminError(request.error, "Export");
  const [organization, team] = await Promise.all([
    ctx.supabase.from("organizations").select("*").eq("id", org).maybeSingle(),
    ctx.supabase.rpc("admin_list_members", { p_organization_id: org }),
  ]);
  const data: Record<string, Row[]> = {}, summary: Array<{ table: string; rows: number; nextOffset: number | null; error: string | null }> = [];
  let total = 0;
  const queue = tables as TableDef[];
  for (let i = 0; i < queue.length; i += PARALLEL) {
    const budget = MAX_ROWS_TOTAL - total;
    const batch = await Promise.all(queue.slice(i, i + PARALLEL).map((t) => readTable(ctx, org, t, 0, Math.min(MAX_ROWS_PER_TABLE, Math.max(PAGE / 10, Math.floor(budget / PARALLEL))))));
    batch.forEach((r, k) => {
      const name = queue[i + k].table_name;
      total += r.rows.length;
      if (r.rows.length) data[name] = r.rows;
      summary.push({ table: name, rows: r.rows.length, nextOffset: r.nextOffset, error: r.error ? "Lecture impossible" : null });
    });
  }
  return ok({
    requestId: request.data.id, complete: summary.every((s) => s.nextOffset === null && !s.error), totalRows: total, summary,
    export: { format: "flowtym-export-v1", exportedAt: ctx.now().toISOString(), organization: organization.data, members: team.data ?? [], tables: data },
  });
}

export async function privacy(ctx: OrgContext, action: string): Promise<ModuleResult | null> {
  if (ctx.method === "GET") {
    if (action) return null;
    const org = targetOrg(ctx, ctx.searchParams.get("organizationId"));
    if (typeof org !== "string") return org;
    const { data, error } = await ctx.supabase.from("privacy_requests")
      .select("id,kind,status,reason_text,requested_by_email,requested_at,not_before,closed_at,closing_note").eq("organization_id", org).order("requested_at", { ascending: false }).limit(100);
    return error ? adminError(error, "Lecture des demandes") : ok({ requests: data, waitingDays: 30, automaticDeletion: false });
  }
  const b = await body(ctx);
  if (action === "cancel" || action === "close") {
    if (!isUuid(b.requestId)) return ko("Demande non précisée", 400);
    const { data, error } = await ctx.supabase.rpc("close_privacy_request", { p_request_id: b.requestId, p_outcome: action === "cancel" ? "cancelled" : "closed", p_note: text(b.note, 1000) });
    return error ? adminError(error, "Traitement de la demande") : ok(data);
  }
  const org = targetOrg(ctx, b.organizationId);
  if (typeof org !== "string") return org;
  if (action === "export") return await exportData(ctx, org, b);
  if (action === "deletion") {
    const { data, error } = await ctx.supabase.rpc("create_privacy_request", { p_organization_id: org, p_kind: "deletion", p_confirmation: String(b.confirmation ?? ""), p_reason: text(b.reason, 1000) });
    return error ? adminError(error, "Demande de suppression") : ok(data, 201);
  }
  return null;
}
