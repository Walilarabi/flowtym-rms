/**
 * Plans tarifaires : chaîne de dérivation, cascade de prix (BAR → plan → suppléments →
 * commission → net → HT) et contrôles de cohérence. Pur. Une donnée non saisie (TVA, taxe de
 * séjour, commission) donne `null` et un motif, jamais une valeur supposée.
 */
import { applyRounding, computeDerivedRate, detectCycle, isAutoDerived, validateRules, varyRate, type RatePlanRule } from "./tariffRules.ts";
import type { RoomDifferential } from "./rateCalendar.ts";

export const PLAN_TYPES = ["bar", "flexible", "nrf", "corporate", "group", "negotiated", "promo", "member", "early_booking", "last_minute", "long_stay", "package", "other"] as const;
export type PlanType = (typeof PLAN_TYPES)[number];
export const PLAN_TYPE_LABELS: Record<PlanType, string> = {
  bar: "BAR (meilleur tarif public)", flexible: "Flexible", nrf: "Non remboursable", corporate: "Entreprise", group: "Groupe", negotiated: "Négocié",
  promo: "Promotion", member: "Membre", early_booking: "Réservation anticipée", last_minute: "Dernière minute", long_stay: "Long séjour", package: "Forfait", other: "Autre",
};
export const MAX_DERIVATION_DEPTH = 5;

export type SupplementBasis = "per_room_night" | "per_adult_night" | "per_person_night" | "per_stay";
export type Supplement = { name: string; amount: number; basis: SupplementBasis; vatPct: number | null };
export type PlanSettings = {
  planType: PlanType; validFrom: string | null; validTo: string | null; minLeadDays: number | null; maxLeadDays: number | null; channels: string[];
  baseAdults: number; singleAdjustMode: "none" | "amount" | "percent"; singleAdjustValue: number | null; extraAdultAmount: number | null; extraChildAmount: number | null;
  supplements: Supplement[];
};
export const DEFAULT_SETTINGS: PlanSettings = {
  planType: "other", validFrom: null, validTo: null, minLeadDays: null, maxLeadDays: null, channels: [], baseAdults: 2,
  singleAdjustMode: "none", singleAdjustValue: null, extraAdultAmount: null, extraChildAmount: null, supplements: [],
};
export type TaxSettings = {
  pricesIncludeVat: boolean | null; vatPct: number | null;
  touristTaxMode: "unknown" | "none" | "fixed" | "percent"; touristTaxValue: number | null; touristTaxCap: number | null; touristTaxChildren: boolean;
};
export type ChannelCommission = { code: string; label: string; pct: number; basis: "ttc" | "ht" };

/** De la racine jusqu'au plan (inclus). */
export function derivationChain(planId: string, rules: RatePlanRule[]): { ok: true; chain: RatePlanRule[] } | { ok: false; reason: string } {
  const byId = new Map(rules.map((r) => [r.ratePlanId, r])), chain: RatePlanRule[] = [];
  for (let id: string | null = planId; id;) {
    const rule: RatePlanRule | undefined = byId.get(id);
    if (!rule) return { ok: false, reason: "Plan de référence introuvable" };
    if (chain.some((r) => r.ratePlanId === id)) return { ok: false, reason: "Dépendance circulaire entre plans" };
    chain.unshift(rule);
    id = rule.planNature === "derived" ? rule.referenceRatePlanId : null;
  }
  if (chain.length - 1 > MAX_DERIVATION_DEPTH) return { ok: false, reason: `Chaîne trop longue : ${MAX_DERIVATION_DEPTH} niveaux au maximum` };
  return { ok: true, chain };
}

export type WaterfallStep = { key: string; label: string; delta: number | null; total: number | null; note?: string };
export type WaterfallInput = {
  /** Tarif du plan racine pour la typologie de référence (ou la typologie elle-même sans `differential`). */
  baseRate: number; decimals: number; chain: RatePlanRule[]; settings: PlanSettings; differential: RoomDifferential | null;
  adults: number; children: number; nights: number;
  taxes: TaxSettings | null; commission: ChannelCommission | null; directSale: boolean;
};
export type Waterfall = {
  ok: boolean; error: string | null; steps: WaterfallStep[];
  sellingPrice: number | null; commission: number | null; netOfCommission: number | null; vat: number | null; netExcludingVat: number | null;
  touristTax: number | null; guestTotal: number | null; unavailable: Array<{ field: string; reason: string }>;
};

