/** Socle des outils de l'assistant : lecture des modules en place, partage des lectures, fabrication des faits. */
import { factBuilder, type Fact, type Missing, type Proposal, type Quote, type ToolOutput } from "../../_shared/assistantTools.ts";
import { untrusted } from "../../_shared/assistantText.ts";
import type { HotelContext, HotelModule, ModuleResult } from "../types.ts";
import { LoadError } from "./operations.ts";

// deno-lint-ignore no-explicit-any
export type Json = any;
export type ToolInput = { from: string; to: string; year?: number; month?: number; date?: string; room_type?: string; since_days?: number };
export type ToolParts = { period?: { from: string; to: string } | null; facts: Fact[]; rows: ToolOutput["rows"]; quotes?: Quote[]; unavailable?: Missing[]; tabs: string[]; proposals?: Proposal[] };
export type Run = { ctx: HotelContext; input: ToolInput; today: string; cache: ToolCache };
export type Executor = (run: Run) => Promise<ToolParts>;
/** Lectures partagées entre les outils d'une même réponse. */
export type ToolCache = Map<string, Promise<unknown>>;
export const shared = <T>(cache: ToolCache, key: string, load: () => Promise<T>): Promise<T> => {
  let p = cache.get(key) as Promise<T> | undefined;
  if (!p) { p = load(); cache.set(key, p); }
  return p;
};
export const fail = (r: ModuleResult): never => { throw new LoadError(String(r.body.error ?? "Lecture impossible"), r.status); };
/** Appelle la route GET d'un module déjà intégré, avec les droits de l'utilisateur. */
export async function moduleGet(run: Run, name: string, module: HotelModule, path: string, params: Record<string, string> = {}): Promise<Json> {
  const searchParams = new URLSearchParams(params);
  return await shared(run.cache, `${name}/${path}?${searchParams}`, async () => {
    const r = await module({ ...run.ctx, method: "GET", path, searchParams });
    if (!r) throw new LoadError(`Route indisponible : ${name}`, 404);
    return r.status >= 400 ? fail(r) : r.body;
  });
}
export const facts = (run: Run, d: { source?: string | null; as_of?: string | null; from?: string | null; to?: string | null; tab: string; nature?: Fact["nature"] }) =>
  factBuilder(run.ctx.hotel.currency, run.ctx.hotel.timezone, { nature: d.nature ?? "observed", source: d.source ?? null, as_of: d.as_of ?? null, from: d.from ?? null, to: d.to ?? null, tab: d.tab });
export const quote = (id: string, value: unknown, origin: Quote["origin"] = "engine", max = 300): Quote => ({ id, text: untrusted(value, max), origin });
export const missingOf = (list: Json[] | undefined): Missing[] => (list ?? []).map((u) => ({ field: untrusted(u.field ?? u.rule ?? u.label ?? "donnée"), reason: untrusted(u.reason, 500) }));
export const reservationLabel = (source: string | null) => source ? `Carnet importé (${source})` : null;
export const NO_EXPORT = "Aucun export du carnet observé à la date de comparaison", NO_LY = "Aucune nuit comparable en N-1";
