/**
 * Calendrier tarifaire : verrous, bornes, simulation d'une modification et préparation de
 * publication. Pur, sans I/O ni horloge. La base refait les contrôles de verrou, de borne et de
 * version au moment d'écrire (migration 20261229130000) : ce module explique, elle garantit.
 */
import { applyRounding, computeDerivedRate, isAutoDerived, varyRate, type CalculationMode, type RatePlanRule, type RoundingRule } from "./tariffRules.ts";

const DAY = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const addDays = (iso: string, n: number) => new Date(utc(iso) + n * DAY).toISOString().slice(0, 10);
export const dayGap = (a: string, b: string) => Math.round((utc(b) - utc(a)) / DAY);
export const weekdayOf = (iso: string) => new Date(utc(iso)).getUTCDay();
/** Un lot s'écrit dans une transaction courte : au-delà, la base risque de couper la requête. */
export const MAX_CHANGE_LINES = 2000;

/**
 * Complète les plans dérivés sans tarif saisi ni observé par leur calcul depuis la référence.
 * C'est un affichage (source « derived ») : rien n'est enregistré tant qu'un lot ne l'écrit pas.
 */
export function fillDerivedRates(cells: Map<string, CellState>, rules: RatePlanRule[], plans: CalendarPlan[], roomTypeIds: string[], dates: string[], decimals: number): void {
  const planById = new Map(plans.map((p) => [p.id, p])), ruleById = new Map(rules.map((r) => [r.ratePlanId, r]));
  const depth = (id: string, seen = 0): number => { const r = ruleById.get(id); return !r?.referenceRatePlanId || seen > 20 ? seen : depth(r.referenceRatePlanId, seen + 1); };
  const ordered = rules.filter(isAutoDerived).sort((a, b) => depth(a.ratePlanId) - depth(b.ratePlanId));
  for (const rule of ordered) for (const room of roomTypeIds) {
    const plan = planById.get(rule.ratePlanId);
    if (!plan || (plan.roomTypeId !== null && plan.roomTypeId !== room)) continue;
    for (const d of dates) {
      if ((plan.validFrom && d < plan.validFrom) || (plan.validTo && d > plan.validTo)) continue;
      const key = cellKey(room, rule.ratePlanId, d), cell = cells.get(key);
      if (cell && cell.rate !== null) continue;
      const parent = cells.get(cellKey(room, rule.referenceRatePlanId as string, d))?.rate;
      const res = parent ? computeDerivedRate(parent, rule, decimals) : null;
      if (res?.ok) cells.set(key, { ...(cell ?? EMPTY_CELL), rate: res.rate, source: "derived" });
    }
  }
}

export type RateLock = { id: string; roomTypeId: string | null; ratePlanId: string | null; stayFrom: string; stayTo: string; weekdays: number[]; reason: string; expiresOn: string | null; createdAt?: string };
export type RateBound = { id: string; roomTypeId: string | null; stayFrom: string | null; stayTo: string | null; floor: number | null; ceiling: number | null; label: string };
export type CalendarPlan = { id: string; code: string; name: string; roomTypeId: string | null; isActive: boolean; validFrom: string | null; validTo: string | null };
export type CalendarRoomType = { id: string; code: string; name: string; roomsCount: number | null; isActive: boolean };
export type RoomDifferential = { roomTypeId: string; referenceRoomTypeId: string; mode: CalculationMode; value: number; rounding: RoundingRule };
export type CellState = {
  /** Tarif saisi dans Flowtym ; null = la cellule n'a pas de tarif Flowtym. */
  entryRate: number | null;
  /** Tarif affiché : Flowtym, sinon dernier tarif observé dans le PMS, sinon calcul du plan dérivé. */
  rate: number | null;
  source: "flowtym" | "pms" | "derived" | null;
  minStay: number | null; maxStay: number | null; cta: boolean; ctd: boolean; stop: boolean;
  version: number | null;
};
export const EMPTY_CELL: CellState = { entryRate: null, rate: null, source: null, minStay: null, maxStay: null, cta: false, ctd: false, stop: false, version: null };
export const cellKey = (roomTypeId: string, ratePlanId: string, stayDate: string) => `${roomTypeId}|${ratePlanId}|${stayDate}`;

