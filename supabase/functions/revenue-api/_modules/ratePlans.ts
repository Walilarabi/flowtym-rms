/** Plans tarifaires : plan, dérivation, attributs commerciaux, taxes, commissions, écarts de typologie, contrôles. */
import { addDays, cellKey } from "../_shared/rateCalendar.ts";
import { checkRatePlans, PLAN_TYPES, type SupplementBasis } from "../_shared/ratePlanPricing.ts";
import { currencyDecimals } from "../_shared/tariffRules.ts";
import { loadRateWindow, rateError, settingsOf } from "./lib/rateWindow.ts";
import { hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type HotelModule, type ModuleResult } from "./types.ts";

// deno-lint-ignore no-explicit-any
type Json = any;
const text = (v: unknown, max: number): string | null => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
const num = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;
const BASES: SupplementBasis[] = ["per_room_night", "per_adult_night", "per_person_night", "per_stay"];

async function read(ctx: HotelContext): Promise<ModuleResult> {
  const today = hotelToday(ctx.now(), ctx.hotel.timezone), to = addDays(today, 89);
  const win = await loadRateWindow(ctx, today, to, { market: false });
  if (!win.ok) return win.result;
  const { config: c, cells } = win.value;
  const rates = [...cells].flatMap(([key, s]) => { const [roomTypeId, ratePlanId, stayDate] = key.split("|"); return s.rate === null ? [] : [{ roomTypeId, ratePlanId, stayDate, rate: s.rate }]; });
  // Tarif de départ de l'aperçu : première nuit à venir où la référence a un tarif, par typologie.
  const samples = c.roomTypes.map((t) => { for (let d = today; d <= to; d = addDays(d, 1)) { const rate = c.referencePlanId ? cells.get(cellKey(t.id, c.referencePlanId, d))?.rate : null; if (rate) return { roomTypeId: t.id, stayDate: d, rate }; } return { roomTypeId: t.id, stayDate: null, rate: null }; });
  return ok({
    today, currency: ctx.hotel.currency, decimals: currencyDecimals(ctx.hotel.currency), canEdit: isManager(ctx.profile), referencePlanId: c.referencePlanId, roomTypes: c.roomTypes,
    plans: c.plans.map((p) => ({ ...p, rule: c.rules.find((r) => r.ratePlanId === p.id), settings: settingsOf(c, p.id) })),
    taxes: c.taxes, commissions: c.commissionRows.map((x: Json) => ({ code: x.channel_code, label: x.label, pct: Number(x.commission_pct), basis: x.commission_basis, isActive: x.is_active })),
    differentials: c.differentialRows.map((d: Json) => ({ roomTypeId: d.room_type_id, rank: d.category_rank, referenceRoomTypeId: d.reference_room_type_id, mode: d.calculation_mode, value: d.variation_value === null ? null : Number(d.variation_value), rounding: d.rounding_rule, isActive: d.is_active })),
    samples, checkedNights: 90,
    issues: checkRatePlans({ today, decimals: currencyDecimals(ctx.hotel.currency), rules: c.rules, settings: c.settings, commissions: c.commissions, taxes: c.taxes, rates, referencePlanId: c.referencePlanId, roomRanks: c.roomTypes.filter((r) => r.isActive).map((r) => ({ id: r.id, code: r.code, rank: r.rank })) }),
  });
}

