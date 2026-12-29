/**
 * « À traiter aujourd'hui » : fusion classée des alertes, occasions de prix, recommandations à
 * échéance et options de groupe. Pur et déterministe : mêmes entrées, même liste, même ordre.
 * Une seule échelle de 0 à 100, celle des alertes (scoreAlert) : ampleur 50, urgence 30, preuve 20.
 * Classement : score décroissant, puis première nuit, puis clé. Trois lignes au plus par règle.
 */
import { mondayOf, priorityOf, scoreAlert, type AlertInput, type AlertPriority } from "./alertDetectors.ts";
import { daysBetween } from "./demandForecast.ts";
import { calculateMedian, calculateOccupancyPct, calculatePublishedRateIndex } from "./kpi.ts";

/** Seuils des occasions. Hypothèses de départ, documentées, non calées sur un hôtel réel. */
export const OPPORTUNITY = { strongPct: 80, lowIndex: 95, softPct: 55, softLeadDays: 45, highIndex: 105, minCompset: 3, groupOptionDays: 7 } as const;
export const MAX_PRIORITIES = 8;
const MAX_PER_RULE = 3;
/** Une occasion ne passe pas devant un risque critique : même plafond que les alertes favorables. */
const OPPORTUNITY_CAP = 74;

export type PriorityKind = "alert" | "raise" | "soft" | "recommendation" | "group";
export type PriorityItem = {
  key: string; kind: PriorityKind; rule: string; score: number; priority: AlertPriority; title: string; reason: string;
  figures: Array<{ label: string; value: string }>; from: string | null; to: string | null; tab: string; nature: "observed" | "computed" | "forecast"; source: string; asOf: string | null;
};
export type StoredAlert = { id: string; rule_code: string; score: number; priority: AlertPriority; title: string; summary: string; facts: Array<{ label: string; value: string }>; stay_from: string | null; stay_to: string | null; target_tab: string; nature: "observed" | "computed" | "forecast"; source: string; data_as_of: string | null; status: string };
export type GroupOption = { id: string; name: string; arrival: string; departure: string; roomNights: number; peakRooms: number; optionDate: string | null; status: string };

const nf = (v: number, d = 0) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: d }).format(v);
const day = (iso: string) => new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const span = (a: string, b: string, n: number) => n === 1 ? `le ${day(a)}` : daysBetween(a, b) + 1 === n ? `${n} nuits du ${day(a)} au ${day(b)}` : `${n} nuits entre le ${day(a)} et le ${day(b)}`;
const isWeekend = (iso: string) => [5, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());
const uncovered = (alerts: StoredAlert[], rule: string) => (date: string) => !alerts.some((a) => a.rule_code === rule && a.stay_from !== null && a.stay_from <= date && (a.stay_to ?? a.stay_from) >= date);

type Input = Pick<AlertInput, "today" | "asOf" | "currency" | "nights" | "forecast" | "ownReference" | "ownReferenceLabel" | "compset" | "compsetAsOf">;
type Hit = { date: string; occ: number; own: number; ref: number; gapPct: number; remaining: number; magnitude: number };
export type Opportunities = { items: PriorityItem[]; unavailable: string | null };
/**
 * Hausse à étudier : prévision ≥ 80 %, chambres libres, tarif sous 95 % de la médiane concurrente
 * (à défaut de compset : sous la médiane des tarifs de l'hôtel pour le même type de jour).
 * Nuit creuse : à 45 jours ou moins, prévision < 55 % et tarif au-dessus de 105 % de cette référence.
 * Les nuits déjà couvertes par une alerte de même sens sont retirées.
 */
