/** Portefeuille multi-hôtels : /org/portfolio/… Contrat : docs/api/portfolio.md. La RLS décide des hôtels visibles. */
import { daysInMonth, monthEnd, shiftMonth, type Performance } from "../_shared/budgetForecast.ts";
import { shiftDate } from "../_shared/demandForecast.ts";
import type { Components, HotelSummary } from "../_shared/portfolio.ts";
import { loadBudgetReferences } from "./budgets.ts";
import { loadLandingNights } from "./lib/budgetLanding.ts";
import { dbError, hotelToday, isIsoDate, isManager, ko, ok, type HotelContext, type ModuleHotel, type OrgContext, type OrgModule } from "./types.ts";

const HOTEL_COLUMNS = "id,organization_id,name,city,room_count,timezone,currency,rate_floor,rate_ceiling,max_rate_change_pct,segment";
/** Hôtels par appel : l'interface enchaîne de petits lots, pour rester loin de la limite de calcul d'une fonction Edge. */
export const MAX_HOTELS_PER_CALL = 2;
const CONCURRENCY = 2;
const PERIODS = ["month", "next_month", "next30", "next90"] as const;
type Period = (typeof PERIODS)[number];
const CURRENCY = /^[A-Z]{3}$/;

function range(period: Period, today: string): { from: string; to: string; wholeMonths: string[] } {
  const month = `${today.slice(0, 7)}-01`;
  if (period === "month") return { from: month, to: monthEnd(month), wholeMonths: [month] };
  if (period === "next_month") { const n = shiftMonth(month, 1); return { from: n, to: monthEnd(n), wholeMonths: [n] }; }
  return { from: today, to: shiftDate(today, period === "next30" ? 29 : 89), wholeMonths: [] };
}
const NONE: Components = { rooms: null, revenue: null, capacity: null };

async function summarize(ctx: OrgContext, hotel: ModuleHotel, period: Period): Promise<HotelSummary & { period: { from: string; to: string }; ms: number }> {
  const started = performance_now();
  const hotelCtx = { ...ctx, hotel } as HotelContext;
  const today = hotelToday(ctx.now(), hotel.timezone), r = range(period, today);
  const base = { hotelId: hotel.id, name: hotel.name, currency: hotel.currency, roomCount: hotel.room_count, period: { from: r.from, to: r.to } };
  const [load, refs] = await Promise.all([
    loadLandingNights(hotelCtx, r.from, r.to, { withLastYear: true }),
    r.wholeMonths.length ? loadBudgetReferences(hotelCtx, r.wholeMonths) : Promise.resolve(null),
  ]);
  if (!load.ok) {
    return { ...base, current: NONE, landing: NONE, lastYear: NONE, budget: NONE, pickup7: null, pickupRevenue7: null, freshness: { reservationsAsOf: null, historyAsOf: null }, alerts: [String(load.result.body.error ?? "Lecture impossible")], ms: performance_now() - started };
  }
  const { nights, positions, sources } = load.value;
  const total = (known: boolean, rooms: number, revenue: number, capacity: number): Components => known ? { rooms: Math.round(rooms * 100) / 100, revenue: Math.round(revenue * 100) / 100, capacity } : NONE;
  const sum = <T>(list: T[], f: (x: T) => number | null) => list.reduce((s, x) => s + (f(x) ?? 0), 0);
  const cap = sum(nights, (n) => n.capacity), capKnown = nights.every((n) => n.capacity !== null);
  const landed = nights.map((n) => n.past ? { rooms: n.rooms, revenue: n.revenue } : { rooms: n.p50, revenue: n.forecastRevenue });
  const budget = refs?.ok ? r.wholeMonths.map((m) => refs.budget.months.get(m) ?? null) : [];
  const budgetKnown = budget.length > 0 && budget.every((b) => b !== null && b.revenue !== null);
  const future = positions.filter((n) => !n.past), pickups = future.filter((n) => n.pickup7 !== null);
  const alerts: string[] = [];
  const pastMissing = nights.filter((n) => n.past && n.rooms === null).length, noForecast = nights.filter((n) => !n.past && (n.p50 === null || n.forecastRevenue === null)).length;
  if (hotel.room_count === null) alerts.push("Nombre de chambres non renseigné");
  if (pastMissing) alerts.push(`${pastMissing} nuit(s) passée(s) sans réalisé`);
  if (future.length && sources.reservations === null) alerts.push("Carnet indisponible : aucune source de réservations complète");
  else if (sources.reservationsAsOf && ctx.now().getTime() - Date.parse(sources.reservationsAsOf) > 48 * 3_600_000) alerts.push("Dernier export de réservations de plus de 48 h");
  const noRevenue = nights.filter((n) => n.rooms !== null && n.revenue === null).length;
  if (noRevenue) alerts.push(`CA inconnu pour ${noRevenue} nuit(s) au carnet`);
  if (noForecast) alerts.push(`Prévision absente pour ${noForecast} nuit(s)`);
  if (r.wholeMonths.length && !budgetKnown) alerts.push("Aucun budget pour ce mois");
  if (positions.some((n) => n.lastYear === null)) alerts.push("Comparaison N-1 incomplète");
  return {
    ...base,
    current: noRevenue ? { ...total(capKnown && nights.every((n) => n.rooms !== null), sum(nights, (n) => n.rooms), 0, cap), revenue: null }
      : total(capKnown && nights.every((n) => n.rooms !== null), sum(nights, (n) => n.rooms), sum(nights, (n) => n.revenue), cap),
    landing: total(capKnown && landed.every((n) => n.rooms !== null && n.revenue !== null), sum(landed, (n) => n.rooms), sum(landed, (n) => n.revenue), cap),
    lastYear: total(positions.length > 0 && positions.every((n) => n.lastYear !== null && n.lastYear.revenue !== null), sum(positions, (n) => n.lastYear?.rooms ?? null), sum(positions, (n) => n.lastYear?.revenue ?? null), sum(positions, (n) => n.lastYear?.capacity ?? null)),
    budget: budgetKnown ? { rooms: sum(budget as Performance[], (b) => b.rooms), revenue: sum(budget as Performance[], (b) => b.revenue), capacity: hotel.room_count === null ? null : sum(r.wholeMonths, (m) => Number(hotel.room_count) * daysInMonth(m)) } : NONE,
    pickup7: pickups.length ? sum(pickups, (n) => n.pickup7) : null, pickupRevenue7: pickups.length && pickups.every((n) => n.pickupRevenue7 !== null) ? Math.round(sum(pickups, (n) => n.pickupRevenue7) * 100) / 100 : null,
    freshness: { reservationsAsOf: sources.reservationsAsOf, historyAsOf: sources.historyAsOf }, alerts, ms: performance_now() - started,
  };
}
const performance_now = () => Math.round(globalThis.performance.now());