export function findLock(locks: RateLock[], roomTypeId: string, ratePlanId: string, stayDate: string, today: string): RateLock | null {
  return locks.find((l) => stayDate >= l.stayFrom && stayDate <= l.stayTo && l.weekdays.includes(weekdayOf(stayDate)) &&
    (l.roomTypeId === null || l.roomTypeId === roomTypeId) && (l.ratePlanId === null || l.ratePlanId === ratePlanId) &&
    (l.expiresOn === null || l.expiresOn >= today)) ?? null;
}

export type EffectiveBounds = { floor: { amount: number; label: string } | null; ceiling: { amount: number; label: string } | null };
/** La borne la plus stricte gagne : plancher le plus haut, plafond le plus bas. */
export function effectiveBounds(bounds: RateBound[], roomTypeId: string, stayDate: string): EffectiveBounds {
  const out: EffectiveBounds = { floor: null, ceiling: null };
  for (const b of bounds) {
    if (b.roomTypeId !== null && b.roomTypeId !== roomTypeId) continue;
    if (b.stayFrom !== null && b.stayTo !== null && (stayDate < b.stayFrom || stayDate > b.stayTo)) continue;
    if (b.floor !== null && (!out.floor || b.floor > out.floor.amount)) out.floor = { amount: b.floor, label: b.label };
    if (b.ceiling !== null && (!out.ceiling || b.ceiling < out.ceiling.amount)) out.ceiling = { amount: b.ceiling, label: b.label };
  }
  return out;
}

export function boundBreach(bounds: EffectiveBounds, rate: number): Blocked | null {
  if (bounds.floor && rate < bounds.floor.amount) return { code: "BELOW_FLOOR", message: `Sous le plancher de ${bounds.floor.amount} (${bounds.floor.label})` };
  if (bounds.ceiling && rate > bounds.ceiling.amount) return { code: "ABOVE_CEILING", message: `Au-dessus du plafond de ${bounds.ceiling.amount} (${bounds.ceiling.label})` };
  return null;
}

/**
 * Décalage entre la période copiée et la période cible. `sameWeekday` arrondit au multiple de
 * 7 jours le plus proche : un samedi reçoit le tarif d'un samedi, y compris d'une année à l'autre
 * et autour d'un 29 février.
 */
export function copyOffsetDays(targetFrom: string, sourceFrom: string, sameWeekday: boolean): number {
  const gap = dayGap(sourceFrom, targetFrom);
  return sameWeekday ? Math.round(gap / 7) * 7 : gap;
}

export type RateOperation =
  | { type: "none" }
  | { type: "set" | "delta_amount" | "delta_pct"; value: number }
  | { type: "copy"; offsetDays: number; adjustPct: number; includeRestrictions: boolean }
  /** Reprise de recommandations : tarif par cellule. */
  | { type: "recommendation"; items: Map<string, { id: string; decision: "accept" | "modify"; rate: number }> };
export type RestrictionPatch = { minStay?: number | null; maxStay?: number | null; cta?: boolean; ctd?: boolean; stop?: boolean };
export type Blocked = { code: string; message: string };
export type ChangeLine = {
  roomTypeId: string; ratePlanId: string; stayDate: string;
  kind: "direct" | "derived_plan" | "derived_category";
  origin: "manual" | "bulk" | "derived" | "recommendation";
  before: CellState;
  after: { rate: number | null; minStay: number | null; maxStay: number | null; cta: boolean; ctd: boolean; stop: boolean };
  blocked: Blocked | null;
  warning: string | null;
  recommendationId?: string; decision?: "accept" | "modify";
};
export type SimulationInput = {
  today: string; decimals: number;
  roomTypes: CalendarRoomType[]; plans: CalendarPlan[]; rules: RatePlanRule[]; differentials: RoomDifferential[];
  bounds: RateBound[]; locks: RateLock[];
  cells: Map<string, CellState>;
  targets: Array<{ roomTypeId: string; stayDate: string }>;
  ratePlanIds: string[];
  operation: RateOperation; restrictions: RestrictionPatch; rounding: RoundingRule;
  cascadePlans: boolean; cascadeCategories: boolean;
};
export type SimulationResult = { lines: ChangeLine[]; unchanged: number; changed: number; blocked: number };

