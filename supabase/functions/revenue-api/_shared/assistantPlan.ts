/** De la question aux outils : périodes par défaut, limites dites à l'utilisateur, demande de précision. Pur. */
import { clampPeriod as clampReading, lastDay, monthPeriod, type Period, type PeriodReading } from "./assistantPeriod.ts";
import { shiftDate } from "./demandForecast.ts";
import { dayFr, monthFr } from "./assistantText.ts";
import type { Intent } from "./assistantIntents.ts";
import type { ToolKey } from "./assistantTools.ts";

export type ToolCall = { tool: ToolKey; input: Record<string, unknown> };
export type Plan = { kind: "tools"; period: Period | null; calls: ToolCall[]; notes: string[]; since: number | null } | { kind: "clarify"; text: string; choices: string[] } | { kind: "impossible"; text: string };

const DEFAULT_NIGHTS: Partial<Record<Intent, number>> = {
  position: 14, why_low: 14, decide: 30, recommendations: 30, changes: 90, pickup: 90, pace: 90, competitors: 30, competitor_changes: 30, forecast: 30, restrictions: 30, overbooking: 14, events: 90, weak_nights: 30, strong_nights: 90,
};
const clampPeriod = (p: Period, min: string, max: string, nights: number) => clampReading(p, min, max, nights)?.period ?? null;
/** Sujets qui n'existent que pour des nuits à venir. */
const FUTURE = new Set<Intent>(["why_low", "decide", "recommendations", "changes", "pickup", "pace", "competitors", "competitor_changes", "forecast", "restrictions", "overbooking", "weak_nights", "strong_nights"]);
const MAX_NIGHTS: Partial<Record<Intent, number>> = { competitors: 92, competitor_changes: 92, restrictions: 92, overbooking: 62, recommendations: 120, decide: 92, why_low: 92 };

