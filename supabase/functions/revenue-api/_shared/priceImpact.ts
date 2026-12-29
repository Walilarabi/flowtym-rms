/**
 * Impact estimé d'un changement de tarif sur une nuit. Pur et déterministe.
 *
 * Seule la demande RESTANT à venir réagit au prix : les chambres déjà réservées ont leur prix.
 *   chambres(p) = min(chambres restantes, demande restante × (p / prix actuel) ^ élasticité)
 * Le résultat est une HYPOTHÈSE tant que l'élasticité n'est pas mesurée sur l'hôtel : jamais un
 * gain annoncé. Documentation : docs/PRICING_ENGINE.md §4.
 */
export type ElasticityRange = {
  /** Clientèle peu sensible (la plus proche de 0), centrale, très sensible. Toujours ≤ 0. */
  low: number; central: number; high: number;
  basis: "measured" | "hypothesis";
  source: string;
};
export const DEFAULT_ELASTICITY: ElasticityRange = {
  low: -0.6, central: -1.2, high: -2, basis: "hypothesis", source: "Hypothèse de départ FLOWTYM, non mesurée sur cet hôtel",
};
export type Economics = {
  /** null = inconnu : revenu net et contribution sont alors indisponibles, jamais supposés nuls. */
  commissionPct: number | null; variableCostPerRoom: number | null; ancillaryPerRoom: number | null;
};
export type Range = { low: number; central: number; high: number };
export type ImpactContext = {
  currentRate: number;
  /** Chambres encore vendables cette nuit (typologie ou hôtel). */
  roomsLeft: number;
  /** Demande restant à venir au tarif actuel, sans limite de capacité. */
  residualDemand: Range;
  elasticity: ElasticityRange;
  economics: Economics;
};
export type Outcome = { rooms: number; revenue: number; totalRevenue: number; netRevenue: number | null; contribution: number | null };
export type Metric = "rooms" | "revenue" | "totalRevenue" | "netRevenue" | "contribution";
export type ImpactEstimate = {
  nature: "hypothesis";
  current: Outcome; proposed: Outcome;
  /** Écarts proposé − actuel. low/high : extrêmes des 9 combinaisons demande × élasticité. */
  delta: Record<"rooms" | "revenue", Range> & Record<"netRevenue" | "contribution", Range | null>;
  capacityBinds: boolean;
  elasticity: ElasticityRange;
  hypotheses: string[];
};

const r2 = (n: number) => Math.round(n * 100) / 100 + 0;
const fr = (n: number) => String(r2(n)).replace(".", ",").replace("-", "−");
export const SCENARIOS = ["low", "central", "high"] as const;

export function outcomeAt(ctx: ImpactContext, price: number, demand: number, elasticity: number): Outcome {
  const wanted = Math.max(0, demand) * Math.pow(price / ctx.currentRate, elasticity);
  const rooms = Math.min(Math.max(0, ctx.roomsLeft), wanted);
  const { commissionPct: c, variableCostPerRoom: v, ancillaryPerRoom: a } = ctx.economics;
  const revenue = rooms * price;
  const netRevenue = c === null ? null : revenue * (1 - c / 100);
  return {
    rooms, revenue, totalRevenue: revenue + rooms * (a ?? 0), netRevenue,
    contribution: netRevenue === null || v === null ? null : netRevenue - rooms * v,
  };
}

export function estimateImpact(ctx: ImpactContext, proposedRate: number): ImpactEstimate {
  if (!(ctx.currentRate > 0) || !(proposedRate > 0)) throw new Error("Tarifs strictement positifs requis");
  const { elasticity: e, residualDemand: d } = ctx;
  const before = outcomeAt(ctx, ctx.currentRate, d.central, e.central), after = outcomeAt(ctx, proposedRate, d.central, e.central);
  const spread = (m: Metric): Range | null => {
    if (before[m] === null) return null;
    const all = SCENARIOS.flatMap((x) => SCENARIOS.map((y) =>
      (outcomeAt(ctx, proposedRate, d[x], e[y])[m] as number) - (outcomeAt(ctx, ctx.currentRate, d[x], e[y])[m] as number)));
    return { low: r2(Math.min(...all)), central: r2((after[m] as number) - (before[m] as number)), high: r2(Math.max(...all)) };
  };
  const { commissionPct, variableCostPerRoom } = ctx.economics;
  const show = (o: Outcome): Outcome => ({
    rooms: r2(o.rooms), revenue: r2(o.revenue), totalRevenue: r2(o.totalRevenue),
    netRevenue: o.netRevenue === null ? null : r2(o.netRevenue), contribution: o.contribution === null ? null : r2(o.contribution),
  });
  return {
    nature: "hypothesis", current: show(before), proposed: show(after),
    delta: { rooms: spread("rooms") as Range, revenue: spread("revenue") as Range, netRevenue: spread("netRevenue"), contribution: spread("contribution") },
    capacityBinds: after.rooms >= ctx.roomsLeft - 1e-9,
    elasticity: e,
    hypotheses: [
      `Élasticité prix ${fr(e.low)} / ${fr(e.central)} / ${fr(e.high)} (${e.basis === "measured" ? "mesurée" : "hypothèse"}) : ${e.source}.`,
      `Demande restant à venir : ${fr(d.central)} chambre(s) (de ${fr(d.low)} à ${fr(d.high)}), au plus ${fr(ctx.roomsLeft)} vendable(s).`,
      "Chaque chambre restante est comptée au tarif affiché ; les réservations déjà prises ne changent pas.",
      commissionPct === null ? "Commission inconnue : revenu net indisponible." : `Commission ${fr(commissionPct)} % sur chaque nouvelle vente.`,
      ...(variableCostPerRoom === null ? [] : [`Coût variable ${fr(variableCostPerRoom)} par chambre occupée.`]),
    ],
  };
}

/**
 * Part d'une typologie dans la demande restant à venir de l'hôtel : au prorata des chambres
 * encore libres (hypothèse de répartition, faute de prévision par typologie).
 */
export function residualForRoomType(input: {
  capacity: number; booked: number; unconstrained: number | null; p10: number | null; p50: number | null; p90: number | null;
  roomTypeRooms: number | null; roomTypeLeft: number | null;
}): { roomsLeft: number; residualDemand: Range } | null {
  const { capacity, booked, unconstrained: u, p10, p50, p90, roomTypeRooms } = input;
  if (u === null || p10 === null || p50 === null || p90 === null || !(capacity > 0) || roomTypeRooms === null || roomTypeRooms <= 0) return null;
  const hotelLeft = Math.max(0, capacity - booked);
  const roomsLeft = Math.max(0, input.roomTypeLeft ?? hotelLeft * roomTypeRooms / capacity);
  const share = hotelLeft > 0 ? Math.min(1, roomsLeft / hotelLeft) : Math.min(1, roomTypeRooms / capacity);
  const rest = (demand: number) => Math.max(0, demand - booked) * share;
  return { roomsLeft, residualDemand: { low: rest(u - (p50 - p10)), central: rest(u), high: rest(u + (p90 - p50)) } };
}