const FAILURE: Record<string, string> = {
  not_derived: "Plan non dérivé", invalid_reference_rate: "Tarif de référence invalide", non_positive: "Le calcul donne un tarif nul ou négatif",
  below_floor: "Sous le plancher du plan après arrondi", above_ceiling: "Au-dessus du plafond du plan après arrondi",
  rounding_cancels_variation: "L'arrondi annule l'écart avec le plan de référence",
};

export function simulateChanges(input: SimulationInput): SimulationResult {
  const { cells, today, decimals } = input;
  const roomById = new Map(input.roomTypes.map((r) => [r.id, r])), planById = new Map(input.plans.map((p) => [p.id, p]));
  const ruleById = new Map(input.rules.map((r) => [r.ratePlanId, r]));
  const state = (r: string, p: string, d: string) => cells.get(cellKey(r, p, d)) ?? EMPTY_CELL;
  const lines: ChangeLine[] = [];
  let unchanged = 0;
  const changesRate = input.operation.type !== "none";
  const explicitTypes = new Set(input.targets.map((t) => `${t.roomTypeId}|${t.stayDate}`));
  const single = input.targets.length === 1 && input.ratePlanIds.length === 1;

  /** Contrôles communs à toute cellule, dans l'ordre où un utilisateur peut agir dessus. */
  const guard = (r: string, p: string, d: string): Blocked | null => {
    const room = roomById.get(r), plan = planById.get(p);
    if (!room || !plan) return { code: "UNKNOWN_TARGET", message: "Typologie ou plan inconnu pour cet hôtel" };
    if (d < today) return { code: "PAST_NIGHT", message: "Nuit passée" };
    if (!room.isActive) return { code: "ROOM_INACTIVE", message: "Typologie inactive" };
    if (!plan.isActive) return { code: "PLAN_INACTIVE", message: "Plan inactif" };
    if ((plan.validFrom && d < plan.validFrom) || (plan.validTo && d > plan.validTo)) return { code: "OUT_OF_VALIDITY", message: "Hors période de validité du plan" };
    const lock = findLock(input.locks, r, p, d, today);
    return lock ? { code: "LOCKED", message: `Verrouillée : ${lock.reason}` } : null;
  };
  const checkRate = (r: string, p: string, d: string, rate: number): Blocked | null => {
    if (!(rate > 0)) return { code: "NON_POSITIVE", message: "Le calcul donne un tarif nul ou négatif" };
    if (rate >= 100_000) return { code: "TOO_HIGH", message: "Tarif supérieur à la limite technique (99 999)" };
    const rule = ruleById.get(p);
    if (rule?.floorAmount != null && rate < rule.floorAmount) return { code: "BELOW_FLOOR", message: `Sous le plancher du plan (${rule.floorAmount})` };
    if (rule?.ceilingAmount != null && rate > rule.ceilingAmount) return { code: "ABOVE_CEILING", message: `Au-dessus du plafond du plan (${rule.ceilingAmount})` };
    return boundBreach(effectiveBounds(input.bounds, r, d), rate);
  };
  const push = (line: ChangeLine) => {
    const { before: b, after: a } = line;
    if (!line.blocked && !line.decision && a.rate === b.entryRate && a.minStay === b.minStay && a.maxStay === b.maxStay && a.cta === b.cta && a.ctd === b.ctd && a.stop === b.stop) { unchanged++; return; }
    lines.push(line);
  };
  const keep = (c: CellState) => ({ minStay: c.minStay, maxStay: c.maxStay, cta: c.cta, ctd: c.ctd, stop: c.stop });

  /** Propage vers les plans dérivés d'une typologie. Un plan choisi explicitement n'est jamais recalculé. */
  const cascade = (r: string, d: string, roots: Map<string, number>, explicit: Set<string>) => {
    const queue = [...roots], seen = new Set([...roots.keys(), ...explicit]);
    while (queue.length) {
      const [parent, parentRate] = queue.shift()!;
      for (const child of input.rules) {
        if (child.referenceRatePlanId !== parent || !isAutoDerived(child) || seen.has(child.ratePlanId)) continue;
        const plan = planById.get(child.ratePlanId);
        if (!plan || (plan.roomTypeId !== null && plan.roomTypeId !== r)) continue;
        seen.add(child.ratePlanId);
        const before = state(r, child.ratePlanId, d), res = computeDerivedRate(parentRate, child, decimals);
        const blocked = guard(r, child.ratePlanId, d) ?? (res.ok ? checkRate(r, child.ratePlanId, d, res.rate) : { code: res.reason.toUpperCase(), message: FAILURE[res.reason] });
        // Un plan hors validité n'est pas vendu cette nuit-là : rien à recalculer ni à signaler.
        if (blocked?.code === "OUT_OF_VALIDITY") continue;
        push({ roomTypeId: r, ratePlanId: child.ratePlanId, stayDate: d, kind: "derived_plan", origin: "derived", before, after: { rate: res.rate, ...keep(before) }, blocked, warning: null });
        if (!blocked && res.ok) queue.push([child.ratePlanId, res.rate]);
      }
    }
  };

  for (const { roomTypeId: r, stayDate: d } of input.targets) {
    const roots = new Map<string, number>();
    for (const p of input.ratePlanIds) {
      const plan = planById.get(p);
      if (plan && plan.roomTypeId !== null && plan.roomTypeId !== r) continue; // plan propre à une autre typologie
      const before = state(r, p, d), op = input.operation;
      let rate: number | null = before.entryRate, blocked = guard(r, p, d), warning: string | null = null;
      let extra: Pick<ChangeLine, "recommendationId" | "decision"> = {};
      let restrictions = keep(before);
      if (op.type === "set") rate = applyRounding(op.value, input.rounding, decimals);
      else if (op.type === "delta_amount" || op.type === "delta_pct") {
        if (before.rate === null) blocked ??= { code: "NO_BASE_RATE", message: "Aucun tarif connu à faire varier" };
        else if (before.rate === 0) blocked ??= { code: "ZERO_BASE_RATE", message: "Tarif actuel nul : une variation n'a pas de sens" };
        else rate = applyRounding(op.type === "delta_amount" ? before.rate + op.value : before.rate * (1 + op.value / 100), input.rounding, decimals);
      } else if (op.type === "copy") {
        const src = state(r, p, addDays(d, -op.offsetDays));
        if (!src.rate) blocked ??= { code: "NO_SOURCE_RATE", message: `Aucun tarif le ${addDays(d, -op.offsetDays).split("-").reverse().join("/")}` };
        else rate = applyRounding(src.rate * (1 + op.adjustPct / 100), input.rounding, decimals);
        if (op.includeRestrictions && src.version !== null) restrictions = keep(src);
      } else if (op.type === "recommendation") {
        const item = op.items.get(cellKey(r, p, d));
        if (!item) continue;
        rate = item.decision === "accept" ? item.rate : applyRounding(item.rate, input.rounding, decimals);
        extra = { recommendationId: item.id, decision: item.decision };
      }
      const x = input.restrictions;
      const after = {
        rate, minStay: x.minStay === undefined ? restrictions.minStay : x.minStay, maxStay: x.maxStay === undefined ? restrictions.maxStay : x.maxStay,
        cta: x.cta ?? restrictions.cta, ctd: x.ctd ?? restrictions.ctd, stop: x.stop ?? restrictions.stop,
      };
      if (!blocked && changesRate && rate !== null && rate !== before.entryRate) blocked = checkRate(r, p, d, rate);
      if (!blocked && after.minStay !== null && after.maxStay !== null && after.minStay > after.maxStay) blocked = { code: "STAY_CONFLICT", message: `Séjour minimum (${after.minStay}) supérieur au maximum (${after.maxStay})` };
      const rule = ruleById.get(p);
      if (!blocked && changesRate && rule && isAutoDerived(rule)) warning = "Plan dérivé : cette valeur sera recalculée à la prochaine modification de sa référence";
      push({ roomTypeId: r, ratePlanId: p, stayDate: d, kind: "direct", origin: op.type === "recommendation" ? "recommendation" : single ? "manual" : "bulk", before, after, blocked, warning, ...extra });
      if (!blocked && changesRate && rate !== null) roots.set(p, rate);
    }
    const explicit = new Set(input.ratePlanIds);
    if (input.cascadePlans && roots.size) cascade(r, d, roots, explicit);
    if (input.cascadeCategories && roots.size) {
      for (const diff of input.differentials) {
        if (diff.referenceRoomTypeId !== r || explicitTypes.has(`${diff.roomTypeId}|${d}`) || !roomById.get(diff.roomTypeId)?.isActive) continue;
        const own = new Map<string, number>();
        for (const [p, ref] of roots) {
          const plan = planById.get(p)!, rule = ruleById.get(p);
          // Un plan dérivé suit le BAR de sa propre typologie ; seuls les plans racine passent d'une typologie à l'autre.
          if (plan.roomTypeId !== null || (rule && isAutoDerived(rule))) continue;
          const rate = applyRounding(varyRate(ref, diff.mode, diff.value), diff.rounding, decimals), before = state(diff.roomTypeId, p, d);
          const blocked = guard(diff.roomTypeId, p, d) ?? checkRate(diff.roomTypeId, p, d, rate);
          push({ roomTypeId: diff.roomTypeId, ratePlanId: p, stayDate: d, kind: "derived_category", origin: "derived", before, after: { rate, ...keep(before) }, blocked, warning: null });
          if (!blocked) own.set(p, rate);
        }
        if (input.cascadePlans && own.size) cascade(diff.roomTypeId, d, own, new Set(own.keys()));
      }
    }
  }
  const blocked = lines.filter((l) => l.blocked).length;
  return { lines, unchanged, changed: lines.length - blocked, blocked };
}

