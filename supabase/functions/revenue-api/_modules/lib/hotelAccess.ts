import type { ModuleProfile } from "../types.ts";

/**
 * Profil à utiliser sur les routes d'UN hôtel. Un profil gm ou analyst rattaché comme
 * « revenue_manager » à cet hôtel y vaut revenue manager ; ailleurs il garde son rôle.
 * Simple reflet de flowtym_private.can_manage_hotel (la RLS reste l'autorité) : évite que les
 * contrôles de confort sur profile.role refusent ce que la base autorise.
 */
// deno-lint-ignore no-explicit-any
export async function profileForHotel<P extends ModuleProfile>(supabase: any, profile: P, hotelId: string): Promise<P> {
  if (profile.role !== "gm" && profile.role !== "analyst") return profile;
  const { data, error } = await supabase.rpc("my_hotel_access", { p_hotel_id: hotelId });
  return !error && data?.canManage === true ? { ...profile, role: "revenue_manager" } : profile;
}
