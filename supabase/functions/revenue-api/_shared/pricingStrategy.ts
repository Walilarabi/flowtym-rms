/**
 * Stratégies tarifaires : un objectif, des réglages et des garde-fous appliqués AU moteur unique
 * (pricingEngine.ts). Ce module ne lit aucun signal et ne fabrique aucun tarif de son côté : il
 * resserre les bornes, dose l'amplitude, puis choisit dans une échelle bornée autour de la
 * proposition du moteur. Pur et déterministe. Documentation : docs/PRICING_ENGINE.md.
 */
import { outcomeAt, SCENARIOS, type ImpactContext, type Metric } from "./priceImpact.ts";

export const STRATEGY_KINDS = ["revenue_max", "revpar", "net_revenue", "occupancy", "profit", "prudent", "balanced", "dynamic", "custom"] as const;
export type StrategyKind = typeof STRATEGY_KINDS[number];
export type Objective = "engine" | "total_revenue" | "revpar" | "net_revenue" | "occupancy" | "profit";
export type Rounding = "cent" | "euro" | "five";
export type StrategyParams = {
  objective: Objective;
  /** Multiplie les amplitudes paramétrées du moteur (faible, élevé, exceptionnel). */
  intensity: number;
  /** Garde-fous : ils ne peuvent que resserrer ceux de l'hôtel. */
  maxChangePct: number | null; floor: number | null; ceiling: number | null;
  /** Échelle de prix évaluée de part et d'autre de la proposition du moteur. */
  ladderPct: number; ladderStepPct: number;
  rounding: Rounding;
  /** no_regret : ne pas faire moins bien que le moteur dans AUCUN scénario d'élasticité. */
  robustness: "no_regret" | "central";
};
const BASE: StrategyParams = { objective: "engine", intensity: 1, maxChangePct: null, floor: null, ceiling: null, ladderPct: 10, ladderStepPct: 2.5, rounding: "cent", robustness: "no_regret" };
export const STRATEGY_CATALOG: Record<StrategyKind, { label: string; description: string; params: StrategyParams }> = {
  revenue_max: { label: "Revenu maximal", description: "Cherche le plus grand revenu total de la nuit : hébergement et dépenses annexes mesurées.", params: { ...BASE, objective: "total_revenue" } },
  revpar: { label: "RevPAR", description: "Cherche le plus grand revenu hébergement par chambre disponible.", params: { ...BASE, objective: "revpar" } },
  net_revenue: { label: "Revenu net", description: "Cherche le plus grand revenu hébergement après commissions.", params: { ...BASE, objective: "net_revenue" } },
  occupancy: { label: "Occupation sous contrainte de prix", description: "Remplit davantage sans jamais passer sous le tarif minimal fixé.", params: { ...BASE, objective: "occupancy" } },
  profit: { label: "Rentabilité", description: "Cherche la plus grande contribution : revenu net moins coût variable par chambre occupée.", params: { ...BASE, objective: "profit" } },
  prudent: { label: "Prudent", description: "Suit le moteur avec des mouvements réduits de moitié, 5 % au plus par jour.", params: { ...BASE, intensity: 0.5, maxChangePct: 5 } },
  balanced: { label: "Équilibré", description: "Suit le moteur avec les amplitudes paramétrées de l'hôtel.", params: BASE },
  dynamic: { label: "Dynamique", description: "Suit le moteur avec des mouvements augmentés de moitié, dans la limite de l'hôtel.", params: { ...BASE, intensity: 1.5 } },
  custom: { label: "Personnalisé", description: "Objectif, amplitude et garde-fous choisis par le revenue manager.", params: BASE },
};
export const OBJECTIVE_LABELS: Record<Objective, string> = {
  engine: "Suivre le moteur", total_revenue: "Revenu total", revpar: "RevPAR", net_revenue: "Revenu net de commission", occupancy: "Occupation", profit: "Contribution",
};
const METRIC: Record<Exclude<Objective, "engine">, Metric> = { total_revenue: "totalRevenue", revpar: "revenue", net_revenue: "netRevenue", occupancy: "rooms", profit: "contribution" };