export type RevenueHypothesis = { amount: number; nights: number; nightsWithoutForecast: number } | { amount: null; reason: string };
/**
 * Hypothèse, pas une prévision : demande restante prévue (P50 − carnet) × écart moyen du plan de
 * référence, pondéré par le nombre de chambres des typologies. Volume supposé inchangé.
 */
export function revenueHypothesis(lines: ChangeLine[], referencePlanId: string | null, roomTypes: CalendarRoomType[], demand: Map<string, { p50: number | null; booked: number | null }>): RevenueHypothesis {
  if (!referencePlanId) return { amount: null, reason: "Aucun plan de référence défini" };
  const total = roomTypes.filter((r) => r.isActive).reduce((s, r) => s + (r.roomsCount ?? 0), 0);
  if (!total) return { amount: null, reason: "Nombre de chambres par typologie inconnu" };
  const share = new Map(roomTypes.map((r) => [r.id, (r.roomsCount ?? 0) / total]));
  const delta = new Map<string, number>();
  for (const l of lines) {
    if (l.blocked || l.ratePlanId !== referencePlanId || l.after.rate === null || l.before.rate === null) continue;
    delta.set(l.stayDate, (delta.get(l.stayDate) ?? 0) + (l.after.rate - l.before.rate) * (share.get(l.roomTypeId) ?? 0));
  }
  if (!delta.size) return { amount: null, reason: "Aucun changement de tarif sur le plan de référence" };
  let amount = 0, nights = 0;
  for (const [d, x] of delta) {
    const n = demand.get(d);
    if (!n || n.p50 === null || n.booked === null) continue;
    amount += Math.max(0, n.p50 - n.booked) * x; nights++;
  }
  return nights ? { amount: Math.round(amount), nights, nightsWithoutForecast: delta.size - nights } : { amount: null, reason: "Prévision de demande indisponible sur ces nuits" };
}