/** Montants par chambre et par nuit. Les suppléments « par séjour » sont répartis sur les nuits. */
export function priceWaterfall(input: WaterfallInput): Waterfall {
  const { decimals, settings: s, adults, children, taxes } = input;
  const cents = (n: number) => applyRounding(n, "none", decimals);
  const steps: WaterfallStep[] = [], unavailable: Waterfall["unavailable"] = [];
  const out = (over: Partial<Waterfall>): Waterfall => ({ ok: true, error: null, steps, sellingPrice: null, commission: null, netOfCommission: null, vat: null, netExcludingVat: null, touristTax: null, guestTotal: null, unavailable, ...over });
  const fail = (error: string) => out({ ok: false, error });
  if (!(input.baseRate > 0)) return fail("Tarif de départ manquant ou nul");
  if (!Number.isInteger(adults) || adults < 1 || !Number.isInteger(children) || children < 0 || !(input.nights >= 1)) return fail("Occupation ou durée invalide");
  let rate = input.baseRate;
  const step = (key: string, label: string, next: number, note?: string) => { steps.push({ key, label, delta: cents(next - rate), total: cents(next), note }); rate = next; };
  steps.push({ key: "base", label: input.chain[0]?.code ?? "Tarif de base", delta: null, total: cents(rate) });
  if (input.differential) {
    const next = applyRounding(varyRate(rate, input.differential.mode, input.differential.value), input.differential.rounding, decimals);
    if (!(next > 0)) return fail("L'écart de typologie donne un tarif nul ou négatif");
    step("category", "Écart de typologie", next);
  }
  for (const rule of input.chain.slice(1)) {
    if (!isAutoDerived(rule)) return fail(`${rule.code} : relation suspendue ou plan inactif, pas de calcul automatique`);
    const res = computeDerivedRate(rate, rule, decimals);
    if (!res.ok) return fail(`${rule.code} : ${({ below_floor: "sous le plancher du plan", above_ceiling: "au-dessus du plafond du plan", rounding_cancels_variation: "l'arrondi annule la variation" } as Record<string, string>)[res.reason] ?? "calcul impossible"}${res.rate === null ? "" : ` (${res.rate})`}`);
    step(`plan:${rule.ratePlanId}`, `Plan ${rule.code}`, res.rate);
  }
  if (adults === 1 && s.baseAdults > 1 && s.singleAdjustMode !== "none" && s.singleAdjustValue !== null) {
    step("single", "Occupation simple", s.singleAdjustMode === "amount" ? rate - s.singleAdjustValue : rate * (1 - s.singleAdjustValue / 100));
  }
  const extraAdults = Math.max(0, adults - s.baseAdults);
  if (extraAdults) {
    if (s.extraAdultAmount === null) unavailable.push({ field: "Adulte supplémentaire", reason: "Supplément non saisi pour ce plan : non compté." });
    else step("extra_adult", `${extraAdults} adulte(s) supplémentaire(s)`, rate + extraAdults * s.extraAdultAmount);
  }
  if (children) {
    if (s.extraChildAmount === null) unavailable.push({ field: "Enfant", reason: "Supplément enfant non saisi pour ce plan : non compté." });
    else step("child", `${children} enfant(s)`, rate + children * s.extraChildAmount);
  }
  if (!(rate > 0)) return fail("Le tarif d'occupation est nul ou négatif");
  const room = rate;
  const units: Record<SupplementBasis, number> = { per_room_night: 1, per_adult_night: adults, per_person_night: adults + children, per_stay: 1 / input.nights };
  const extras = s.supplements.map((x) => ({ amount: x.amount * units[x.basis], vatPct: x.vatPct, name: x.name }));
  extras.forEach((x, i) => step(`supplement:${i}`, x.name, rate + x.amount));

  // TVA : chaque composante porte son taux. Un seul taux manquant rend le HT inconnu.
  const parts = [{ amount: room, vatPct: taxes?.vatPct ?? null, name: "hébergement" }, ...extras];
  const missing = parts.filter((p) => p.vatPct === null && p.amount !== 0).map((p) => p.name);
  const included = taxes?.pricesIncludeVat ?? null;
  let ht: number | null = null, ttc: number | null = null;
  if (included === null) unavailable.push({ field: "HT", reason: "Précisez si les tarifs saisis sont TTC ou HT (réglages de prix)." });
  else if (missing.length) unavailable.push({ field: "HT", reason: `Taux de TVA non saisi : ${missing.join(", ")}.` });
  if (included === true) ttc = rate;
  if (included === false) ht = rate;
  if (included !== null && !missing.length) {
    ht = parts.reduce((sum, p) => sum + (included ? p.amount / (1 + (p.vatPct as number) / 100) : p.amount), 0);
    ttc = parts.reduce((sum, p) => sum + (included ? p.amount : p.amount * (1 + (p.vatPct as number) / 100)), 0);
  }
  const unit = included === true ? "TTC" : included === false ? "HT" : "";
  steps.push({ key: "selling", label: `Prix de vente ${unit}`.trim(), delta: null, total: cents(rate) });

  let commission: number | null = null;
  if (input.directSale) commission = 0;
  else if (!input.commission) unavailable.push({ field: "Commission", reason: "Commission du canal non saisie." });
  else {
    const base = input.commission.basis === "ht" ? ht : ttc;
    if (base === null) unavailable.push({ field: "Commission", reason: `Commission calculée sur le prix ${input.commission.basis === "ht" ? "HT" : "TTC"}, inconnu sans la TVA.` });
    else commission = base * input.commission.pct / 100;
  }
  const net = commission === null ? null : rate - commission;
  steps.push({ key: "commission", label: input.directSale ? "Vente directe, sans commission" : `Commission ${input.commission?.label ?? ""}`.trim(), delta: commission === null ? null : cents(-commission), total: net === null ? null : cents(net) });
  const vat = ht === null || ttc === null ? null : ttc - ht;
  const netHt = ht === null || commission === null ? null : ht - commission;
  if (included === true) steps.push({ key: "vat", label: "TVA", delta: vat === null ? null : cents(-vat), total: netHt === null ? null : cents(netHt) });
  steps.push({ key: "net_ht", label: "Net HT pour l'hôtel", delta: null, total: netHt === null ? null : cents(netHt) });

  // Taxe de séjour : hors prix, collectée pour la commune ; jamais incluse dans le net.
  let tax: number | null = null;
  const payers = adults + (taxes?.touristTaxChildren ? children : 0), persons = adults + children;
  if (!taxes || taxes.touristTaxMode === "unknown") unavailable.push({ field: "Taxe de séjour", reason: "Non saisie par l'hôtel." });
  else if (taxes.touristTaxMode === "none") tax = 0;
  else if (taxes.touristTaxMode === "fixed") tax = (taxes.touristTaxValue ?? 0) * payers;
  else {
    const roomHt = included === false ? room : included === true && taxes.vatPct !== null ? room / (1 + taxes.vatPct / 100) : null;
    if (roomHt === null) unavailable.push({ field: "Taxe de séjour", reason: "Taxe proportionnelle au prix HT de la nuitée, inconnu sans la TVA." });
    else tax = Math.min(roomHt / persons * (taxes.touristTaxValue ?? 0) / 100, taxes.touristTaxCap ?? Infinity) * payers;
  }
  return out({
    sellingPrice: cents(rate), commission: commission === null ? null : cents(commission), netOfCommission: net === null ? null : cents(net), vat: vat === null ? null : cents(vat),
    netExcludingVat: netHt === null ? null : cents(netHt), touristTax: tax === null ? null : cents(tax), guestTotal: tax === null || ttc === null ? null : cents(ttc + tax),
  });
}

