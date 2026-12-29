/**
 * Garde-fous de l'automatisation : évaluation pure d'un changement de tarif proposé.
 * Principe : ce qui ne peut pas être vérifié bloque. `allow` exige que TOUTES les règles passent.
 */
import { calculateMedian, calculateVariationPct } from "./kpi.ts";
import { daysBetween } from "./demandForecast.ts";

export type Guardrails = {
  minRate: number; maxRate: number; maxChangePct: number; maxCumulative24hPct: number; minConfidence: number;
  maxChangesPer24h: number; maxDataAgeHours: number; anomalyDeviationPct: number; maxItemsPerRun: number; minLeadDays: number;
  lockedPeriods: Array<{ from: string; to: string; label: string }>;
  sensitiveDates: Array<{ date: string; label: string }>;
};
type NumericKey = { [K in keyof Guardrails]: Guardrails[K] extends number ? K : never }[keyof Guardrails];
export const GUARDRAIL_LIMITS: Record<NumericKey, { label: string; unit: string; min: number; max: number; default: number | null; help: string }> = {
  minRate: { label: "Tarif minimum", unit: "devise", min: 1, max: 99999, default: null, help: "Aucun tarif proposé en dessous." },
  maxRate: { label: "Tarif maximum", unit: "devise", min: 1, max: 99999, default: null, help: "Aucun tarif proposé au-dessus." },
  maxChangePct: { label: "Variation maximale par opération", unit: "%", min: 0.1, max: 50, default: 8, help: "En hausse comme en baisse, par rapport au tarif en place." },
  maxCumulative24hPct: { label: "Variation cumulée maximale sur 24 h", unit: "%", min: 0.1, max: 50, default: 12, help: "Écart maximal avec tout tarif en place durant les 24 heures écoulées." },
  minConfidence: { label: "Confiance minimale", unit: "sur 100", min: 0, max: 100, default: 75, help: "Score de confiance de la recommandation." },
  maxChangesPer24h: { label: "Changements maximum par nuit et par 24 h", unit: "changements", min: 1, max: 24, default: 2, help: "Par typologie, plan et nuit." },
  maxDataAgeHours: { label: "Âge maximal des données critiques", unit: "heures", min: 1, max: 168, default: 24, help: "Carnet, tarif en place et recommandation. Une donnée absente ou trop ancienne bloque toujours." },
  anomalyDeviationPct: { label: "Écart maximal aux nuits voisines", unit: "%", min: 10, max: 200, default: 40, help: "Détecte un prix aberrant par rapport au même jour de semaine à plus ou moins 4 semaines." },
  maxItemsPerRun: { label: "Volume maximum par exécution", unit: "tarifs", min: 1, max: 2000, default: 60, help: "Au-delà, les propositions suivantes sont bloquées." },
  minLeadDays: { label: "Délai minimum avant l'arrivée", unit: "jours", min: 0, max: 30, default: 1, help: "Les nuits plus proches restent à la main du revenue manager." },
};
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

export function defaultGuardrails(floor: number | null, ceiling: number | null): Partial<Guardrails> {
  const base = Object.fromEntries(Object.entries(GUARDRAIL_LIMITS).filter(([, s]) => s.default !== null).map(([k, s]) => [k, s.default]));
  return { ...base, ...(floor !== null ? { minRate: floor } : {}), ...(ceiling !== null ? { maxRate: ceiling } : {}), lockedPeriods: [], sensitiveDates: [] };
}
export function parseGuardrails(raw: unknown): { ok: true; value: Guardrails } | { ok: false; errors: string[] } {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, errors: string[] = [], out: Record<string, unknown> = {};
  for (const [k, s] of Object.entries(GUARDRAIL_LIMITS)) {
    const v = src[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < s.min || v > s.max) errors.push(`${s.label} : valeur entre ${s.min} et ${s.max} requise`);
    else out[k] = v;
  }
  if (typeof out.minRate === "number" && typeof out.maxRate === "number" && out.minRate >= out.maxRate) errors.push("Le tarif minimum doit être inférieur au tarif maximum");
  const text = (v: unknown) => typeof v === "string" ? v.trim().slice(0, 80) : "";
  const periods = Array.isArray(src.lockedPeriods) ? src.lockedPeriods : [], dates = Array.isArray(src.sensitiveDates) ? src.sensitiveDates : [];
  if (periods.length > 50 || dates.length > 100) errors.push("50 périodes verrouillées et 100 dates sensibles au maximum");
  out.lockedPeriods = periods.slice(0, 50).flatMap((p) => { if (!isDate(p?.from) || !isDate(p?.to) || p.from > p.to) { errors.push("Période verrouillée invalide"); return []; } return [{ from: p.from, to: p.to, label: text(p.label) }]; });
  out.sensitiveDates = dates.slice(0, 100).flatMap((d) => { if (!isDate(d?.date)) { errors.push("Date sensible invalide"); return []; } return [{ date: d.date, label: text(d.label) }]; });
  return errors.length ? { ok: false, errors } : { ok: true, value: out as Guardrails };
}