/** Valide les réglages saisis et complète avec ceux du modèle. Clé inconnue ou valeur hors bornes : refus. */
export function parseStrategyParams(kind: unknown, raw: unknown): { ok: true; params: StrategyParams } | { ok: false; error: string } {
  if (typeof kind !== "string" || !(STRATEGY_KINDS as readonly string[]).includes(kind)) return { ok: false, error: "Type de stratégie inconnu" };
  const src = (raw ?? {}) as Record<string, unknown>;
  if (typeof src !== "object" || Array.isArray(src)) return { ok: false, error: "Réglages de stratégie invalides" };
  const base = STRATEGY_CATALOG[kind as StrategyKind].params;
  const unknown = Object.keys(src).filter((k) => !(k in base));
  if (unknown.length) return { ok: false, error: `Réglage inconnu : ${unknown.join(", ")}` };
  const p: StrategyParams = { ...base };
  if (src.objective !== undefined && src.objective !== p.objective) {
    if (kind !== "custom") return { ok: false, error: "Seule une stratégie personnalisée change d'objectif" };
    if (typeof src.objective !== "string" || !(src.objective in OBJECTIVE_LABELS)) return { ok: false, error: "Objectif inconnu" };
    p.objective = src.objective as Objective;
  }
  const numeric: Array<["intensity" | "maxChangePct" | "floor" | "ceiling" | "ladderPct" | "ladderStepPct", number, number, string, boolean]> = [
    ["intensity", 0, 2, "Amplitude", false], ["maxChangePct", 0.5, 100, "Variation maximale", true], ["floor", 1, 99999, "Tarif minimal", true],
    ["ceiling", 1, 99999, "Tarif maximal", true], ["ladderPct", 0, 20, "Largeur de l'échelle", false], ["ladderStepPct", 0.5, 10, "Pas de l'échelle", false],
  ];
  for (const [key, min, max, label, nullable] of numeric) {
    const v = src[key];
    if (v === undefined) continue;
    if (v === null && nullable) { (p[key] as number | null) = null; continue; }
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) return { ok: false, error: `${label} : valeur attendue entre ${min} et ${max}` };
    (p[key] as number) = v;
  }
  if (src.rounding !== undefined) {
    if (!["cent", "euro", "five"].includes(src.rounding as string)) return { ok: false, error: "Arrondi inconnu" };
    p.rounding = src.rounding as Rounding;
  }
  if (src.robustness !== undefined) {
    if (!["no_regret", "central"].includes(src.robustness as string)) return { ok: false, error: "Règle de décision inconnue" };
    p.robustness = src.robustness as StrategyParams["robustness"];
  }
  if (p.floor !== null && p.ceiling !== null && p.floor > p.ceiling) return { ok: false, error: "Tarif minimal supérieur au tarif maximal" };
  if (p.objective === "occupancy" && p.floor === null) return { ok: false, error: "La stratégie Occupation exige un tarif minimal" };
  return { ok: true, params: p };
}

// ------------------------------------------------------------------ affectation

export type StrategyDefinition = { id: string; name: string; kind: StrategyKind; version: number; params: StrategyParams };
export type StrategyAssignment = {
  id: string; strategyId: string; roomTypeId: string | null; dateFrom: string | null; dateTo: string | null;
  /** 0 = dimanche … 6 = samedi ; null = tous. */
  weekdays: number[] | null; priority: number; createdAt: string;
};
export type EffectiveStrategy = StrategyDefinition & { assignmentId: string | null; reason: string; overridden: Array<{ assignmentId: string; strategyId: string }> };

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const span = (a: StrategyAssignment) => a.dateFrom === null ? Infinity : Date.parse(a.dateTo as string) - Date.parse(a.dateFrom);
const specificity = (a: StrategyAssignment) => (a.roomTypeId ? 4 : 0) + (a.dateFrom ? 2 : 0) + (a.weekdays ? 1 : 0);
export const assignmentApplies = (a: StrategyAssignment, date: string, roomTypeId: string) =>
  (a.roomTypeId === null || a.roomTypeId === roomTypeId) && (a.dateFrom === null || (a.dateFrom <= date && date <= (a.dateTo as string))) &&
  (a.weekdays === null || a.weekdays.includes(weekday(date)));

/**
 * Chevauchement : la priorité la plus haute gagne ; à égalité la plus précise (typologie, puis
 * dates, puis jours), puis la période la plus courte, puis la plus récente. Ordre total : un seul gagnant.
 */
const compare = (a: StrategyAssignment, b: StrategyAssignment) =>
  b.priority - a.priority || specificity(b) - specificity(a) || (span(a) === span(b) ? 0 : span(a) - span(b)) ||
  b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);

