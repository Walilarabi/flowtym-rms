import { ko, type ModuleResult, type OrgContext } from "../types.ts";

/** Codes du catalogue public.saas_features. */
export type FeatureCode = "rate_calendar" | "recommendations" | "forecasting" | "events" | "compset" | "budgets" | "alerts" | "meetings"
  | "strategies" | "groups" | "portfolio" | "automation" | "assistant" | "connectors" | "integration_api";

/**
 * Garde d'offre : `const refused = await requireFeature(ctx, hotel.organization_id, "automation"); if (refused) return refused;`
 * L'offre par défaut ouvre tout. Migration absente = aucune restriction (l'offre n'est pas une mesure de sécurité).
 */
export async function requireFeature(ctx: Pick<OrgContext, "supabase">, organizationId: string, feature: FeatureCode): Promise<ModuleResult | null> {
  const { data, error } = await ctx.supabase.rpc("organization_has_feature", { p_organization_id: organizationId, p_feature: feature });
  if (error) return ["PGRST202", "42883"].includes(error.code ?? "") ? null : ko("Vérification de l'offre impossible", 400);
  return data === true ? null : ko("Fonction non comprise dans l'offre de votre organisation, ou abonnement suspendu.", 403, { code: "FEATURE_NOT_IN_PLAN", feature });
}