export type PublicationInput = {
  roomTypes: CalendarRoomType[]; plans: CalendarPlan[]; bounds: RateBound[]; locks: RateLock[]; today: string; nowIso: string; currency: string;
  maxObservationAgeHours: number; onlyDifferences: boolean;
  cells: Array<{ roomTypeId: string; ratePlanId: string; stayDate: string; state: CellState; updatedAt: string; pmsRate: number | null; pmsAt: string | null; pmsStatus: string | null; pendingRecommendation: number | null }>;
};
export type PublicationLine = {
  roomTypeCode: string; ratePlanCode: string; stayDate: string; roomTypeId: string; ratePlanId: string; version: number; currency: string;
  rate: number; minStay: number | null; maxStay: number | null; cta: boolean; ctd: boolean; stop: boolean;
  pmsRate: number | null; pmsObservedAt: string | null; delta: number | null;
  errors: string[]; warnings: string[]; info: string[];
};
export function buildPublication(input: PublicationInput): { lines: PublicationLine[]; ready: number; excluded: number; withWarnings: number; identical: number } {
  const rooms = new Map(input.roomTypes.map((r) => [r.id, r])), plans = new Map(input.plans.map((p) => [p.id, p]));
  const lines: PublicationLine[] = [];
  let identical = 0;
  for (const c of input.cells) {
    const room = rooms.get(c.roomTypeId), plan = plans.get(c.ratePlanId), s = c.state;
    if (!room || !plan || s.entryRate === null || s.version === null || c.stayDate < input.today) continue;
    const restricted = s.minStay !== null || s.maxStay !== null || s.cta || s.ctd || s.stop;
    if (input.onlyDifferences && c.pmsRate === s.entryRate && !restricted) { identical++; continue; }
    const errors: string[] = [], warnings: string[] = [], info: string[] = [];
    const breach = boundBreach(effectiveBounds(input.bounds, c.roomTypeId, c.stayDate), s.entryRate);
    if (breach) errors.push(breach.message);
    if (!plan.isActive) errors.push("Plan inactif");
    if (!room.isActive) errors.push("Typologie inactive");
    if ((plan.validFrom && c.stayDate < plan.validFrom) || (plan.validTo && c.stayDate > plan.validTo)) errors.push("Hors période de validité du plan");
    const ageHours = c.pmsAt ? (Date.parse(input.nowIso) - Date.parse(c.pmsAt)) / 3_600_000 : null;
    if (ageHours === null) warnings.push("Aucun tarif PMS observé : écart inconnu");
    else if (ageHours > input.maxObservationAgeHours) warnings.push(`Tarif PMS observé il y a ${Math.round(ageHours / 24)} j : à réimporter`);
    if (c.pendingRecommendation !== null && c.pendingRecommendation !== s.entryRate) warnings.push(`Recommandation en attente à ${c.pendingRecommendation}`);
    if (restricted) info.push("Restrictions incluses");
    const lock = findLock(input.locks, c.roomTypeId, c.ratePlanId, c.stayDate, input.today);
    if (lock) info.push(`Tarif verrouillé : ${lock.reason}`);
    lines.push({ roomTypeCode: room.code, ratePlanCode: plan.code, stayDate: c.stayDate, roomTypeId: room.id, ratePlanId: plan.id, version: s.version, currency: input.currency, rate: s.entryRate,
      minStay: s.minStay, maxStay: s.maxStay, cta: s.cta, ctd: s.ctd, stop: s.stop, pmsRate: c.pmsRate, pmsObservedAt: c.pmsAt, delta: c.pmsRate === null ? null : Math.round((s.entryRate - c.pmsRate) * 100) / 100, errors, warnings, info });
  }
  lines.sort((a, b) => a.stayDate.localeCompare(b.stayDate) || a.roomTypeCode.localeCompare(b.roomTypeCode) || a.ratePlanCode.localeCompare(b.ratePlanCode));
  const excluded = lines.filter((l) => l.errors.length).length;
  return { lines, excluded, ready: lines.length - excluded, withWarnings: lines.filter((l) => !l.errors.length && l.warnings.length).length, identical };
}