export function resolveStrategy(assignments: StrategyAssignment[], strategies: StrategyDefinition[], date: string, roomTypeId: string): EffectiveStrategy | null {
  const byId = new Map(strategies.map((s) => [s.id, s]));
  const matching = assignments.filter((a) => byId.has(a.strategyId) && assignmentApplies(a, date, roomTypeId)).sort(compare);
  if (!matching.length) return null;
  const [win, ...rest] = matching;
  const second = rest[0];
  const reason = !second ? "seule affectation applicable"
    : win.priority !== second.priority ? `priorité ${win.priority} contre ${second.priority}`
    : specificity(win) !== specificity(second) ? "affectation plus précise à priorité égale"
    : span(win) !== span(second) ? "période plus courte à priorité égale" : "affectation la plus récente à égalité";
  return { ...(byId.get(win.strategyId) as StrategyDefinition), assignmentId: win.id, reason, overridden: rest.map((a) => ({ assignmentId: a.id, strategyId: a.strategyId })) };
}

/** Deux affectations de même priorité et même précision qui se croisent : seul l'ordre de création tranche, à signaler. */
export function ambiguousOverlaps(assignments: StrategyAssignment[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  assignments.forEach((a, i) => assignments.slice(i + 1).forEach((b) => {
    if (a.strategyId === b.strategyId || a.priority !== b.priority || specificity(a) !== specificity(b) || span(a) !== span(b) || a.roomTypeId !== b.roomTypeId) return;
    const from = a.dateFrom && b.dateFrom ? (a.dateFrom > b.dateFrom ? a.dateFrom : b.dateFrom) : null;
    const to = a.dateTo && b.dateTo ? (a.dateTo < b.dateTo ? a.dateTo : b.dateTo) : null;
    if (from && to && from > to) return;
    if (a.weekdays && b.weekdays && !a.weekdays.some((d) => b.weekdays!.includes(d))) return;
    out.push([a.id, b.id]);
  }));
  return out;
}

// ------------------------------------------------------------------ choix du prix

const STEP: Record<Rounding, number> = { cent: 0.01, euro: 1, five: 5 };
const cents = (n: number) => Math.round(n * 100) / 100;
/** Arrondit SANS sortir de [lower, upper] : le plancher et le plafond sont revérifiés après l'arrondi. */
export function roundWithin(value: number, lower: number, upper: number, rule: Rounding): number {
  const lo = Math.ceil(lower * 100 - 1e-6) / 100, hi = Math.floor(upper * 100 + 1e-6) / 100;
  const step = STEP[rule], n = Math.min(hi, Math.max(lo, value));
  const inside = (x: number) => x >= lo - 1e-9 && x <= hi + 1e-9;
  const multiples = [Math.round(n / step) * step, Math.floor(hi / step + 1e-9) * step, Math.ceil(lo / step - 1e-9) * step].map(cents).filter(inside);
  return multiples.length ? multiples.reduce((best, x) => Math.abs(x - n) < Math.abs(best - n) ? x : best) : cents(n);
}

export type Candidate = { price: number; low: number; central: number; high: number; rejected: string | null };
export type StrategyChoice = {
  price: number;
  /** Proposition du moteur sous les garde-fous de la stratégie, avant choix par objectif. */
  basePrice: number;
  objective: Objective; evaluated: boolean; candidates: Candidate[]; constraints: string[]; explanation: string;
};
export type ChoiceInput = {
  current: number; base: number;
  /** Bornes finales : plancher, plafond, variation maximale et variation sur 24 h. */
  lower: number; upper: number;
  cutAllowed: boolean; params: StrategyParams; impact: ImpactContext | null; currency: string;
};

/** En dessous, l'effet estimé d'un prix est négligeable : baisser ou monter ne serait étayé par rien. */
export const MIN_RESIDUAL_DEMAND = 0.5;

export function chooseStrategyPrice(input: ChoiceInput): StrategyChoice {
  const { current, base, params, impact } = input;
  const constraints: string[] = [];
  // L'objectif module l'amplitude, il ne contredit jamais le sens donné par les signaux du moteur.
  let lower = input.lower, upper = input.upper;
  if (base > current) { lower = Math.max(lower, current); constraints.push("Le moteur demande une hausse : aucune baisse envisagée."); }
  if (base < current) { upper = Math.min(upper, current); constraints.push("Le moteur demande une baisse : aucune hausse envisagée."); }
  if (base === current && !input.cutAllowed) { lower = Math.max(lower, current); constraints.push("Tarif déjà sous le marché : aucune baisse envisagée."); }
  const round = (v: number) => Math.abs(v - current) < 0.005 ? current : params.rounding === "cent" && v === base ? base : roundWithin(v, lower, upper, params.rounding);
  const basePrice = round(base);
  const stay = (explanation: string): StrategyChoice => ({ price: basePrice, basePrice, objective: params.objective, evaluated: false, candidates: [], constraints, explanation });
  if (params.objective === "engine") return stay("Objectif : suivre le moteur, dans les garde-fous de la stratégie.");
  if (!impact) return stay("Objectif non évalué : prévision de demande indisponible pour cette nuit. Proposition du moteur conservée.");
  const metric = METRIC[params.objective];
  const demand = impact.residualDemand.central;
  const scores = (price: number) => SCENARIOS.map((s) => outcomeAt(impact, price, demand, impact.elasticity[s])[metric]);
  if (scores(basePrice).some((v) => v === null)) {
    return stay(metric === "contribution" ? "Objectif non évalué : commission ou coût variable non renseigné. Proposition du moteur conservée." : "Objectif non évalué : commission inconnue. Proposition du moteur conservée.");
  }
  if (impact.roomsLeft <= 0) return stay("Aucune chambre restant à vendre : le prix ne change rien au résultat estimé.");
  if (demand < MIN_RESIDUAL_DEMAND) return stay("Demande restant à venir quasi nulle selon la prévision : aucun gain estimable à s'écarter du moteur.");
  const steps = Math.floor(params.ladderPct / params.ladderStepPct + 1e-9);
  const prices = new Set<number>([basePrice]);
  for (let i = -steps; i <= steps; i++) prices.add(round(base * (1 + i * params.ladderStepPct / 100)));
  const ref = scores(basePrice) as number[];
  const eps = (v: number) => 1e-6 * Math.max(1, Math.abs(v));
  const candidates = [...prices].sort((a, b) => a - b).map((price): Candidate => {
    const [low, central, high] = scores(price) as number[];
    const worse = [low, central, high].map((v, i) => v < ref[i] - eps(ref[i]));
    const rejected = params.robustness === "no_regret" && worse.some(Boolean)
      ? `moins bon que le moteur si la clientèle est ${worse[2] ? "très" : worse[1] ? "moyennement" : "peu"} sensible au prix` : null;
    return { price, low, central, high, rejected };
  });
  // Meilleur résultat central ; à égalité, pour l'occupation le revenu départage ; puis le plus proche du moteur.
  const revenue = (p: number) => outcomeAt(impact, p, demand, impact.elasticity.central).revenue;
  let best = candidates.find((c) => c.price === basePrice) as Candidate;
  for (const c of candidates) {
    if (c.rejected) continue;
    const gain = c.central - best.central;
    if (gain > eps(best.central)) best = c;
    else if (Math.abs(gain) <= eps(best.central)) {
      const extra = params.objective === "occupancy" ? revenue(c.price) - revenue(best.price) : 0;
      if (extra > eps(revenue(best.price)) || (Math.abs(extra) <= eps(revenue(best.price)) && Math.abs(c.price - basePrice) < Math.abs(best.price - basePrice))) best = c;
    }
  }
  const label = OBJECTIVE_LABELS[params.objective].toLowerCase();
  const measured = impact.elasticity.basis === "measured" ? "mesurée" : "supposée";
  const explanation = best.price === basePrice
    ? `Objectif ${label} : parmi ${candidates.length} prix étudiés, aucun ne fait mieux que le moteur${params.robustness === "no_regret" ? " sans risque de faire moins bien" : ""} (élasticité ${measured}).`
    : `Objectif ${label} : ${best.price} ${input.currency} au lieu de ${basePrice} ${input.currency} proposés par le moteur, meilleur résultat central parmi ${candidates.length} prix étudiés` +
      `${params.robustness === "no_regret" ? " et jamais moins bon dans les trois scénarios d'élasticité" : ""} (élasticité ${measured}).`;
  return { price: best.price, basePrice, objective: params.objective, evaluated: true, candidates, constraints, explanation };
}
