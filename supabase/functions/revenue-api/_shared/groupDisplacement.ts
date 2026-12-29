/**
 * Analyse de déplacement d'un groupe. Pur : aucune lecture, aucune horloge.
 *
 * Principe : le coût d'un groupe est la contribution nette des clients individuels qu'il
 * empêche de vendre, nuit par nuit, pas leur chiffre d'affaires. Deux cas sont toujours
 * calculés : central (demande médiane) et prudent (demande haute). La sortie est une
 * proposition ; la décision est humaine. Méthode : docs/GROUPS_DISPLACEMENT.md.
 */
import { calculateAdr, safeDivide } from "./kpi.ts";
import { shiftDate, type ForecastNight } from "./demandForecast.ts";

export const GROUP_ENGINE_VERSION = "group_displacement_v1";

export type GroupBlock = { date: string; room_type_id: string | null; rooms: number };
export type GroupInputs = {
  arrival: string; departure: string;
  blocks: GroupBlock[];
  /** Tarif HT par chambre payante et par nuit ; null = « quel tarif proposer ? ». */
  proposedRate: number | null;
  /** Nuitées gratuites, comprises dans le bloc. */
  freeRoomNights: number;
  commissionPct: number | null;
  variableCostPerRoom: number | null;
  mealsRevenue: number | null; mealsMarginPct: number | null;
  meetingRevenue: number | null; meetingMarginPct: number | null;
  /** Coût de distribution des individuels, en % de leur prix. */
  transientDistributionPct: number | null;
  /** Marge annexe (petit-déjeuner, bar…) d'une nuitée individuelle. */
  transientAncillaryMargin: number | null;
  /** Au-delà de cet écart entre tarif proposé et tarif minimal, on propose de refuser. */
  maxNegotiationGapPct: number;
};
export type GroupNightContext = {
  date: string;
  capacity: number | null;
  /** Chambres déjà réservées (PMS). */
  booked: number | null;
  /** Autres groupes confirmés hors PMS : occupent la capacité dans les deux cas. */
  otherConfirmed: number;
  /** Autres groupes en option hors PMS : déduits dans le cas prudent seulement. */
  otherOptions: number;
  forecast: Pick<ForecastNight, "p10" | "p50" | "p90" | "unconstrained" | "adr" | "reason"> | null;
};
export type Case = "central" | "prudent";
export type GroupNight = {
  date: string; groupRooms: number; capacity: number | null; booked: number | null; otherConfirmed: number; otherOptions: number;
  /** Chambres libres aujourd'hui, avant ce groupe. */
  free: number | null;
  /** Chambres manquantes pour loger le bloc sans déloger une réservation existante. */
  shortfall: number | null;
  demand: Record<Case, number | null>;
  displacedRooms: Record<Case, number | null>;
  transientAdr: number | null;
  /** Contribution nette d'une nuitée individuelle. */
  transientNetPerRoom: number | null;
  displacedContribution: Record<Case, number | null>;
  reason: string | null;
};
export type CaseResult = {
  displacedRooms: number; displacedRevenue: number; displacedContribution: number;
  /** Tarif au-dessous duquel le groupe rapporte moins que les individuels déplacés. */
  minimumRate: number | null;
  /** Contribution du groupe − contribution déplacée. null si aucun tarif n'est proposé. */
  netValue: number | null;
};
export type Proposal = "accept" | "negotiate" | "decline" | "insufficient";
export type GroupAnalysis = {
  engineVersion: string;
  roomNights: number; paidRoomNights: number;
  nights: GroupNight[];
  group: {
    roomRevenue: number | null; commission: number | null; variableCosts: number;
    ancillaryContribution: number; netContribution: number | null;
    /** Tarif qui couvre les seuls coûts du groupe, sans tenir compte du déplacement. */
    breakEvenRate: number | null;
  };
  cases: Record<Case, CaseResult> | null;
  /** Plus grand nombre de chambres logeable chaque nuit sans délogement. */
  maxFeasibleRooms: number | null;
  proposal: Proposal; targetRate: number | null;
  reasons: string[]; dataGaps: string[]; assumptions: string[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const pct = (v: number | null) => (v ?? 0) / 100;
const fr = (n: number, digits = 0) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
const frDate = (iso: string) => iso.split("-").reverse().join("/");

/** Demande individuelle finale par nuit. Prudent = demande haute (P90 non contraint). */
export function transientDemand(f: GroupNightContext["forecast"], capacity: number): Record<Case, number | null> {
  if (!f || f.p50 === null) return { central: null, prudent: null };
  const central = Math.max(f.unconstrained ?? f.p50, f.p50);
  if (f.p90 === null) return { central, prudent: null };
  // Un P90 bloqué à la capacité cache la demande refusée : on reporte au-dessus de la médiane
  // l'écart mesuré au-dessous (P50 − P10). Hypothèse de symétrie, documentée.
  const spread = f.p90 >= capacity ? Math.max(f.p90 - f.p50, f.p10 === null ? 0 : f.p50 - f.p10) : f.p90 - f.p50;
  return { central, prudent: Math.max(central, central + spread) };
}

export const roomsByNight = (blocks: GroupBlock[]): Map<string, number> => {
  const m = new Map<string, number>();
  for (const b of blocks) m.set(b.date, (m.get(b.date) ?? 0) + b.rooms);
  return m;
};

export function analyzeGroup(input: GroupInputs, context: GroupNightContext[]): GroupAnalysis {
  const byDate = new Map(context.map((c) => [c.date, c]));
  const rooms = [...roomsByNight(input.blocks)].sort(([a], [b]) => a.localeCompare(b));
  const roomNights = rooms.reduce((s, [, n]) => s + n, 0);
  const paid = Math.max(0, roomNights - input.freeRoomNights);
  const variable = input.variableCostPerRoom ?? 0;
  const dataGaps: string[] = [], reasons: string[] = [];
  const assumptions = [
    "Les individuels déplacés sont valorisés au prix moyen prévu de la nuit ; les dernières chambres se vendent souvent plus cher.",
    "Cas prudent : demande haute (P90) et autres groupes en option déduits de la capacité.",
    "Aucune chambre du bloc n'est supposée rendue avant l'arrivée.",
  ];
  if (input.variableCostPerRoom === null) dataGaps.push("Coût variable par chambre non renseigné : contributions calculées avant coûts variables (ménage, linge, accueil).");
  if (input.commissionPct === null) dataGaps.push("Commission du groupe non renseignée : comptée à 0 %.");
  if (input.transientDistributionPct === null) dataGaps.push("Coût de distribution des individuels inconnu : leur contribution est surestimée, donc le tarif minimal aussi.");
  if (input.transientAncillaryMargin === null) dataGaps.push("Dépenses annexes des individuels non comptées (marge inconnue).");
  if (input.mealsRevenue && input.mealsMarginPct === null) dataGaps.push("Marge restauration inconnue : le chiffre d'affaires restauration du groupe n'est pas compté.");
  if (input.meetingRevenue && input.meetingMarginPct === null) dataGaps.push("Marge séminaire inconnue : le chiffre d'affaires séminaire du groupe n'est pas compté.");

  const nights: GroupNight[] = rooms.map(([date, groupRooms]) => {
    const c = byDate.get(date), f = c?.forecast ?? null;
    const capacity = c?.capacity ?? null, booked = c?.booked ?? null;
    const otherConfirmed = c?.otherConfirmed ?? 0, otherOptions = c?.otherOptions ?? 0;
    const free = capacity === null || booked === null ? null : Math.max(0, capacity - otherConfirmed - booked);
    const demand = capacity === null ? { central: null, prudent: null } : transientDemand(f, capacity);
    const adr = f?.adr ?? null;
    const net = adr === null ? null : adr * (1 - pct(input.transientDistributionPct)) - variable + (input.transientAncillaryMargin ?? 0);
    const displaced = (k: Case): number | null => {
      const d = demand[k];
      if (d === null || capacity === null) return null;
      const available = Math.max(0, capacity - otherConfirmed - (k === "prudent" ? otherOptions : 0));
      return Math.min(d, available) - Math.min(d, Math.max(0, available - groupRooms));
    };
    const displacedRooms = { central: displaced("central"), prudent: displaced("prudent") };
    const value = (n: number | null) => n === null ? null : n === 0 ? 0 : net === null ? null : n * Math.max(0, net);
    const reason = capacity === null ? "capacité inconnue" : demand.central === null ? f?.reason ?? "prévision indisponible"
      : value(displacedRooms.prudent) === null ? "prix moyen prévu inconnu" : booked === null ? "carnet inconnu" : null;
    return {
      date, groupRooms, capacity, booked, otherConfirmed, otherOptions, free, shortfall: free === null ? null : Math.max(0, groupRooms - free),
      demand, displacedRooms, transientAdr: adr, transientNetPerRoom: net,
      displacedContribution: { central: value(displacedRooms.central), prudent: value(displacedRooms.prudent) }, reason,
    };
  });

  const ancillary = (input.mealsMarginPct === null ? 0 : (input.mealsRevenue ?? 0) * pct(input.mealsMarginPct))
    + (input.meetingMarginPct === null ? 0 : (input.meetingRevenue ?? 0) * pct(input.meetingMarginPct));
  const keep = 1 - pct(input.commissionPct);
  const variableCosts = roomNights * variable;
  const rate = input.proposedRate;
  const roomRevenue = rate === null ? null : paid * rate;
  const netContribution = roomRevenue === null ? null : roomRevenue * keep - variableCosts + ancillary;
  const rateFor = (displaced: number) => { const r = safeDivide(Math.max(0, displaced + variableCosts - ancillary), paid * keep); return r === null ? null : round2(r); };
  const missing = nights.filter((n) => n.reason !== null);
  const known = nights.length > 0 && missing.length === 0;
  const build = (k: Case): CaseResult => {
    const contribution = nights.reduce((s, n) => s + (n.displacedContribution[k] as number), 0);
    return {
      displacedRooms: round2(nights.reduce((s, n) => s + (n.displacedRooms[k] as number), 0)),
      displacedRevenue: round2(nights.reduce((s, n) => s + (n.displacedRooms[k] as number) * (n.transientAdr ?? 0), 0)),
      displacedContribution: round2(contribution), minimumRate: rateFor(contribution),
      netValue: netContribution === null ? null : round2(netContribution - contribution),
    };
  };
  const cases = known ? { central: build("central"), prudent: build("prudent") } : null;
  const feasible = nights.some((n) => n.free === null) || !nights.length ? null : Math.min(...nights.map((n) => n.free as number));
  const short = nights.filter((n) => (n.shortfall ?? 0) > 0);

  let proposal: Proposal, targetRate: number | null = null;
  if (short.length) {
    proposal = "decline";
    reasons.push(`Bloc impossible à loger sans déloger des réservations : ${short.slice(0, 5).map((n) => `${frDate(n.date)} (${n.shortfall} de trop)`).join(", ")}${short.length > 5 ? "…" : ""}.`);
    if (feasible) reasons.push(`Maximum logeable chaque nuit du séjour : ${feasible} chambres.`);
  } else if (!cases) {
    proposal = "insufficient";
    reasons.push(`Calcul impossible pour ${missing.length} nuit(s) : ${[...new Set(missing.map((n) => n.reason))].join(", ")}.`);
  } else {
    const { central, prudent } = cases;
    // Arrondi à l'unité supérieure : un tarif cible ne doit jamais retomber sous le minimum.
    targetRate = prudent.minimumRate === null ? null : Math.max(1, Math.ceil(prudent.minimumRate));
    const gap = rate === null || central.minimumRate === null ? null : (central.minimumRate - rate) / rate * 100;
    if (rate === null) {
      proposal = "negotiate";
      reasons.push(`Aucun tarif proposé : ne descendez pas sous ${fr(targetRate ?? 0)} par chambre payante.`);
    } else if (rate >= (prudent.minimumRate ?? Infinity)) {
      proposal = "accept";
      reasons.push(`Le tarif proposé couvre le déplacement, même si la demande est haute (minimum ${fr(prudent.minimumRate as number, 2)}).`);
      targetRate = null;
    } else if (gap !== null && gap > input.maxNegotiationGapPct) {
      proposal = "decline";
      reasons.push(`Il manque ${fr(gap, 1)} % pour atteindre le tarif minimal central (${fr(central.minimumRate as number, 2)}), au-delà des ${fr(input.maxNegotiationGapPct)} % jugés négociables.`);
    } else {
      proposal = "negotiate";
      reasons.push(rate >= (central.minimumRate ?? Infinity)
        ? "Le tarif couvre le déplacement dans le cas central, pas si la demande est haute."
        : "Le tarif proposé rapporte moins que les individuels déplacés.");
    }
    reasons.push(prudent.displacedRooms === 0 ? "Aucun individuel déplacé, même en demande haute."
      : `Individuels déplacés : ${fr(central.displacedRooms, 1)} nuitées en cas central, ${fr(prudent.displacedRooms, 1)} en cas prudent, sur ${fr(roomNights)} nuitées de groupe.`);
  }
  return {
    engineVersion: GROUP_ENGINE_VERSION, roomNights, paidRoomNights: paid, nights,
    group: {
      roomRevenue: roomRevenue === null ? null : round2(roomRevenue), commission: roomRevenue === null ? null : round2(roomRevenue * pct(input.commissionPct)),
      variableCosts: round2(variableCosts), ancillaryContribution: round2(ancillary), netContribution: netContribution === null ? null : round2(netContribution),
      breakEvenRate: rateFor(0),
    },
    cases, maxFeasibleRooms: feasible, proposal, targetRate, reasons, dataGaps, assumptions,
  };
}

/** Même groupe avec toutes ses tailles de bloc mises à l'échelle (arrondi, une chambre au moins). */
export function scaleGroup(input: GroupInputs, factor: number): GroupInputs {
  const blocks = input.blocks.map((b) => ({ ...b, rooms: Math.max(1, Math.round(b.rooms * factor)) }));
  const total = blocks.reduce((s, b) => s + b.rooms, 0);
  const scale = (v: number | null) => v === null ? null : v * factor;
  return { ...input, blocks, freeRoomNights: Math.min(Math.round(input.freeRoomNights * factor), total - 1), mealsRevenue: scale(input.mealsRevenue), meetingRevenue: scale(input.meetingRevenue) };
}

export type ScenarioCell = { rate: number; netValue: Record<Case, number | null>; proposal: Proposal };
export type ScenarioRow = { sizePct: number; roomNights: number; peakRooms: number; minimumRate: number | null; feasible: boolean; cells: ScenarioCell[] };
export function groupScenarios(input: GroupInputs, context: GroupNightContext[], rates: number[], sizesPct: number[]): ScenarioRow[] {
  return sizesPct.map((sizePct) => {
    const scaled = scaleGroup(input, sizePct / 100);
    const results = rates.map((rate) => ({ rate, a: analyzeGroup({ ...scaled, proposedRate: rate }, context) }));
    const base = results[0]?.a ?? analyzeGroup(scaled, context);
    return {
      sizePct, roomNights: base.roomNights, peakRooms: Math.max(...base.nights.map((n) => n.groupRooms)),
      minimumRate: base.cases?.prudent.minimumRate ?? null, feasible: base.nights.every((n) => n.shortfall === 0),
      cells: results.map(({ rate, a }) => ({ rate, proposal: a.proposal, netValue: { central: a.cases?.central.netValue ?? null, prudent: a.cases?.prudent.netValue ?? null } })),
    };
  });
}

export type DateAlternative = { shift: number; arrival: string; departure: string; proposal: Proposal; minimumRate: number | null; displacedRooms: number | null; displacedContribution: number | null; netValue: number | null; feasible: boolean };
/** Même séjour décalé de quelques jours ; les dates déjà passées sont ignorées. Trié du moins cher au plus cher. */
export function dateAlternatives(input: GroupInputs, context: GroupNightContext[], maxShift: number, today: string): DateAlternative[] {
  const out: DateAlternative[] = [];
  for (let shift = -maxShift; shift <= maxShift; shift++) {
    const arrival = shiftDate(input.arrival, shift);
    if (arrival < today) continue;
    const a = analyzeGroup({ ...input, arrival, departure: shiftDate(input.departure, shift), blocks: input.blocks.map((b) => ({ ...b, date: shiftDate(b.date, shift) })) }, context);
    out.push({
      shift, arrival, departure: shiftDate(input.departure, shift), proposal: a.proposal, minimumRate: a.cases?.prudent.minimumRate ?? null,
      displacedRooms: a.cases?.prudent.displacedRooms ?? null, displacedContribution: a.cases?.prudent.displacedContribution ?? null,
      netValue: a.cases?.prudent.netValue ?? null, feasible: a.nights.length > 0 && a.nights.every((n) => n.shortfall === 0),
    });
  }
  const cost = (x: DateAlternative) => !x.feasible ? Infinity : x.minimumRate ?? Number.MAX_VALUE;
  return out.sort((a, b) => cost(a) === cost(b) ? Math.abs(a.shift) - Math.abs(b.shift) || a.shift - b.shift : cost(a) - cost(b));
}

/** Prix moyen individuel du séjour, pondéré par les chambres du groupe : repère de négociation. */
export function weightedTransientAdr(nights: GroupNight[]): number | null {
  if (!nights.length || nights.some((n) => n.transientAdr === null)) return null;
  return calculateAdr(nights.reduce((s, n) => s + (n.transientAdr as number) * n.groupRooms, 0), nights.reduce((s, n) => s + n.groupRooms, 0));
}