export type RateChange = { at: string; from: number; to: number };
export type ProposedChange = {
  stayDate: string; currency: string; hotelCurrency: string; currentRate: number | null; proposedRate: number | null;
  /** Tarif relu sur le canal juste avant d'écrire. */
  channelRate: number | null;
  /** Bornes propres au plan tarifaire, en plus de celles de l'hôtel. */
  planFloor: number | null; planCeiling: number | null;
  confidence: number | null; qualityStatus: string | null; occupancyPct: number | null;
  recommendationAt: string | null; reservationsAt: string | null; rateObservedAt: string | null;
  history: RateChange[];
  /** Tarifs en place des nuits voisines comparables. */
  neighbourRates: number[];
};
export type GuardrailContext = { now: string; today: string; emergencyStop: boolean; alreadyAccepted: number };
export type RuleCode = "emergency_stop" | "critical_data" | "freshness" | "consistency" | "bounds" | "max_change" | "cumulative_24h" | "confidence" | "locked_period"
  | "sensitive_date" | "lead_time" | "frequency" | "anomaly" | "volume";
export type RuleResult = { code: RuleCode; label: string; status: "pass" | "block"; detail: string };
export type GuardrailDecision = { allow: boolean; rules: RuleResult[] };

const fmt = (v: number, d = 2) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: d }).format(v);
const pos = (v: number | null): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
/** Tolérance d'arrondi binaire uniquement ; elle ne relâche pas une limite de façon visible. */
const EPS = 1e-9;