export type PlanIssue = { severity: "error" | "warning"; planId: string | null; message: string };
const DISCOUNTED: PlanType[] = ["nrf", "member", "early_booking", "last_minute", "promo", "long_stay"];
export type CheckInput = {
  today: string; decimals: number; rules: RatePlanRule[]; settings: Map<string, PlanSettings>; commissions: ChannelCommission[]; taxes: TaxSettings | null;
  /** Rang croissant = catégorie supérieure. */
  roomRanks: Array<{ id: string; code: string; rank: number | null }>;
  /** Tarifs Flowtym réels des prochaines nuits. */
  rates: Array<{ roomTypeId: string; ratePlanId: string; stayDate: string; rate: number }>;
  referencePlanId: string | null;
};
/** Anomalies constatées sur les réglages ET sur les tarifs réellement saisis. */
export function checkRatePlans(input: CheckInput): PlanIssue[] {
  const active = input.rules.filter((r) => r.isActive), byId = new Map(input.rules.map((r) => [r.ratePlanId, r]));
  const issues: PlanIssue[] = validateRules(active).map((i) => ({ severity: i.severity, planId: i.ratePlanId, message: i.message }));
  const cyclic = detectCycle(active) !== null;
  const type = (id: string) => input.settings.get(id)?.planType ?? "other";
  const known = new Set(input.commissions.map((c) => c.code));
  if (!active.some((r) => r.planNature === "reference")) issues.push({ severity: "warning", planId: null, message: "Aucun plan de référence : désignez le BAR." });
  const untyped = active.filter((r) => type(r.ratePlanId) === "other").map((r) => r.code);
  if (untyped.length) issues.push({ severity: "warning", planId: null, message: `Type non précisé pour ${untyped.join(", ")} : l'écart flexible / non remboursable n'est pas contrôlé pour ces plans.` });
  for (const r of active) {
    const s = input.settings.get(r.ratePlanId) ?? DEFAULT_SETTINGS, warn = (message: string) => issues.push({ severity: "warning", planId: r.ratePlanId, message });
    if (!cyclic) { const c = derivationChain(r.ratePlanId, input.rules); if (!c.ok) issues.push({ severity: "error", planId: r.ratePlanId, message: c.reason }); }
    if (s.validTo && s.validTo < input.today) warn("Validité dépassée : le plan est encore actif.");
    if (s.planType === "early_booking" && s.minLeadDays === null) warn("Réservation anticipée sans délai minimum : le plan est vendable la veille.");
    if (s.planType === "last_minute" && s.maxLeadDays === null) warn("Dernière minute sans délai maximum : le plan est vendable toute l'année.");
    if (s.planType === "promo" && !s.validTo) warn("Promotion sans date de fin.");
    if (r.roundingRule === "end_99" && input.decimals === 0) warn("Terminaison ,99 impossible dans une devise sans décimale : arrondi à l'unité.");
    const unknown = s.channels.filter((c) => c !== "direct" && !known.has(c));
    if (unknown.length) warn(`Commission non saisie pour : ${unknown.join(", ")}.`);
    if (DISCOUNTED.includes(s.planType) && r.planNature === "derived" && r.calculationMode && r.variationValue !== null) {
      const cheaper = varyRate(100, r.calculationMode, r.variationValue) < 100, ref = r.referenceRatePlanId ? type(r.referenceRatePlanId) : "other";
      if (!cheaper && ["bar", "flexible"].includes(ref)) issues.push({ severity: "error", planId: r.ratePlanId, message: `${PLAN_TYPE_LABELS[s.planType]} au même prix ou plus cher que sa référence.` });
    }
  }
  // Tarifs réels : non remboursable ≥ flexible, catégorie supérieure moins chère.
  const rate = new Map(input.rates.map((x) => [`${x.roomTypeId}|${x.ratePlanId}|${x.stayDate}`, x.rate]));
  const flex = active.filter((r) => ["bar", "flexible"].includes(type(r.ratePlanId))).map((r) => r.ratePlanId);
  if (!flex.length && input.referencePlanId) flex.push(input.referencePlanId);
  const inverted = new Map<string, string[]>(), ranks = input.roomRanks.filter((r) => r.rank !== null).sort((a, b) => (a.rank as number) - (b.rank as number));
  const refDates = new Set<string>();
  for (const x of input.rates) {
    if (x.ratePlanId === input.referencePlanId) refDates.add(x.stayDate);
    if (type(x.ratePlanId) !== "nrf") continue;
    const least = Math.min(...flex.map((f) => rate.get(`${x.roomTypeId}|${f}|${x.stayDate}`) ?? Infinity));
    if (x.rate >= least) inverted.set(x.ratePlanId, [...(inverted.get(x.ratePlanId) ?? []), x.stayDate]);
  }
  const fr = (d: string) => d.split("-").reverse().join("/");
  for (const [id, dates] of inverted) issues.push({ severity: "error", planId: id, message: `${byId.get(id)?.code} : non remboursable au prix du flexible ou plus cher sur ${dates.length} cellule(s), à partir du ${fr(dates.sort()[0])}.` });
  if (ranks.length < 2) issues.push({ severity: "warning", planId: null, message: "Rang des typologies non saisi : l'ordre des catégories n'est pas contrôlé." });
  for (let i = 1; i < ranks.length; i++) {
    const low = ranks[i - 1], high = ranks[i];
    const bad = [...refDates].filter((d) => { const a = rate.get(`${low.id}|${input.referencePlanId}|${d}`), b = rate.get(`${high.id}|${input.referencePlanId}|${d}`); return a !== undefined && b !== undefined && b < a; }).sort();
    if (bad.length) issues.push({ severity: "error", planId: input.referencePlanId, message: `${high.code} (catégorie supérieure) moins chère que ${low.code} sur ${bad.length} nuit(s), à partir du ${fr(bad[0])}.` });
  }
  if (!input.taxes || input.taxes.pricesIncludeVat === null || input.taxes.vatPct === null) issues.push({ severity: "warning", planId: null, message: "TVA non réglée : le net HT n'est pas calculé." });
  return issues;
}