/** Au plus `limit` hôtels lus en même temps : la base n'est jamais saturée par un portefeuille. */
export async function mapBounded<T, R>(items: T[], limit: number, f: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await f(items[i]); } }));
  return out;
}

export const portfolioModule: OrgModule = async (ctx) => {
  const { supabase, profile, method, path, searchParams } = ctx;
  if (method === "GET" && path === "hotels") {
    const [hotels, rates] = await Promise.all([
      supabase.from("hotels").select(`${HOTEL_COLUMNS},is_active`).order("name").limit(1000),
      supabase.from("organization_fx_rates").select("id,base_currency,quote_currency,rate,rate_date,source,created_at,users(full_name)").order("rate_date", { ascending: false }).order("created_at", { ascending: false }).limit(500),
    ]);
    if (hotels.error) return dbError(hotels.error, "Lecture des hôtels");
    if (rates.error) return dbError(rates.error, "Lecture des taux");
    return ok({ asOf: ctx.now().toISOString(), canManageRates: isManager(profile) && profile.organization_id !== null, maxHotelsPerCall: MAX_HOTELS_PER_CALL,
      hotels: (hotels.data ?? []).filter((h: { is_active: boolean | null }) => h.is_active !== false).map((h: ModuleHotel & { city: string | null }) => ({ id: h.id, name: h.name, city: h.city, currency: h.currency, roomCount: h.room_count })),
      rates: (rates.data ?? []).map((r: Record<string, unknown>) => ({ ...r, rate: Number(r.rate), users: undefined, author: (r.users as { full_name?: string } | null)?.full_name ?? null })) });
  }
  if (method === "GET" && path === "summary") {
    const period = (searchParams.get("period") ?? "month") as Period, ids = [...new Set((searchParams.get("ids") ?? "").split(",").filter(Boolean))];
    if (!PERIODS.includes(period)) return ko("Période inconnue");
    if (!ids.length || ids.some((i) => !/^[0-9a-f-]{36}$/i.test(i))) return ko("Paramètre ids obligatoire");
    if (ids.length > MAX_HOTELS_PER_CALL) return ko(`${MAX_HOTELS_PER_CALL} hôtels au plus par appel`, 413);
    const { data, error } = await supabase.from("hotels").select(HOTEL_COLUMNS).in("id", ids);
    if (error) return dbError(error, "Lecture des hôtels");
    // Un hôtel hors périmètre est simplement absent de la réponse.
    const hotels = await mapBounded((data ?? []) as ModuleHotel[], CONCURRENCY, (h) => summarize(ctx, h, period));
    return ok({ period, computedAt: ctx.now().toISOString(), hotels, notFound: ids.length - hotels.length });
  }
  if (method === "POST" && path === "fx-rates") {
    if (!isManager(profile)) return ko("Action non autorisée pour votre rôle", 403);
    if (!profile.organization_id) return ko("Les taux appartiennent à une organisation : utilisez un compte rattaché à l'une d'elles.", 422);
    const b = await ctx.readJson().catch(() => null) ?? {};
    const base = String(b.base ?? "").toUpperCase(), quote = String(b.quote ?? "").toUpperCase(), rate = Number(b.rate), source = typeof b.source === "string" ? b.source.trim() : "";
    if (!CURRENCY.test(base) || !CURRENCY.test(quote) || base === quote) return ko("Deux codes devise ISO différents sont attendus (EUR, CHF…)");
    if (!Number.isFinite(rate) || rate <= 0 || rate > 1e9) return ko("Taux invalide");
    if (!isIsoDate(b.date) || b.date > shiftDate(ctx.now().toISOString().slice(0, 10), 1)) return ko("Date du taux invalide ou future");
    if (source.length < 2 || source.length > 120) return ko("Indiquez la source du taux (2 à 120 caractères)");
    const { data, error } = await supabase.from("organization_fx_rates").insert({ organization_id: profile.organization_id, base_currency: base, quote_currency: quote, rate, rate_date: b.date, source, created_by: profile.id }).select("id").single();
    return error ? dbError(error, "Enregistrement du taux") : ok({ id: data.id }, 201);
  }
  return null;
};