export function planTools(intent: Intent, reading: PeriodReading, today: string): Plan {
  const notes = [...reading.assumptions], ahead = (n: number): Period => ({ from: today, to: shiftDate(today, n - 1), label: `les ${n} prochains jours` });
  const tools = (period: Period | null, calls: ToolCall[], since: number | null = null): Plan => ({ kind: "tools", period, calls, notes, since });
  const span = (p: Period) => ({ from: p.from, to: p.to }), call = (tool: ToolKey, input: Record<string, unknown> = {}): ToolCall => ({ tool, input });

  switch (intent) {
    case "missing_data": case "freshness": return tools(null, [call("rms.data_freshness")]);
    case "alerts": return tools(null, [call("rms.alerts")]);
    case "group": return tools(null, [call("rms.groups")]);
    case "channel_cost": return tools(null, [call("rms.channels")]);
    case "forecast_reliability": return tools(null, [call("rms.forecast_accuracy")]);
    case "landing": case "budget_gap": case "revenue_effect": return landingPlan(reading.period, today, notes);
    case "why_price": {
      const p = reading.period;
      if (!p || p.from !== p.to) {
        const base = p && p.to >= today ? (p.from < today ? today : p.from) : today, days = [0, 1, 2].map((i) => shiftDate(base, i)).filter((d) => !p || d <= p.to || p.to < today);
        return { kind: "clarify", text: "Un prix s'explique pour une nuit précise. Choisissez une date.", choices: days.map((d) => `Pourquoi ce prix le ${dayFr(d)} ?`) };
      }
      if (p.from < today) return { kind: "impossible", text: "Cette nuit est passée : l'explication d'un prix porte sur les nuits à venir." };
      return tools(p, [call("rms.price_explanation", { date: p.from })]);
    }
    case "compare_ly": {
      const p = reading.period;
      if (!p) return landingPlan(null, today, notes);
      if (p.to < today) return comparePast(p);
      if (p.from <= today && p.from.endsWith("-01") && p.from.slice(0, 7) === p.to.slice(0, 7)) return landingPlan(p, today, notes);
      const c = clampPeriod(p, today, shiftDate(today, 365), 366);
      if (!c) return { kind: "impossible", text: "Cette période dépasse 365 jours : aucune prévision n'est calculée aussi loin." };
      if (c.from !== p.from || c.to !== p.to) notes.push(`Comparaison limitée du ${dayFr(c.from)} au ${dayFr(c.to)}.`);
      return tools(c, [call("rms.forecast", span(c)), call("rms.pace", span(c))]);
    }
    default:
  }
  function comparePast(p: Period): Plan {
    const c = clampPeriod(p, shiftDate(today, -1095), shiftDate(today, -1), 366);
    if (!c) return { kind: "impossible", text: "Cette période remonte à plus de trois ans." };
    if (c.from !== p.from || c.to !== p.to) notes.push(`Période limitée du ${dayFr(c.from)} au ${dayFr(c.to)}.`);
    return tools(c, [call("rms.position", span(c))]);
  }

  const nights = DEFAULT_NIGHTS[intent] ?? 30, since = reading.sinceDays;
  let period = intent === "changes" ? ahead(nights) : reading.period ?? ahead(nights);
  if (intent === "changes" && reading.period && reading.period.from > today) period = reading.period;
  // « Que faire aujourd'hui ? » : aujourd'hui est le moment de la décision, pas la nuit à vendre.
  if (intent === "decide" && period.from === today && period.to === today) period = ahead(nights);
  const future = FUTURE.has(intent);
  if (future && period.to < today) {
    if (intent === "why_low") { const c = comparePast(period); return c; }
    return { kind: "impossible", text: `Cette période est passée. ${intent === "pickup" || intent === "pace" ? "La remontée et l'avance se lisent" : "Ce sujet se lit"} sur les nuits à venir.` };
  }
  const c = clampPeriod(period, future ? today : shiftDate(today, -1095), shiftDate(today, 365), MAX_NIGHTS[intent] ?? 366);
  if (!c) return { kind: "impossible", text: "Cette période est hors de l'horizon couvert : trois ans en arrière, 365 jours en avant." };
  if (c.from !== period.from || c.to !== period.to) notes.push(`Réponse limitée du ${dayFr(c.from)} au ${dayFr(c.to)}.`);
  period = c;
  const s = span(period);
  switch (intent) {
    case "why_low": return tools(period, [call("rms.position", s), call("rms.pace", s), call("rms.pickup", s), call("rms.forecast", s), call("rms.competitors", s), call("rms.restrictions", s)]);
    case "decide": return tools(period, [call("rms.recommendations", s), call("rms.alerts"), call("rms.pace", s)]);
    case "recommendations": return tools(period, [call("rms.recommendations", s)]);
    case "changes": return tools(period, [call("rms.pickup", s), call("rms.rate_changes", { since_days: Math.min(90, since ?? (reading.period && reading.period.from <= today ? 7 : 1)) }), call("rms.competitors", span(ahead(30)))], since ?? (reading.period && reading.period.from <= today ? 7 : 1));
    case "pickup": return tools(period, [call("rms.pickup", s)], since ?? 7);
    case "pace": return tools(period, [call("rms.pace", s)]);
    case "competitors": case "competitor_changes": return tools(period, [call("rms.competitors", s)], since);
    case "forecast": return tools(period, [call("rms.forecast", s)]);
    case "weak_nights": case "strong_nights": return tools(period, [call("rms.forecast", s)]);
    case "restrictions": return tools(period, [call("rms.restrictions", s)]);
    case "overbooking": return tools(period, [call("rms.overbooking", s)]);
    case "events": return tools(period, [call("rms.events", s)]);
    default: return tools(period, [call("rms.position", s), ...(period.to >= today ? [call("rms.pace", s)] : [])]);
  }
}

function landingPlan(asked: Period | null, today: string, notes: string[]): Plan {
  const y = Number(today.slice(0, 4)), current = monthPeriod(y, Number(today.slice(5, 7))), p = asked ?? current, year = Number(p.from.slice(0, 4)), month = Number(p.from.slice(5, 7));
  const wholeYear = p.from === `${year}-01-01` && p.to === `${year}-12-31`;
  if (Math.abs(year - y) > 1) return { kind: "impossible", text: "L'atterrissage est calculé pour l'an dernier, l'année en cours et l'année suivante." };
  if (wholeYear) return { kind: "tools", period: p, calls: [{ tool: "rms.landing", input: { year } }], notes, since: null };
  const m = monthPeriod(year, month);
  if (p.from !== m.from || p.to !== m.to) notes.push(`L'atterrissage se calcule par mois civil : ${monthFr(m.from)} retenu.`);
  if (!asked && lastDay(y, Number(today.slice(5, 7))) - Number(today.slice(8)) < 3) notes.push("Le mois en cours se termine : demandez aussi le mois suivant.");
  return { kind: "tools", period: m, calls: [{ tool: "rms.landing", input: { year, month } }], notes, since: null };
}