export function findOpportunities(input: Input, alerts: StoredAlert[]): Opportunities {
  if (!input.forecast) return { items: [], unavailable: "Prévision indisponible" };
  if (!input.ownReference.size) return { items: [], unavailable: `Aucun tarif ${input.ownReferenceLabel} dans le calendrier` };
  const position = new Map(input.nights.map((n) => [n.date, n])), market = new Map(input.compset.map((c) => [c.date, c]));
  const usual = (weekend: boolean) => calculateMedian([...input.ownReference].filter(([d]) => isWeekend(d) === weekend).map(([, r]) => r));
  const own = { true: usual(true), false: usual(false) };
  const raise: Array<Hit & { market: boolean }> = [], soft: Array<Hit & { market: boolean }> = [];
  for (const f of input.forecast) {
    const rate = input.ownReference.get(f.date), p = position.get(f.date), leadDays = daysBetween(input.today, f.date);
    if (f.p50 === null || !rate || !p || p.rooms === null || !f.capacity || leadDays < 0) continue;
    const occ = calculateOccupancyPct(Math.min(f.p50, f.capacity), f.capacity) as number, m = market.get(f.date), useMarket = !!m && m.median !== null && m.available >= OPPORTUNITY.minCompset;
    const ref = useMarket ? m!.median as number : own[`${isWeekend(f.date)}`], index = ref === null ? null : calculatePublishedRateIndex(rate, ref), remaining = f.capacity - p.rooms - (p.heldRooms ?? 0);
    if (ref === null || index === null || remaining <= 0) continue;
    const hit = { date: f.date, occ, own: rate, ref, gapPct: index - 100, remaining, market: useMarket };
    if (occ >= OPPORTUNITY.strongPct && index < OPPORTUNITY.lowIndex) raise.push({ ...hit, magnitude: Math.min(1, 0.3 + (100 - index) / 50 + (occ - OPPORTUNITY.strongPct) / 60) });
    else if (leadDays <= OPPORTUNITY.softLeadDays && occ < OPPORTUNITY.softPct && index > OPPORTUNITY.highIndex) soft.push({ ...hit, magnitude: Math.min(1, 0.3 + (index - 100) / 60 + (OPPORTUNITY.softPct - occ) / 80) });
  }
  const build = (kind: "raise" | "soft", hits: typeof raise, keep: (d: string) => boolean): PriorityItem[] => {
    const weeks = new Map<string, typeof raise>();
    for (const h of hits) if (keep(h.date)) { const w = mondayOf(h.date), l = weeks.get(w); if (l) l.push(h); else weeks.set(w, [h]); }
    return [...weeks].map(([week, list]) => {
      const worst = list.reduce((a, b) => b.magnitude > a.magnitude ? b : a), from = list[0].date, to = list[list.length - 1].date;
      const score = Math.min(OPPORTUNITY_CAP, scoreAlert(worst.magnitude, daysBetween(input.today, from), "forecast").score);
      const reference = worst.market ? "médiane concurrente" : `tarif habituel ${isWeekend(worst.date) ? "du week-end" : "de semaine"}`;
      return {
        key: `${kind}:${week}`, kind, rule: kind, score, priority: priorityOf(score), from, to, tab: "ratecalendar", nature: "forecast" as const,
        title: kind === "raise" ? `Demande forte, tarif bas : ${span(from, to, list.length)}` : `Demande faible, tarif élevé : ${span(from, to, list.length)}`,
        reason: kind === "raise"
          ? `Le ${day(worst.date)}, l'hôtel devrait se remplir avec un tarif sous sa référence. Une hausse est à étudier sur ${worst.remaining === 1 ? "la dernière chambre libre" : `les ${nf(worst.remaining)} chambres libres`}.`
          : `Le ${day(worst.date)}, le remplissage prévu reste bas alors que le tarif dépasse sa référence. Une offre ciblée est à étudier.`,
        figures: [
          { label: "Occupation prévue", value: `${nf(worst.occ)} %` },
          { label: `Tarif ${input.ownReferenceLabel}`, value: `${nf(worst.own)} ${input.currency}` },
          { label: reference.charAt(0).toUpperCase() + reference.slice(1), value: `${nf(worst.ref)} ${input.currency} (${worst.gapPct > 0 ? "+" : "−"}${nf(Math.abs(worst.gapPct))} %)` },
        ],
        source: worst.market ? "Prévision FLOWTYM, calendrier tarifaire et relevés concurrents" : "Prévision FLOWTYM et calendrier tarifaire", asOf: worst.market ? input.compsetAsOf : input.asOf,
      };
    });
  };
  return { items: [...build("raise", raise, uncovered(alerts, "compset_gap")), ...build("soft", soft, uncovered(alerts, "low_occupancy"))], unavailable: null };
}

