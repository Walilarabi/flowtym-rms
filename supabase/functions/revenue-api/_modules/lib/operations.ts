/** Aides communes aux modules Alertes, Revenue Meeting et Automatisation. */
import { readAllPages, truncatedReadMessage } from "../../_shared/pagedRead.ts";
import { dbError, ko, type HotelContext, type ModuleResult } from "../types.ts";

export class LoadError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

// deno-lint-ignore no-explicit-any
export async function readRows(label: string, build: () => any, maxRows = 60_000): Promise<any[]> {
  const r = await readAllPages(build, { maxRows });
  if (r.status === "truncated") throw new LoadError(truncatedReadMessage(label, maxRows), 413);
  if (r.status === "error") throw new LoadError(`Lecture impossible : ${label}`);
  return r.rows;
}

export function rpcError(error: { code?: string; message?: string } | null, action: string): ModuleResult {
  const m = error?.message ?? "";
  if (m.includes("VERSION_CONFLICT")) return ko("Ces données ont changé entre-temps. Rechargez puis recommencez.", 409, { code: "VERSION_CONFLICT" });
  if (m.includes("NOT_FOUND") || error?.code === "P0002") return ko("Élément introuvable pour cet hôtel", 404);
  if (error?.code === "23514" || error?.code === "22P02" || error?.code === "22007" || error?.code === "22008") return ko("Une valeur saisie est invalide", 400);
  return dbError(error, action);
}

/** Nom et rôle des personnes ayant accès à l'hôtel (jamais l'e-mail). */
export async function loadTeam(ctx: Pick<HotelContext, "supabase" | "hotel">): Promise<Array<{ id: string; name: string; role: string }>> {
  const { data } = await ctx.supabase.rpc("list_hotel_team", { p_hotel_id: ctx.hotel.id });
  return (data ?? []).map((u: { id: string; full_name: string; role: string }) => ({ id: u.id, name: u.full_name, role: u.role }));
}
export const nameOf = (team: Array<{ id: string; name: string }>, id: string | null | undefined): string | null =>
  id ? team.find((t) => t.id === id)?.name ?? "Utilisateur sans accès actuel" : null;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const text = (v: unknown, max: number): string | null => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
// deno-lint-ignore no-explicit-any
export async function body(ctx: Pick<HotelContext, "readJson">): Promise<Record<string, any>> {
  try { const b = await ctx.readJson(); return b && typeof b === "object" && !Array.isArray(b) ? b : {}; } catch { return {}; }
}
