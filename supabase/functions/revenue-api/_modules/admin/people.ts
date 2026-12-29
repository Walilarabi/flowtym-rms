/** Membres, accès par hôtel, invitations, organisations. */
import { ko, ok, type ModuleResult, type OrgContext } from "../types.ts";
import { adminError, body, isUuid, targetOrg, text } from "./common.ts";

const INVITATION_COLUMNS = "id,email,org_role,status,expires_at,created_by_email,accepted_at,revoked_at,created_at,organization_invitation_hotels(hotel_id,membership_role)";

export async function me(ctx: OrgContext): Promise<ModuleResult> {
  const { supabase, profile } = ctx;
  const [org, memberships] = await Promise.all([
    profile.organization_id ? supabase.from("organizations").select("id,name").eq("id", profile.organization_id).maybeSingle() : { data: null },
    supabase.from("hotel_memberships").select("hotel_id,membership_role").eq("user_id", profile.id),
  ]);
  return ok({
    userId: profile.id, email: profile.email, role: profile.role, aal: ctx.aal, organization: org.data ?? null,
    canAdmin: profile.role === "super_admin" || (profile.role === "admin" && !!profile.organization_id), isPlatformAdmin: profile.role === "super_admin",
    hotelRoles: (memberships.data ?? []).map((m: { hotel_id: string; membership_role: string }) => ({ hotelId: m.hotel_id, role: m.membership_role })),
  });
}

export async function organizations(ctx: OrgContext): Promise<ModuleResult> {
  if (ctx.method === "POST") {
    if (ctx.profile.role !== "super_admin") return ko("Seule l'équipe FLOWTYM crée une organisation", 403);
    const b = await body(ctx);
    const { data, error } = await ctx.supabase.rpc("admin_create_organization", { p_name: text(b.name, 200) ?? "", p_trial_days: Number.isInteger(b.trialDays) ? b.trialDays : null });
    return error ? adminError(error, "Création de l'organisation") : ok({ organization: data }, 201);
  }
  const { data, error } = await ctx.supabase.from("organizations").select("id,name,created_at").order("name").limit(500);
  return error ? adminError(error, "Lecture des organisations") : ok({ organizations: data, limit: 500 });
}

export async function members(ctx: OrgContext, action: string): Promise<ModuleResult | null> {
  if (ctx.method === "GET") {
    if (action) return null;
    const org = targetOrg(ctx, ctx.searchParams.get("organizationId"));
    if (typeof org !== "string") return org;
    const { data, error } = await ctx.supabase.rpc("admin_list_members", { p_organization_id: org });
    return error ? adminError(error, "Lecture des membres") : ok({ organizationId: org, members: data });
  }
  const b = await body(ctx);
  const org = targetOrg(ctx, b.organizationId);
  if (typeof org !== "string") return org;
  if (!isUuid(b.userId)) return ko("Membre non précisé", 400);
  const base = { p_organization_id: org, p_user_id: b.userId, p_reason: text(b.reason) };
  if (action === "role") {
    const { data, error } = await ctx.supabase.rpc("admin_set_member_role", { ...base, p_role: String(b.role ?? ""), p_expected_role: String(b.expectedRole ?? "") });
    return error ? adminError(error, "Changement de rôle") : ok(data);
  }
  if (action === "active") {
    if (typeof b.active !== "boolean") return ko("État attendu : active true ou false", 400);
    const { data, error } = await ctx.supabase.rpc("admin_set_member_active", { ...base, p_active: b.active });
    return error ? adminError(error, "Changement d'état du compte") : ok(data);
  }
  if (action === "hotel-access") {
    if (!isUuid(b.hotelId) || !(b.role === null || typeof b.role === "string")) return ko("Hôtel ou rôle non précisé", 400);
    const { data, error } = await ctx.supabase.rpc("admin_set_hotel_access", { ...base, p_hotel_id: b.hotelId, p_role: b.role });
    return error ? adminError(error, "Changement d'accès") : ok(data);
  }
  return null;
}

export async function invitations(ctx: OrgContext, action: string): Promise<ModuleResult | null> {
  if (ctx.method === "GET") {
    if (action) return null;
    const org = targetOrg(ctx, ctx.searchParams.get("organizationId"));
    if (typeof org !== "string") return org;
    const { data, error } = await ctx.supabase.from("organization_invitations").select(INVITATION_COLUMNS)
      .eq("organization_id", org).order("created_at", { ascending: false }).limit(200);
    if (error) return adminError(error, "Lecture des invitations");
    const now = ctx.now().toISOString();
    return ok({
      emailSending: "not_connected",
      // deno-lint-ignore no-explicit-any
      invitations: (data as any[]).map(({ organization_invitation_hotels: hotels, ...i }) => ({
        ...i, status: i.status === "pending" && new Date(i.expires_at).toISOString() <= now ? "expired" : i.status,
        hotels: (hotels ?? []).map((h: { hotel_id: string; membership_role: string }) => ({ hotelId: h.hotel_id, role: h.membership_role })),
      })),
    });
  }
  const b = await body(ctx);
  if (action === "accept") {
    const { data, error } = await ctx.supabase.rpc("accept_invitation", { p_token: String(b.token ?? "") });
    return error ? adminError(error, "Acceptation de l'invitation") : ok(data);
  }
  const org = targetOrg(ctx, b.organizationId);
  if (typeof org !== "string") return org;
  if (action === "revoke") {
    if (!isUuid(b.invitationId)) return ko("Invitation non précisée", 400);
    const { data, error } = await ctx.supabase.rpc("admin_revoke_invitation", { p_organization_id: org, p_invitation_id: b.invitationId, p_reason: text(b.reason) });
    return error ? adminError(error, "Révocation") : ok(data);
  }
  if (action) return null;
  const hotels = Array.isArray(b.hotels) ? b.hotels : [];
  if (!hotels.every((h) => isUuid(h?.hotelId) && typeof h?.role === "string")) return ko("Liste d'hôtels invalide", 400);
  const { data, error } = await ctx.supabase.rpc("admin_create_invitation", {
    p_organization_id: org, p_email: String(b.email ?? ""), p_role: String(b.role ?? ""),
    p_hotels: hotels.map((h) => ({ hotelId: h.hotelId, role: h.role })), p_days: Number.isInteger(b.days) ? b.days : 7, p_reason: text(b.reason),
  });
  // Le jeton n'est renvoyé qu'ici : seule son empreinte est conservée.
  return error ? adminError(error, "Création de l'invitation") : ok({ ...data, emailSent: false, emailSending: "not_connected" }, 201);
}