async function save(ctx: HotelContext, b: Json): Promise<ModuleResult> {
  const p = b?.plan ?? {}, r = b?.rule ?? {}, s = b?.settings ?? {};
  if (!text(p.code, 30) || !text(p.name, 120)) return ko("Code et nom du plan obligatoires", 422);
  if (!PLAN_TYPES.includes(s.planType)) return ko("Type de plan inconnu", 422);
  for (const d of [s.validFrom, s.validTo]) if (d && !isIsoDate(d)) return ko("Date de validité invalide", 422);
  if (s.validFrom && s.validTo && s.validFrom > s.validTo) return ko("La validité se termine avant de commencer", 422);
  if (num(s.minLeadDays) !== null && num(s.maxLeadDays) !== null && s.minLeadDays > s.maxLeadDays) return ko("Délai de réservation minimum supérieur au maximum", 422);
  if (r.planNature === "derived" && (!r.referenceRatePlanId || !r.calculationMode || num(r.variationValue) === null)) return ko("Un plan dérivé exige une référence, un mode et une valeur", 422);
  const supplements = Array.isArray(s.supplements) ? s.supplements : [];
  if (supplements.length > 20 || !supplements.every((x: Json) => text(x?.name, 80) && num(x.amount) !== null && x.amount >= 0 && BASES.includes(x.basis) && (x.vatPct === null || (num(x.vatPct) !== null && x.vatPct >= 0 && x.vatPct <= 50)))) return ko("Supplément invalide : nom, montant positif, base de calcul et TVA (0 à 50 %) attendus", 422);
  const derived = r.planNature === "derived", single = ["amount", "percent"].includes(s.singleAdjustMode) ? s.singleAdjustMode : "none";
  const { data, error } = await ctx.supabase.rpc("save_rate_plan", {
    p_hotel_id: ctx.hotel.id, p_reason: text(b.reason, 500), p_rule_version: r.version ?? null, p_settings_version: s.version ?? null,
    p_plan: { id: p.id ?? null, code: text(p.code, 30), name: text(p.name, 120), room_type_id: p.roomTypeId ?? null, refundable: typeof p.refundable === "boolean" ? p.refundable : null, meal_plan: text(p.mealPlan, 60), is_public: p.isPublic !== false, is_active: p.isActive !== false },
    p_rule: { plan_nature: r.planNature ?? "independent", reference_rate_plan_id: derived ? r.referenceRatePlanId : null, calculation_mode: derived ? r.calculationMode : null, variation_value: derived ? r.variationValue : null, rounding_rule: r.roundingRule ?? "none",
      floor_amount: num(r.floorAmount), ceiling_amount: num(r.ceilingAmount), relation_active: r.relationActive !== false, breakfast_included: r.breakfastIncluded === true, cancellation_policy: text(r.cancellationPolicy, 120), min_stay_default: num(r.minStayDefault) },
    p_settings: { plan_type: s.planType, valid_from: s.validFrom || null, valid_to: s.validTo || null, min_lead_days: num(s.minLeadDays), max_lead_days: num(s.maxLeadDays), max_stay_default: num(s.maxStayDefault), channels: Array.isArray(s.channels) ? s.channels.filter((c: unknown) => typeof c === "string") : [],
      base_adults: num(s.baseAdults) ?? 2, single_adjust_mode: single, single_adjust_value: single === "none" ? null : num(s.singleAdjustValue), extra_adult_amount: num(s.extraAdultAmount), extra_child_amount: num(s.extraChildAmount),
      supplements: supplements.map((x: Json) => ({ name: text(x.name, 80), amount: x.amount, basis: x.basis, vatPct: x.vatPct })) },
  });
  return error ? rateError(error, "Enregistrement du plan") : ok({ id: data });
}

async function savePricing(ctx: HotelContext, b: Json): Promise<ModuleResult> {
  const t = b?.taxes ?? {}, commissions = b?.commissions, differentials = b?.differentials;
  if (!Array.isArray(commissions) || commissions.length > 40 || !Array.isArray(differentials) || differentials.length > 200) return ko("commissions et differentials attendus");
  if (new Set(commissions.map((c: Json) => c?.code)).size !== commissions.length) return ko("Deux commissions portent le même code de canal", 422);
  if (!commissions.every((c: Json) => /^[a-z0-9_]{2,40}$/.test(c?.code ?? "") && text(c.label, 80) && num(c.pct) !== null && c.pct >= 0 && c.pct < 100)) return ko("Commission invalide : nom du canal et taux de 0 à 99,99 % attendus", 422);
  const { data, error } = await ctx.supabase.rpc("save_rate_pricing_settings", {
    p_hotel_id: ctx.hotel.id, p_expected_version: t.version ?? null, p_reason: text(b.reason, 500),
    p_taxes: { prices_include_vat: typeof t.pricesIncludeVat === "boolean" ? t.pricesIncludeVat : null, vat_pct: num(t.vatPct), tourist_tax_mode: t.touristTaxMode ?? "unknown", tourist_tax_value: ["fixed", "percent"].includes(t.touristTaxMode) ? num(t.touristTaxValue) : null, tourist_tax_cap: num(t.touristTaxCap), tourist_tax_children: t.touristTaxChildren === true },
    p_commissions: commissions.map((c: Json) => ({ channel_code: c.code, label: text(c.label, 80), commission_pct: c.pct, commission_basis: c.basis === "ht" ? "ht" : "ttc", is_active: c.isActive !== false })),
    p_differentials: differentials.map((d: Json) => ({ room_type_id: d.roomTypeId, category_rank: num(d.rank), reference_room_type_id: d.referenceRoomTypeId || null, calculation_mode: d.referenceRoomTypeId ? d.mode : null, variation_value: d.referenceRoomTypeId ? num(d.value) : null, rounding_rule: d.rounding ?? "nearest_euro", is_active: d.isActive !== false })),
  });
  return error ? rateError(error, "Enregistrement des réglages de prix") : ok({ version: data.version });
}

export const ratePlansModule: HotelModule = async (ctx) => {
  if (ctx.method === "GET") return ctx.path === "" ? await read(ctx) : null;
  if (!["save", "pricing-settings"].includes(ctx.path)) return null;
  if (!isManager(ctx.profile)) return ko("Droits Revenue Manager ou administrateur requis pour modifier les plans", 403);
  const b = await ctx.readJson().catch(() => null);
  return ctx.path === "save" ? await save(ctx, b) : await savePricing(ctx, b);
};
