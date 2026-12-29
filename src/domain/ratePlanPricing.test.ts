import test from "node:test";
import assert from "node:assert/strict";
import { checkRatePlans, DEFAULT_SETTINGS, derivationChain, priceWaterfall, type PlanSettings, type TaxSettings, type WaterfallInput } from "../../supabase/functions/revenue-api/_shared/ratePlanPricing.ts";
import { detectCycle, type RatePlanRule } from "./tariffRules";

const rule = (id: string, ref: string | null, over: Partial<RatePlanRule> = {}): RatePlanRule => ({
  ratePlanId: id, code: id.toUpperCase(), name: id, isActive: true, planNature: ref ? "derived" : "reference", referenceRatePlanId: ref, calculationMode: ref ? "percent_minus" : null,
  variationValue: ref ? 10 : null, roundingRule: "nearest_euro", floorAmount: null, ceilingAmount: null, relationActive: true, ...over,
});
const settings = (over: Partial<PlanSettings> = {}): PlanSettings => ({ ...DEFAULT_SETTINGS, ...over });
const taxes: TaxSettings = { pricesIncludeVat: true, vatPct: 10, touristTaxMode: "fixed", touristTaxValue: 2.6, touristTaxCap: null, touristTaxChildren: false };
const input = (over: Partial<WaterfallInput> = {}): WaterfallInput => ({
  baseRate: 200, decimals: 2, chain: [rule("bar", null), rule("nrf", "bar")], settings: settings(), differential: null, adults: 2, children: 0, nights: 1,
  taxes, commission: { code: "ota", label: "OTA", pct: 15, basis: "ttc" }, directSale: false, ...over,
});

test("chaîne : cycle, profondeur maximale, plan manquant", () => {
  const cyc = [rule("a", "b"), rule("b", "c"), rule("c", "a")];
  assert.deepEqual(detectCycle(cyc), ["a", "b", "c", "a"]);
  assert.equal(derivationChain("a", cyc).ok, false);
  const long = [rule("p0", null), ...Array.from({ length: 6 }, (_, i) => rule(`p${i + 1}`, `p${i}`))];
  const five = derivationChain("p5", long);
  assert.ok(five.ok && five.chain.length === 6);
  assert.equal(derivationChain("p6", long).ok, false);
  assert.equal(derivationChain("x", [rule("x", "absent")]).ok, false);
});

test("cascade de prix : BAR → plan → supplément → commission → net → HT", () => {
  const w = priceWaterfall(input({ settings: settings({ supplements: [{ name: "Petit-déjeuner", amount: 15, basis: "per_person_night", vatPct: 10 }] }) }));
  assert.equal(w.ok, true);
  assert.equal(w.sellingPrice, 210); // 200 − 10 % + 2 × 15
  assert.equal(w.commission, 31.5); assert.equal(w.netOfCommission, 178.5);
  assert.equal(w.vat, 19.09); assert.equal(w.netExcludingVat, 159.41);
  assert.equal(w.touristTax, 5.2); assert.equal(w.guestTotal, 215.2);
});

test("tarifs saisis HT, commission sur HT, taxe proportionnelle plafonnée", () => {
  const w = priceWaterfall(input({ taxes: { ...taxes, pricesIncludeVat: false, touristTaxMode: "percent", touristTaxValue: 5, touristTaxCap: 3 }, commission: { code: "x", label: "X", pct: 10, basis: "ht" } }));
  assert.equal(w.sellingPrice, 180); assert.equal(w.commission, 18); assert.equal(w.netExcludingVat, 162); assert.equal(w.vat, 18);
  assert.equal(w.touristTax, 6); // 90 HT/pers. × 5 % = 4,50, plafonné à 3 × 2
});

test("réglages manquants : null et motif, jamais une valeur supposée", () => {
  const w = priceWaterfall(input({ taxes: null, commission: null }));
  assert.equal(w.sellingPrice, 180); assert.equal(w.netExcludingVat, null); assert.equal(w.commission, null); assert.equal(w.touristTax, null);
  assert.equal(w.unavailable.length, 3);
  const mixed = priceWaterfall(input({ settings: settings({ supplements: [{ name: "Dîner", amount: 30, basis: "per_adult_night", vatPct: null }] }) }));
  assert.equal(mixed.netExcludingVat, null);
  const direct = priceWaterfall(input({ commission: null, directSale: true }));
  assert.equal(direct.commission, 0); assert.equal(direct.netOfCommission, 180);
});

test("occupation : simple, adulte supplémentaire, enfant ; supplément par séjour réparti", () => {
  const s = settings({ singleAdjustMode: "percent", singleAdjustValue: 10, extraAdultAmount: 25, extraChildAmount: 0, supplements: [{ name: "Ménage", amount: 30, basis: "per_stay", vatPct: 20 }] });
  assert.equal(priceWaterfall(input({ settings: s, adults: 1, nights: 3 })).sellingPrice, 172); // 162 + 10
  assert.equal(priceWaterfall(input({ settings: s, adults: 3, children: 1, nights: 3 })).sellingPrice, 215); // 180 + 25 + 0 + 10
});

test("arrondi puis bornes du plan : contrôle sur le prix arrondi", () => {
  const chain = (floor: number) => [rule("bar", null), rule("nrf", "bar", { variationValue: 7, roundingRule: "nearest_5", floorAmount: floor })];
  assert.equal(priceWaterfall(input({ baseRate: 200, chain: chain(185) })).sellingPrice, 185); // 186 → 185
  assert.equal(priceWaterfall(input({ baseRate: 200, chain: chain(186) })).ok, false);
  assert.equal(priceWaterfall(input({ baseRate: 0 })).ok, false);
});

test("écart de typologie appliqué avant les plans", () => {
  const w = priceWaterfall(input({ differential: { roomTypeId: "s", referenceRoomTypeId: "d", mode: "fixed_plus", value: 40, rounding: "nearest_euro" } }));
  assert.equal(w.sellingPrice, 216);
});

test("contrôles : NRF ≥ flexible, catégorie supérieure moins chère, délais manquants", () => {
  const rules = [rule("bar", null), rule("nrf", null, { planNature: "independent" }), rule("eb", "bar", { calculationMode: "percent_plus" })];
  const issues = checkRatePlans({
    today: "2027-01-01", decimals: 2, rules, commissions: [], taxes, referencePlanId: "bar",
    settings: new Map([["bar", settings({ planType: "bar", channels: ["booking"] })], ["nrf", settings({ planType: "nrf" })], ["eb", settings({ planType: "early_booking", validTo: "2026-12-01" })]]),
    roomRanks: [{ id: "std", code: "STD", rank: 1 }, { id: "sup", code: "SUP", rank: 2 }],
    rates: [["std", "bar", 100], ["sup", "bar", 95], ["std", "nrf", 100]].map(([r, p, v]) => ({ roomTypeId: r as string, ratePlanId: p as string, stayDate: "2027-02-01", rate: v as number })),
  });
  const text = issues.map((i) => i.message).join("\n");
  assert.match(text, /non remboursable au prix du flexible/);
  assert.match(text, /SUP \(catégorie supérieure\) moins chère que STD/);
  assert.match(text, /sans délai minimum/); assert.match(text, /Validité dépassée/); assert.match(text, /même prix ou plus cher/); assert.match(text, /Commission non saisie pour : booking/);
});
