/** Offre, plafonds et usage. Aucun prix, aucun prestataire de paiement. */
import { isIsoDate, ko, ok, type ModuleResult, type OrgContext } from "../types.ts";
import { adminError, body, targetOrg, text } from "./common.ts";

export async function plan(ctx: OrgContext, action: string): Promise<ModuleResult | null> {
  if (action) return null;
  const { supabase } = ctx;
  if (ctx.method === "POST") {
    if (ctx.profile.role !== "super_admin") return ko("Seule l'équipe FLOWTYM modifie une offre", 403);
    const b = await body(ctx);
    const org = targetOrg(ctx, b.organizationId);
    if (typeof org !== "string") return org;
    if (![b.trialStartedOn, b.trialEndsOn].every((d) => d == null || isIsoDate(d))) return ko("Date d'essai invalide", 422);
    const { data, error } = await supabase.rpc("admin_set_subscription", {
      p_organization_id: org, p_plan_code: String(b.planCode ?? ""), p_status: String(b.status ?? ""), p_trial_started_on: b.trialStartedOn ?? null,
      p_trial_ends_on: b.trialEndsOn ?? null, p_expected_version: Number.isInteger(b.version) ? b.version : 0, p_reason: text(b.reason),
    });
    if (error?.code === "23514") return ko("Un essai demande une date de début et une date de fin cohérentes", 422);
    return error ? adminError(error, "Changement d'offre") : ok({ subscription: data });
  }
  const org = targetOrg(ctx, ctx.searchParams.get("organizationId"));
  if (typeof org !== "string") return org;
  const [plans, features, links, subscription, usage] = await Promise.all([
    supabase.from("saas_plans").select("*").eq("is_active", true).order("sort_order"),
    supabase.from("saas_features").select("code,label").order("sort_order"),
    supabase.from("saas_plan_features").select("plan_code,feature_code"),
    supabase.from("organization_subscriptions").select("plan_code,status,trial_started_on,trial_ends_on,version,updated_at").eq("organization_id", org).maybeSingle(),
    supabase.rpc("admin_organization_usage", { p_organization_id: org }),
  ]);
  const error = plans.error ?? features.error ?? links.error ?? subscription.error ?? usage.error;
  if (error) return adminError(error, "Lecture de l'offre");
  // deno-lint-ignore no-explicit-any
  const catalogue = (plans.data as any[]).map((p) => ({
    code: p.code, label: p.label, description: p.description, isProposal: p.is_proposal, isDefault: p.is_default,
    quotas: { hotels: p.max_hotels, users: p.max_users, historyMonths: p.history_months, monthlyImports: p.max_monthly_imports },
    features: p.all_features ? features.data.map((f: { code: string }) => f.code) : (links.data as Array<{ plan_code: string; feature_code: string }>).filter((l) => l.plan_code === p.code).map((l) => l.feature_code),
    price: null, priceNote: "À définir par FLOWTYM",
  }));
  const s = subscription.data;
  const today = ctx.now().toISOString().slice(0, 10);
  const trialDaysLeft = s?.status === "trialing" && s.trial_ends_on ? Math.round((Date.parse(s.trial_ends_on) - Date.parse(today)) / 86_400_000) : null;
  return ok({
    organizationId: org, plans: catalogue, features: features.data,
    subscription: { planCode: s?.plan_code ?? catalogue.find((p) => p.isDefault)?.code ?? null, status: s?.status ?? "active", isDefault: !s, trialStartedOn: s?.trial_started_on ?? null, trialEndsOn: s?.trial_ends_on ?? null, trialDaysLeft, version: s?.version ?? 0 },
    usage: usage.data,
    // Plafonds appliqués par la base : hôtels et utilisateurs. Les deux autres sont indicatifs.
    enforcedQuotas: ["hotels", "users"],
    billing: { status: "not_connected", message: "Aucun prestataire de paiement n'est connecté : ni facture, ni prélèvement, ni moyen de paiement enregistré." },
    source: "Comptages en base", nature: "observed", asOf: usage.data?.asOf ?? null,
  });
}