export function evaluateGuardrails(p: ProposedChange, g: Guardrails, ctx: GuardrailContext): GuardrailDecision {
  const rules: RuleResult[] = [];
  const add = (code: RuleCode, label: string, pass: boolean, detail: string) => rules.push({ code, label, status: pass ? "pass" : "block", detail });
  const now = Date.parse(ctx.now), cur = p.currentRate, next = p.proposedRate, valid = pos(cur) && pos(next);
  add("emergency_stop", "Arrêt d'urgence", !ctx.emergencyStop, ctx.emergencyStop ? "Arrêt d'urgence enclenché" : "Aucun arrêt en cours");

  const sources: Array<[string, string | null]> = [["carnet", p.reservationsAt], ["tarif en place", p.rateObservedAt], ["recommandation", p.recommendationAt]];
  const absent = [...(pos(cur) ? [] : ["tarif actuel"]), ...(pos(next) ? [] : ["tarif proposé"]), ...(pos(p.channelRate) ? [] : ["tarif du canal"]),
    ...sources.filter(([, at]) => !at || !Number.isFinite(Date.parse(at))).map(([l]) => `date : ${l}`)];
  add("critical_data", "Données critiques présentes", !absent.length && Number.isFinite(now), absent.length ? `Manquant : ${absent.join(", ")}` : "Carnet, tarifs et recommandation présents");
  // Une date future est une horloge fausse : traitée comme non fiable.
  const old = sources.filter(([, at]) => { const age = at ? (now - Date.parse(at)) / 3_600_000 : NaN; return !(age >= -0.1 && age <= g.maxDataAgeHours); }).map(([l]) => l);
  add("freshness", "Fraîcheur des données", !old.length, old.length ? `Trop ancien, futur ou inconnu : ${old.join(", ")} (limite ${fmt(g.maxDataAgeHours)} h)` : `Toutes les sources ont moins de ${fmt(g.maxDataAgeHours)} h`);
  const issues = [...(p.qualityStatus === "valid" ? [] : [`qualité « ${p.qualityStatus ?? "inconnue"} »`]), ...(p.currency === p.hotelCurrency ? [] : [`devise ${p.currency}`]),
    ...(p.occupancyPct !== null && (p.occupancyPct < 0 || p.occupancyPct > 100) ? [`occupation ${fmt(p.occupancyPct)} %`] : []),
    ...(pos(cur) && pos(p.channelRate) && Math.abs(cur - p.channelRate) > 0.005 ? [`le canal affiche ${fmt(p.channelRate)} et non ${fmt(cur)}`] : [])];
  add("consistency", "Cohérence des données", !issues.length, issues.length ? `Incohérence : ${issues.join(", ")}` : "Tarif du canal identique à celui vu par le moteur");

  const low = Math.max(g.minRate, p.planFloor ?? 0), high = Math.min(g.maxRate, p.planCeiling ?? Infinity);
  add("bounds", "Tarif minimum et maximum", pos(next) && next >= low && next <= high, pos(next) ? `${fmt(next)} pour une plage ${fmt(low)} à ${fmt(high)}` : "Tarif proposé inconnu");
  const change = valid ? Math.abs(calculateVariationPct(next, cur) as number) : null;
  add("max_change", "Variation par opération", change !== null && change <= g.maxChangePct + EPS, change === null ? "Non calculable" : `${fmt(change)} % pour ${fmt(g.maxChangePct)} % autorisés`);

  // Cumul : l'écart est contrôlé avec CHAQUE tarif en place pendant les 24 h, pas seulement le premier.
  const recent = p.history.filter((h) => now - Date.parse(h.at) < 86_400_000);
  const broken = p.history.some((h) => !Number.isFinite(Date.parse(h.at)) || Date.parse(h.at) > now + 60_000 || !pos(h.from) || !pos(h.to));
  const inForce = pos(cur) ? [cur, ...recent.flatMap((h) => [h.from, h.to])] : [];
  const cumulative = pos(next) && inForce.length && !broken ? Math.max(...inForce.map((r) => Math.abs(calculateVariationPct(next, r) ?? Infinity))) : null;
  add("cumulative_24h", "Variation cumulée sur 24 h", cumulative !== null && cumulative <= g.maxCumulative24hPct + EPS, cumulative === null ? "Non calculable" : `${fmt(cumulative)} % pour ${fmt(g.maxCumulative24hPct)} % autorisés`);
  add("frequency", "Fréquence des changements", !broken && recent.length < g.maxChangesPer24h, `${recent.length} changement(s) sur 24 h, maximum ${fmt(g.maxChangesPer24h)}`);
  add("confidence", "Confiance minimale", p.confidence !== null && p.confidence >= g.minConfidence, p.confidence === null ? "Confiance inconnue" : `${fmt(p.confidence)} pour ${fmt(g.minConfidence)} requis`);

  const lock = g.lockedPeriods.find((l) => p.stayDate >= l.from && p.stayDate <= l.to), sensitive = g.sensitiveDates.find((d) => d.date === p.stayDate);
  add("locked_period", "Période verrouillée", !lock, lock ? `Verrouillée${lock.label ? ` : ${lock.label}` : ""}` : "Aucun verrou");
  add("sensitive_date", "Date sensible", !sensitive, sensitive ? `Décision humaine exigée${sensitive.label ? ` : ${sensitive.label}` : ""}` : "Date non sensible");
  const lead = daysBetween(ctx.today, p.stayDate);
  add("lead_time", "Délai avant l'arrivée", lead >= Math.max(0, g.minLeadDays), `${lead} jour(s), minimum ${fmt(g.minLeadDays)}`);

  const neighbours = p.neighbourRates.filter(pos), median = neighbours.length >= 4 ? calculateMedian(neighbours) : null;
  const deviation = pos(next) && median !== null ? Math.abs(calculateVariationPct(next, median) as number) : null;
  add("anomaly", "Prix aberrant", deviation !== null && deviation <= g.anomalyDeviationPct, deviation === null ? `Moins de 4 nuits comparables (${neighbours.length})` : `${fmt(deviation)} % d'écart à la médiane des nuits voisines (${fmt(median as number)}), maximum ${fmt(g.anomalyDeviationPct)} %`);
  add("volume", "Volume par exécution", ctx.alreadyAccepted < g.maxItemsPerRun, `${ctx.alreadyAccepted} déjà retenu(s), maximum ${fmt(g.maxItemsPerRun)}`);
  return { allow: rules.every((r) => r.status === "pass"), rules };
}