export function groupPriorities(groups: GroupOption[], today: string, roomCount: number | null, asOf: string): PriorityItem[] {
  return groups.filter((g) => g.status === "option" && g.optionDate !== null && g.departure > today && daysBetween(today, g.optionDate) <= OPPORTUNITY.groupOptionDays).map((g) => {
    const left = daysBetween(today, g.optionDate as string), weight = roomCount ? Math.min(1, g.peakRooms / roomCount) : 0.3;
    // Une option dépassée bloque des chambres sans engagement : jamais sous « haute ».
    const score = Math.max(left < 0 ? 60 : 0, scoreAlert(0.4 + 0.6 * weight, Math.max(0, left), "observed").score);
    return {
      key: `group:${g.id}`, kind: "group" as const, rule: "group", score, priority: priorityOf(score), from: g.arrival, to: g.departure, tab: "groups", nature: "observed" as const, source: "Dossiers de groupe FLOWTYM", asOf,
      title: left < 0 ? `Option dépassée : ${g.name}` : left === 0 ? `Option à lever aujourd'hui : ${g.name}` : `Option à lever dans ${left} jour(s) : ${g.name}`,
      reason: left < 0 ? "La date d'option est passée et les chambres restent bloquées. Confirmez ou libérez le bloc." : "Relancez le client, puis confirmez ou libérez le bloc.",
      figures: [{ label: "Date d'option", value: day(g.optionDate as string) }, { label: "Bloc", value: `${nf(g.roomNights)} nuitées, ${nf(g.peakRooms)} chambres au plus` }, { label: "Arrivée", value: day(g.arrival) }],
    };
  });
}

/** Repli si les alertes n'ont pas encore été évaluées : la règle « recommandations à échéance » fait foi sinon. */
export function expiringRecommendations(input: Pick<AlertInput, "today" | "asOf" | "recommendations" | "thresholds">, alerts: StoredAlert[]): PriorityItem[] {
  if (alerts.some((a) => a.rule_code === "recommendations_expiring")) return [];
  const limit = input.thresholds.recommendationLeadDays;
  const due = input.recommendations.filter((r) => r.deltaPct !== null && r.deltaPct !== 0 && r.stayDate >= input.today && (daysBetween(input.today, r.stayDate) <= limit || (r.validUntil !== null && Date.parse(r.validUntil) - Date.parse(input.asOf) <= limit * 86_400_000)));
  if (!due.length) return [];
  const dates = due.map((r) => r.stayDate).sort(), max = Math.max(...due.map((r) => Math.abs(r.deltaPct as number)));
  const score = scoreAlert(0.2 + max / 25, daysBetween(input.today, dates[0]), "computed").score;
  return [{
    key: "recommendations", kind: "recommendation", rule: "recommendations_expiring", score, priority: priorityOf(score), title: `${nf(due.length)} recommandation(s) de tarif à décider`,
    reason: "L'arrivée approche ou la validité s'achève. Acceptez, modifiez ou refusez chaque proposition.", figures: [{ label: "Première nuit", value: day(dates[0]) }, { label: "Écart maximal proposé", value: `${nf(max, 1)} %` }],
    from: dates[0], to: dates[dates.length - 1], tab: "opportunities", nature: "computed", source: "Moteur de recommandation FLOWTYM", asOf: input.asOf,
  }];
}

/** Alertes ouvertes ou prises en compte seulement ; une alerte en pause ou résolue ne revient pas ici. */
export const alertPriorities = (alerts: StoredAlert[]): PriorityItem[] => alerts.filter((a) => a.status === "open" || a.status === "acknowledged").map((a) => ({
  key: `alert:${a.id}`, kind: "alert", rule: a.rule_code, score: a.score, priority: a.priority, title: a.title, reason: a.summary, 
  // Un fait déjà écrit dans la phrase n'est pas répété.
  figures: (a.facts ?? []).filter((f) => !a.summary.includes(f.value)).slice(0, 3),
  from: a.stay_from, to: a.stay_to, tab: a.target_tab, nature: a.nature, source: a.source, asOf: a.data_as_of,
}));

export function rankPriorities(items: PriorityItem[], max = MAX_PRIORITIES): { items: PriorityItem[]; total: number } {
  const sorted = [...items].sort((a, b) => b.score - a.score || (a.from ?? "9999").localeCompare(b.from ?? "9999") || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const perRule = new Map<string, number>(), kept: PriorityItem[] = [];
  for (const i of sorted) {
    const n = perRule.get(i.rule) ?? 0;
    if (kept.length >= max || n >= MAX_PER_RULE) continue;
    perRule.set(i.rule, n + 1); kept.push(i);
  }
  return { items: kept, total: sorted.length };
}
