/** Questions proposées à l'ouverture, d'après l'état actuel des données de l'hôtel. Pur. */
import { INTENTS } from "./assistantIntents.ts";
import { dayFr } from "./assistantText.ts";
import type { ToolOutput } from "./assistantTools.ts";

export type Suggestion = { question: string; why: string };
export function suggestQuestions(outputs: ToolOutput[], limit = 6): Suggestion[] {
  const facts = new Map(outputs.flatMap((o) => o.facts.map((f) => [f.id, f] as const))), v = (id: string) => facts.get(id)?.value ?? null, t = (id: string) => facts.get(id)?.text ?? "", at = (id: string) => dayFr(facts.get(id)?.from ?? "");
  const out: Suggestion[] = [], add = (question: string, why: string) => { if (!out.some((s) => s.question === question)) out.push({ question, why }); };
  if ((v("reco.moves") ?? 0) > 0) {
    add(INTENTS.decide.example, `${t("reco.moves")} changement(s) de prix en attente`);
    if (v("reco.top.1.delta") !== null) add(`Pourquoi ce prix le ${at("reco.top.1.delta")} ?`, "Plus fort écart proposé");
  }
  if ((v("groups.open") ?? 0) > 0) add(INTENTS.group.example, `${t("groups.open")} dossier(s) en cours`);
  if (v("position.low.1.occupancy") !== null) add(`Pourquoi l'occupation est faible le ${at("position.low.1.occupancy")} ?`, `${t("position.low.1.occupancy")} au carnet`);
  if ((v("pickup.d1") ?? 0) !== 0) add(INTENTS.changes.example, `${(v("pickup.d1") ?? 0) > 0 ? "+" : ""}${t("pickup.d1")} depuis hier`);
  if ((v("freshness.missing") ?? 0) > 0) add(INTENTS.missing_data.example, `${t("freshness.missing")} donnée(s) à compléter`);
  add(INTENTS.landing.example, "Réalisé, carnet et prévision"); add(INTENTS.competitors.example, "Relevés des concurrents"); add(INTENTS.forecast_reliability.example, "Erreur mesurée sur le passé"); add(INTENTS.freshness.example, "État des imports");
  return out.slice(0, limit);
}
