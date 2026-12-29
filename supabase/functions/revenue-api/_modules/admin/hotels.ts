/** Hôtels de l'organisation et assistant de démarrage. */
import { ko, ok, type ModuleResult, type OrgContext } from "../types.ts";
import { buildOnboardingChecklist, type OnboardingFacts } from "../../_shared/onboarding.ts";
import { adminError, body, isUuid, targetOrg, text } from "./common.ts";

const FIELDS: Record<string, string> = {
  name: "name", city: "city", country: "country", address: "address", groupName: "group_name", stars: "stars", segment: "segment",
  timezone: "timezone", currency: "currency", roomCount: "room_count", rateFloor: "rate_floor", rateCeiling: "rate_ceiling", maxRateChangePct: "max_rate_change_pct",
};
/** Liste fermée : un champ inconnu est refusé, pas ignoré. */
function hotelFields(value: unknown): Record<string, unknown> | ModuleResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return ko("Champs de l'hôtel manquants", 400);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (!Object.hasOwn(FIELDS, k)) return ko(`Champ non modifiable (${k.slice(0, 40)})`, 422, { code: "FIELD_NOT_ALLOWED" });
    out[FIELDS[k]] = v;
  }
  return out;
}

export async function hotels(ctx: OrgContext, action: string): Promise<ModuleResult | null> {
  if (ctx.method === "GET") {
    if (action) return null;
    const org = targetOrg(ctx, ctx.searchParams.get("organizationId"));
    if (typeof org !== "string") return org;
    const { data, error } = await ctx.supabase.from("hotels").select("id,name,city,country,room_count,timezone,currency,is_active,created_at").eq("organization_id", org).order("name").limit(1000);
    return error ? adminError(error, "Lecture des hôtels") : ok({ hotels: data });
  }
  const b = await body(ctx);
  if (action === "update") { // gestionnaire de l'hôtel, pas seulement administrateur
    if (!isUuid(b.hotelId)) return ko("Hôtel non précisé", 400);
    const fields = hotelFields(b.fields);
    if ("status" in fields && "body" in fields) return fields as ModuleResult;
    const { data, error } = await ctx.supabase.rpc("update_hotel_profile", { p_hotel_id: b.hotelId, p_fields: fields, p_expected_updated_at: text(b.expectedUpdatedAt, 60), p_reason: text(b.reason) });
    return error ? adminError(error, "Enregistrement de la fiche") : ok(data);
  }
  const org = targetOrg(ctx, b.organizationId);
  if (typeof org !== "string") return org;
  if (action === "active") {
    if (!isUuid(b.hotelId) || typeof b.active !== "boolean") return ko("Hôtel ou état non précisé", 400);
    const { data, error } = await ctx.supabase.rpc("admin_set_hotel_active", { p_organization_id: org, p_hotel_id: b.hotelId, p_active: b.active, p_reason: text(b.reason) });
    return error ? adminError(error, "Archivage") : ok(data);
  }
  if (action) return null;
  const fields = hotelFields(b.fields);
  if ("status" in fields && "body" in fields) return fields as ModuleResult;
  const { data, error } = await ctx.supabase.rpc("admin_create_hotel", { p_organization_id: org, p_fields: fields });
  if (error?.code === "23505") return ko("Un hôtel de l'organisation porte déjà ce nom", 409);
  return error ? adminError(error, "Création de l'hôtel") : ok({ hotel: data }, 201);
}

export async function onboarding(ctx: OrgContext, action: string): Promise<ModuleResult | null> {
  const b = ctx.method === "POST" ? await body(ctx) : {};
  const hotelId = ctx.method === "POST" ? b.hotelId : ctx.searchParams.get("hotelId");
  if (!isUuid(hotelId)) return ko("Hôtel non précisé", 400);
  if (ctx.method === "POST") {
    if (action === "progress") {
      const sources = (Array.isArray(b.declaredSources) ? b.declaredSources : []).map((s) => ({ kind: String(s?.kind ?? "").slice(0, 20), name: String(s?.name ?? "").trim().slice(0, 80), mode: String(s?.mode ?? "").slice(0, 20) }));
      if (sources.some((s) => !s.name || !["pms", "channel_manager", "rate_shopper", "other"].includes(s.kind) || !["file", "manual", "api_planned"].includes(s.mode))) return ko("Source de données invalide", 422);
      const { data, error } = await ctx.supabase.rpc("save_hotel_onboarding", {
        p_hotel_id: hotelId, p_step: String(b.step ?? ""), p_not_applicable: b.notApplicable ?? {}, p_declared_sources: sources, p_expected_version: Number.isInteger(b.version) ? b.version : 0,
      });
      return error ? adminError(error, "Enregistrement de la progression") : ok(data);
    }
    if (action === "items") {
      const { data, error } = await ctx.supabase.rpc("save_hotel_referential", { p_hotel_id: hotelId, p_kind: String(b.kind ?? ""), p_rows: b.rows ?? null });
      return error ? adminError(error, "Enregistrement") : ok(data);
    }
    return null;
  }
  if (action) return null;
  const { data, error } = await ctx.supabase.rpc("hotel_onboarding_facts", { p_hotel_id: hotelId });
  if (error) return adminError(error, "Lecture du démarrage");
  if (!data) return ko("Hôtel introuvable", 404);
  const facts = data as OnboardingFacts;
  return ok({ facts, checklist: buildOnboardingChecklist(facts), source: "Données enregistrées dans FLOWTYM", nature: "computed", asOf: facts.asOf });
}
