/**
 * Détecteurs d'alertes : purs et déterministes. Mêmes entrées, mêmes alertes, mêmes clés.
 * Un détecteur dont la source manque n'est PAS évalué (`skipped`) : ses alertes existantes ne
 * sont alors ni confirmées ni résolues. Règles et seuils : docs/ALERTS_MEETINGS.md.
 */
import { calculateMedian, calculateOccupancyPct, calculatePublishedRateIndex, calculateVariationPct } from "./kpi.ts";
import { daysBetween, shiftDate } from "./demandForecast.ts";

export const ALERT_RULES = {
  overcapacity: "Surcapacité", pickup_strong: "Remontée très forte", pickup_weak: "Remontée anormalement faible",
  pace_ahead: "Avance sur N-1", pace_behind: "Retard sur N-1", compression: "Compression", low_occupancy: "Risque de faible occupation",
  sold_out_early: "Complet trop tôt", compset_gap: "Écart avec le compset", parity_gap: "Écart de parité", rate_bounds: "Tarif hors bornes",
  budget_gap: "Écart au budget", cancellations_spike: "Pic d'annulations", recommendations_expiring: "Recommandations à échéance",
  orphan_restrictions: "Restriction orpheline", stale_source: "Source en retard", missing_data: "Données manquantes",
} as const;
export type AlertRule = keyof typeof ALERT_RULES;
export const ALERT_RULE_CODES = Object.keys(ALERT_RULES) as AlertRule[];

export type ThresholdSpec = { default: number; min: number; max: number; unit: string; label: string; rule: AlertRule | "general" };
/** Seuils modifiables par hôtel. Les valeurs par défaut sont des hypothèses de départ, pas des normes. */
export const THRESHOLDS = {
  horizonDays: { default: 90, min: 14, max: 180, unit: "jours", label: "Horizon surveillé", rule: "general" },
  pickupSigma: { default: 2.5, min: 1, max: 6, unit: "écarts robustes", label: "Écart à la remontée habituelle", rule: "pickup_strong" },
  pickupMinRooms: { default: 3, min: 1, max: 50, unit: "chambres", label: "Écart minimal de remontée sur 7 jours", rule: "pickup_strong" },
  pickupMinSample: { default: 20, min: 8, max: 200, unit: "nuits", label: "Historique minimal pour juger la remontée", rule: "pickup_strong" },
  paceGapPoints: { default: 8, min: 2, max: 40, unit: "points d'occupation", label: "Écart hebdomadaire au N-1 à la même date", rule: "pace_behind" },
  compressionOccupancyPct: { default: 85, min: 60, max: 100, unit: "%", label: "Occupation réservée de compression", rule: "compression" },
  compressionSoldOutPct: { default: 40, min: 10, max: 100, unit: "%", label: "Part de concurrents complets", rule: "compression" },
  lowOccupancyPct: { default: 45, min: 5, max: 80, unit: "%", label: "Occupation prévue jugée faible", rule: "low_occupancy" },
  lowOccupancyLeadDays: { default: 30, min: 3, max: 120, unit: "jours", label: "Fenêtre du risque de faible occupation", rule: "low_occupancy" },
  soldOutEarlyLeadDays: { default: 14, min: 3, max: 120, unit: "jours", label: "Complet plus de N jours avant l'arrivée", rule: "sold_out_early" },
  compsetGapPct: { default: 20, min: 5, max: 100, unit: "%", label: "Écart à la médiane du compset", rule: "compset_gap" },
  compsetMinHotels: { default: 3, min: 2, max: 20, unit: "hôtels", label: "Concurrents comparables minimum", rule: "compset_gap" },
  parityGapPct: { default: 3, min: 0.5, max: 30, unit: "%", label: "Écart entre tarif vu en ligne et tarif FLOWTYM", rule: "parity_gap" },
  budgetGapPct: { default: 5, min: 1, max: 50, unit: "%", label: "Retard de chiffre d'affaires sur le budget du mois", rule: "budget_gap" },
  cancellationSigma: { default: 3, min: 1, max: 8, unit: "écarts robustes", label: "Écart aux annulations hebdomadaires habituelles", rule: "cancellations_spike" },
  recommendationLeadDays: { default: 3, min: 1, max: 14, unit: "jours", label: "Recommandation sans décision avant l'arrivée", rule: "recommendations_expiring" },
  staleReservationsHours: { default: 36, min: 6, max: 336, unit: "heures", label: "Âge maximal du carnet", rule: "stale_source" },
  staleCompsetHours: { default: 72, min: 12, max: 336, unit: "heures", label: "Âge maximal des tarifs concurrents", rule: "stale_source" },
} satisfies Record<string, ThresholdSpec>;
export type ThresholdKey = keyof typeof THRESHOLDS;
export type AlertThresholds = Record<ThresholdKey, number>;
export const DEFAULT_THRESHOLDS = Object.fromEntries(Object.entries(THRESHOLDS).map(([k, v]) => [k, v.default])) as AlertThresholds;

/** Valide un jeu partiel de seuils ; renvoie des messages lisibles plutôt qu'un écrêtage silencieux. */
export function parseThresholds(raw: unknown): { ok: true; value: AlertThresholds; overrides: Partial<AlertThresholds> } | { ok: false; errors: string[] } {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const errors: string[] = [], overrides: Partial<AlertThresholds> = {};
  for (const [k, v] of Object.entries(src)) {
    const spec = Object.hasOwn(THRESHOLDS, k) ? THRESHOLDS[k as ThresholdKey] : null;
    if (!spec) { errors.push(`Seuil inconnu : ${k}`); continue; }
    if (typeof v !== "number" || !Number.isFinite(v) || v < spec.min || v > spec.max) errors.push(`${spec.label} : entre ${spec.min} et ${spec.max} ${spec.unit}`);
    else overrides[k as ThresholdKey] = v;
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: { ...DEFAULT_THRESHOLDS, ...overrides }, overrides };
}

export type AlertNight = {
  date: string; past: boolean; capacity: number | null; rooms: number | null; heldRooms?: number; revenue: number | null; pickup7: number | null;
  lastYearSameLead: { rooms: number } | null; lastYear: { capacity: number } | null;
};
export type AlertRateCell = {
  date: string; roomTypeId: string; roomType: string; planId: string; plan: string; rate: number | null; floor: number | null; ceiling: number | null;
  minStay: number | null; closedToArrival: boolean; stopSell: boolean;
};
export type AlertInput = {
  today: string; asOf: string; currency: string; thresholds: AlertThresholds; disabledRules: string[];
  nights: AlertNight[]; reservationsAsOf: string | null; reservationsUnavailable: string | null;
  forecast: Array<{ date: string; p50: number | null; revenue: number | null; capacity: number }> | null; forecastUnavailable: string | null;
  /** Remontées passées sur 7 jours : pour chaque arrivée passée, carnet à différents délais. */
  bookingCurves: Array<{ arrivalDate: string; points: Array<{ lead: number; rooms: number }> }>;
  rates: AlertRateCell[]; ownReference: Map<string, number>; ownReferenceLabel: string;
  compset: Array<{ date: string; median: number | null; available: number; soldOut: number }>; compsetAsOf: string | null; compsetConfigured: boolean;
  parity: Array<{ date: string; channel: string; seenRate: number; observedAt: string }>;
  budget: Array<{ month: string; label: string; target: number; landing: number | null; reason: string | null }>;
  cancellations: { last7: number; previousWeeks: number[] } | null;
  recommendations: Array<{ stayDate: string; deltaPct: number | null; validUntil: string | null }>;
  failedJobs: Array<{ source: string; type: string; status: string; at: string; message: string | null }>;
  missing: Array<{ key: string; label: string; reason: string; tab: string; critical: boolean }>;
};
export type AlertPriority = "critique" | "haute" | "moyenne" | "information";
export type DetectedAlert = {
  rule_code: AlertRule; dedupe_key: string; priority: AlertPriority; score: number;
  score_parts: Array<{ label: string; points: number; max: number }>;
  title: string; summary: string; stay_from: string | null; stay_to: string | null;
  facts: Array<{ label: string; value: string }>; suggested_action: string; target_tab: string;
  nature: "observed" | "computed" | "forecast"; source: string; data_as_of: string | null;
};
export type DetectionResult = { alerts: DetectedAlert[]; evaluated: AlertRule[]; skipped: Array<{ rule: AlertRule; reason: string }> };

const nf = (v: number, d = 0) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: d }).format(v);
const pct = (v: number) => `${nf(v, 1)} %`;
const signed = (v: number, d = 0) => `${v > 0 ? "+" : ""}${nf(v, d)}`;
const day = (iso: string) => new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
export const mondayOf = (iso: string) => shiftDate(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));

export const priorityOf = (score: number): AlertPriority => score >= 75 ? "critique" : score >= 55 ? "haute" : score >= 35 ? "moyenne" : "information";
/** Une bonne nouvelle appelle une action, mais ne passe pas devant un risque critique. */
const FAVOURABLE = { max: 74, reason: "Signal favorable : plafonné à « haute »" };
/** Score sur 100 : ampleur (50), urgence (30), solidité de la donnée (20). */
export function scoreAlert(magnitude: number, leadDays: number | null, nature: DetectedAlert["nature"]) {
  const impact = Math.round(Math.max(0, Math.min(1, magnitude)) * 50);
  const urgency = leadDays === null ? 15 : leadDays <= 3 ? 30 : leadDays <= 7 ? 24 : leadDays <= 14 ? 18 : leadDays <= 30 ? 12 : 6;
  const proof = nature === "observed" ? 20 : nature === "computed" ? 15 : 10;
  return { score: impact + urgency + proof, parts: [
    { label: "Ampleur de l'écart", points: impact, max: 50 }, { label: "Proximité de la date", points: urgency, max: 30 },
    { label: "Solidité de la donnée", points: proof, max: 20 }] };
}

/** Médiane et écart absolu médian (ramené à l'échelle d'un écart-type). */
export function robustScale(values: number[]): { median: number; scale: number } | null {
  const median = calculateMedian(values);
  if (median === null) return null;
  return { median, scale: 1.4826 * (calculateMedian(values.map((v) => Math.abs(v - median))) ?? 0) };
}

/** Carnet à un délai donné, interpolé entre deux relevés distants de 31 jours au plus. */
export function curveAt(points: Array<{ lead: number; rooms: number }>, lead: number): number | null {
  let before: { lead: number; rooms: number } | null = null, after: { lead: number; rooms: number } | null = null;
  for (const p of points) {
    if (p.lead === lead) return p.rooms;
    if (p.lead < lead && (!before || p.lead > before.lead)) before = p;
    if (p.lead > lead && (!after || p.lead < after.lead)) after = p;
  }
  if (!before || !after || after.lead - before.lead > 31) return null;
  return before.rooms + (after.rooms - before.rooms) * (lead - before.lead) / (after.lead - before.lead);
}
const isWeekend = (iso: string) => [5, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());

type NightHit = { date: string; magnitude: number; fact: string };
type Draft = Omit<DetectedAlert, "rule_code" | "priority" | "score" | "score_parts"> & { magnitude: number; lead: number | null; floorScore?: number; cap?: { max: number; reason: string } };

export function detectAlerts(input: AlertInput): DetectionResult {
  const t = input.thresholds, alerts: DetectedAlert[] = [], evaluated: AlertRule[] = [], skipped: DetectionResult["skipped"] = [];
  const end = shiftDate(input.today, t.horizonDays);
  const future = input.nights.filter((n) => !n.past && n.date >= input.today && n.date <= end);
  const lead = (d: string) => daysBetween(input.today, d);
  const push = (rule: AlertRule, d: Draft) => {
    const { magnitude, lead: leadDays, floorScore, cap, ...rest } = d;
    const s = scoreAlert(magnitude, leadDays, d.nature);
    const raised = Math.max(s.score, floorScore ?? 0), score = Math.min(raised, cap?.max ?? 100), parts = [...s.parts];
    if (raised > s.score) parts.push({ label: "Minimum fixé pour cette règle", points: raised - s.score, max: raised });
    if (score < raised) parts.push({ label: cap!.reason, points: score - raised, max: 0 });
    alerts.push({ rule_code: rule, ...rest, score, score_parts: parts, priority: priorityOf(score) });
  };
  /** Regroupe des nuits par semaine : une alerte par règle et par semaine, clé stable. */
  const weekly = (rule: AlertRule, hits: NightHit[], text: (n: number, from: string, to: string, worst: NightHit) => Pick<Draft, "title" | "summary" | "suggested_action" | "target_tab" | "nature" | "source" | "data_as_of" | "floorScore" | "cap">) => {
    const weeks = new Map<string, NightHit[]>();
    for (const h of hits) { const w = mondayOf(h.date), l = weeks.get(w); if (l) l.push(h); else weeks.set(w, [h]); }
    for (const [w, list] of weeks) {
      list.sort((a, b) => a.date.localeCompare(b.date));
      const worst = list.reduce((a, b) => b.magnitude > a.magnitude ? b : a), from = list[0].date, to = list[list.length - 1].date;
      push(rule, { ...text(list.length, from, to, worst), dedupe_key: `${rule}:${w}`, stay_from: from, stay_to: to, magnitude: worst.magnitude, lead: lead(from),
        facts: list.slice(0, 7).map((h) => ({ label: day(h.date), value: h.fact })) });
    }
  };
  const nightsLabel = (n: number, from: string, to: string) => n === 1 ? `le ${day(from)}` : `sur ${n} nuits du ${day(from)} au ${day(to)}`;
  const rule = (code: AlertRule, unavailable: string | null | false, run: () => void) => {
    if (input.disabledRules.includes(code)) { skipped.push({ rule: code, reason: "Règle désactivée pour cet hôtel" }); return; }
    if (unavailable) { skipped.push({ rule: code, reason: unavailable }); return; }
    evaluated.push(code); run();
  };
  const booked = future.filter((n): n is AlertNight & { rooms: number; capacity: number } => n.rooms !== null && n.capacity !== null && n.capacity > 0);
  const noBook = input.reservationsUnavailable ?? (booked.length ? null : "Carnet ou capacité inconnus sur la période");
  const bookSource = { source: "Carnet de réservations importé (PMS)", data_as_of: input.reservationsAsOf };

  rule("overcapacity", noBook, () => weekly("overcapacity", booked.filter((n) => n.rooms + (n.heldRooms ?? 0) > n.capacity)
    .map((n) => ({ date: n.date, magnitude: 1, fact: `${nf(n.rooms + (n.heldRooms ?? 0))} chambres réservées pour ${nf(n.capacity)} vendables${n.heldRooms ? `, dont ${nf(n.heldRooms)} écartée(s) de la demande` : ""}` })),
  (n, a, b, w) => ({ title: `Surcapacité ${nightsLabel(n, a, b)}`, summary: `Plus de chambres réservées que de chambres vendables. Le ${day(w.date)} : ${w.fact}.`,
    suggested_action: "Vérifier le carnet et les chambres hors service, fermer les ventes et préparer un délogement si l'écart est confirmé.", target_tab: "planning", nature: "observed", floorScore: 80, ...bookSource })));

  // Remontée : comparée aux remontées passées au même délai, semaine et week-end séparés.
  const known7 = booked.filter((n) => n.pickup7 !== null);
  const pickupHits = { pickup_strong: [] as NightHit[], pickup_weak: [] as NightHit[] };
  const expected = new Map<string, ReturnType<typeof robustScale>>();
  let judged = 0;
  for (const n of known7) {
    const l = lead(n.date), k = `${l}|${isWeekend(n.date)}`;
    if (!expected.has(k)) {
      const sample = input.bookingCurves.filter((c) => isWeekend(c.arrivalDate) === isWeekend(n.date)).flatMap((c) => {
        const a = curveAt(c.points, l), b = curveAt(c.points, l + 7);
        return a === null || b === null ? [] : [a - b];
      });
      expected.set(k, sample.length >= t.pickupMinSample ? robustScale(sample) : null);
    }
    const ref = expected.get(k);
    if (!ref) continue;
    judged++;
    const gap = (n.pickup7 as number) - ref.median, limit = Math.max(t.pickupMinRooms, t.pickupSigma * Math.max(1, ref.scale));
    if (Math.abs(gap) < limit) continue;
    // Une nuit presque complète ne peut plus progresser : ce n'est pas une remontée faible.
    if (gap < 0 && (n.pickup7 as number) >= 0 && n.capacity - (n.rooms - (n.pickup7 as number)) < ref.median) continue;
    (gap > 0 ? pickupHits.pickup_strong : pickupHits.pickup_weak).push({ date: n.date, magnitude: Math.abs(gap) / (2.5 * limit),
      fact: `${signed(n.pickup7 as number)} chambre(s) en 7 jours, habituel ${signed(ref.median, 1)} (seuil ${nf(limit, 1)})` });
  }
  const noPickup = noBook ?? (known7.length ? null : "Aucun export PMS observé il y a 7 jours : remontée inconnue") ?? (judged ? null : `Moins de ${nf(t.pickupMinSample)} nuits comparables dans l'historique du carnet`);
  rule("pickup_strong", noPickup, () => weekly("pickup_strong", pickupHits.pickup_strong, (n, a, b, w) => ({
    title: `Remontée très forte ${nightsLabel(n, a, b)}`, summary: `Le carnet se remplit nettement plus vite que d'habitude. Le ${day(w.date)} : ${w.fact}.`,
    suggested_action: "Vérifier s'il s'agit d'un groupe ou d'un événement, puis revoir le tarif de ces nuits.", target_tab: "opportunities", nature: "computed", cap: FAVOURABLE, ...bookSource })));
  rule("pickup_weak", noPickup, () => weekly("pickup_weak", pickupHits.pickup_weak, (n, a, b, w) => ({
    title: `Remontée anormalement faible ${nightsLabel(n, a, b)}`, summary: `Le carnet progresse nettement moins que d'habitude, ou recule. Le ${day(w.date)} : ${w.fact}.`,
    suggested_action: "Contrôler les annulations, la disponibilité en ligne et les restrictions avant toute baisse de tarif.", target_tab: "opportunities", nature: "computed", ...bookSource })));

  // Rythme N-1 : par semaine, sur les seules nuits qui ont une référence à la même date de réservation.
  const paced = booked.filter((n) => n.lastYearSameLead && n.lastYear && n.lastYear.capacity > 0);
  const paceWeeks = new Map<string, typeof paced>();
  for (const n of paced) { const w = mondayOf(n.date), l = paceWeeks.get(w); if (l) l.push(n); else paceWeeks.set(w, [n]); }
  const usable = [...paceWeeks].filter(([, l]) => l.length >= 4);
  const noPace = noBook ?? (usable.length ? null : "Pas de carnet N-1 à la même date de réservation");
  const pace = (code: "pace_ahead" | "pace_behind", sign: 1 | -1) => rule(code, noPace, () => {
    for (const [w, l] of usable) {
      const sum = (f: (n: (typeof l)[number]) => number) => l.reduce((s, n) => s + f(n), 0);
      // Surcapacité comprise, l'occupation dépasse 100 % : on borne pour garder un taux valide.
      const cur = calculateOccupancyPct(Math.min(sum((n) => n.rooms), sum((n) => n.capacity)), sum((n) => n.capacity));
      const ly = calculateOccupancyPct(Math.min(sum((n) => n.lastYearSameLead!.rooms), sum((n) => n.lastYear!.capacity)), sum((n) => n.lastYear!.capacity));
      if (cur === null || ly === null || (cur - ly) * sign < t.paceGapPoints) continue;
      const from = l[0].date, to = l[l.length - 1].date, gap = cur - ly;
      push(code, { dedupe_key: `${code}:${w}`, stay_from: from, stay_to: to, magnitude: Math.abs(gap) / (3 * t.paceGapPoints), lead: lead(from), nature: "observed",
        title: `${sign > 0 ? "Avance" : "Retard"} de ${nf(Math.abs(gap), 1)} points sur N-1, semaine du ${day(w)}`,
        summary: `Occupation réservée ${pct(cur)} contre ${pct(ly)} l'an dernier au même délai avant l'arrivée, sur ${l.length} nuits comparables.`,
        facts: [{ label: "Chambres au carnet", value: nf(sum((n) => n.rooms)) }, { label: "Chambres N-1 à la même date", value: nf(sum((n) => n.lastYearSameLead!.rooms)) }, { label: "Nuits comparées", value: `${l.length} sur 7` }],
        suggested_action: sign > 0 ? "Tester une hausse progressive et limiter les tarifs remisés sur cette semaine." : "Identifier le segment ou le canal en retard, puis décider d'une action ciblée.",
        target_tab: sign > 0 ? "opportunities" : "forecasting", ...(sign > 0 ? { cap: FAVOURABLE } : {}), ...bookSource, source: "Carnet importé et carnet N-1 au même délai" });
    }
  });
  pace("pace_ahead", 1); pace("pace_behind", -1);

  const early = (n: { rooms: number; capacity: number; date: string }) => n.rooms >= n.capacity && lead(n.date) >= t.soldOutEarlyLeadDays;
  rule("sold_out_early", noBook, () => weekly("sold_out_early", booked.filter((n) => early(n) && n.rooms <= n.capacity)
    .map((n) => ({ date: n.date, magnitude: Math.min(1, 0.5 + lead(n.date) / 120), fact: `complet ${lead(n.date)} jours avant l'arrivée` })),
  (n, a, b, w) => ({ title: `Complet trop tôt ${nightsLabel(n, a, b)}`, summary: `Le ${day(w.date)} est ${w.fact} : le tarif a probablement été trop bas, ou un groupe a pris l'inventaire.`,
    suggested_action: "Analyser les réservations de ces nuits et relever les nuits voisines encore ouvertes.", target_tab: "ratecalendar", nature: "observed", ...bookSource })));

  const market = new Map(input.compset.map((c) => [c.date, c]));
  rule("compression", noBook, () => weekly("compression", booked.filter((n) => lead(n.date) >= 1 && !early(n) && n.rooms <= n.capacity).flatMap((n) => {
    const occ = calculateOccupancyPct(n.rooms, n.capacity) ?? 0, m = market.get(n.date), total = m ? m.available + m.soldOut : 0;
    const sold = total >= t.compsetMinHotels ? 100 * m!.soldOut / total : null;
    const own = occ >= t.compressionOccupancyPct && n.rooms < n.capacity, mkt = sold !== null && sold >= t.compressionSoldOutPct && n.rooms < n.capacity;
    if (!own && !mkt) return [];
    return [{ date: n.date, magnitude: Math.max(own ? 0.4 + 0.6 * (occ - t.compressionOccupancyPct) / Math.max(1, 100 - t.compressionOccupancyPct) : 0, mkt ? (sold as number) / 100 : 0),
      fact: `${pct(occ)} réservé, reste ${nf(n.capacity - n.rooms)} chambre(s)${sold !== null ? `, ${pct(sold)} des concurrents complets` : ""}` }];
  }), (n, a, b, w) => ({ title: `Compression ${nightsLabel(n, a, b)}`, summary: `L'offre se raréfie. Le ${day(w.date)} : ${w.fact}.`,
    suggested_action: "Relever les tarifs par paliers et envisager une durée minimale de séjour sur ces nuits.", target_tab: "strategies", nature: "observed", ...bookSource })));

  const fc = (input.forecast ?? []).filter((f) => f.p50 !== null && f.capacity > 0 && lead(f.date) >= 0 && lead(f.date) <= t.lowOccupancyLeadDays);
  rule("low_occupancy", input.forecastUnavailable ?? (fc.length ? null : "Aucune prévision disponible sur la fenêtre"), () => weekly("low_occupancy", fc.flatMap((f) => {
    const occ = calculateOccupancyPct(Math.min(f.p50 as number, f.capacity), f.capacity) as number;
    return occ >= t.lowOccupancyPct ? [] : [{ date: f.date, magnitude: 0.3 + 0.7 * (t.lowOccupancyPct - occ) / t.lowOccupancyPct, fact: `${pct(occ)} d'occupation prévue (médiane)` }];
  }), (n, a, b, w) => ({ title: `Risque de faible occupation ${nightsLabel(n, a, b)}`, summary: `La prévision reste sous ${pct(t.lowOccupancyPct)}. Le ${day(w.date)} : ${w.fact}.`,
    suggested_action: "Vérifier l'ouverture des ventes et des restrictions, puis étudier une offre ciblée plutôt qu'une baisse générale.", target_tab: "forecasting", nature: "forecast",
    source: "Prévision de demande FLOWTYM", data_as_of: input.asOf })));

  const comparable = input.compset.filter((c) => c.median !== null && c.available >= t.compsetMinHotels && input.ownReference.has(c.date) && c.date >= input.today && c.date <= end);
  rule("compset_gap", !input.compsetConfigured ? "Compset non configuré pour cet hôtel" : comparable.length ? null : "Pas de date avec tarif de référence et concurrents comparables", () => weekly("compset_gap", comparable.flatMap((c) => {
    const own = input.ownReference.get(c.date) as number, index = calculatePublishedRateIndex(own, c.median);
    if (index === null || Math.abs(index - 100) < t.compsetGapPct) return [];
    return [{ date: c.date, magnitude: Math.abs(index - 100) / (3 * t.compsetGapPct), fact: `${nf(own)} ${input.currency} contre ${nf(c.median as number)} de médiane (${signed(index - 100, 1)} %)` }];
  }), (n, a, b, w) => ({ title: `Écart avec le compset ${nightsLabel(n, a, b)}`, summary: `Tarif ${input.ownReferenceLabel} éloigné de la médiane des concurrents comparables. Le ${day(w.date)} : ${w.fact}.`,
    suggested_action: "Vérifier que l'écart est voulu (positionnement, événement) ; sinon revoir le tarif de ces nuits.", target_tab: "compset", nature: "computed",
    source: "Relevés de tarifs concurrents et calendrier tarifaire FLOWTYM", data_as_of: input.compsetAsOf })));

  const parity = input.parity.filter((p) => input.ownReference.has(p.date) && p.date >= input.today && p.date <= end);
  rule("parity_gap", parity.length ? null : "Aucun relevé du tarif de l'hôtel sur un canal en ligne", () => weekly("parity_gap", parity.flatMap((p) => {
    const gap = calculateVariationPct(p.seenRate, input.ownReference.get(p.date) as number);
    return gap === null || Math.abs(gap) < t.parityGapPct ? [] : [{ date: p.date, magnitude: Math.abs(gap) / (5 * t.parityGapPct), fact: `${nf(p.seenRate)} ${input.currency} vu sur ${p.channel}, ${nf(input.ownReference.get(p.date) as number)} dans FLOWTYM (${signed(gap, 1)} %)` }];
  }), (n, a, b, w) => ({ title: `Écart de parité ${nightsLabel(n, a, b)}`, summary: `Le prix de l'hôtel vu en ligne diffère du tarif FLOWTYM. Le ${day(w.date)} : ${w.fact}. La typologie vendue en ligne peut différer.`,
    suggested_action: "Comparer la même chambre et les mêmes conditions sur le canal, puis corriger la source de l'écart.", target_tab: "compset", nature: "observed",
    source: "Relevé en ligne du tarif de l'hôtel", data_as_of: parity.reduce<string | null>((m, p) => !m || p.observedAt > m ? p.observedAt : m, null) })));

  const priced = input.rates.filter((r) => r.rate !== null && r.date >= input.today && r.date <= end);
  rule("rate_bounds", priced.length ? priced.some((r) => r.floor !== null || r.ceiling !== null) ? null : "Ni plancher ni plafond configuré" : "Aucun tarif dans le calendrier", () => {
    const byDate = new Map<string, NightHit>();
    for (const r of priced) {
      const rate = r.rate as number, low = r.floor !== null && rate < r.floor, high = r.ceiling !== null && rate > r.ceiling;
      if (!low && !high) continue;
      const bound = (low ? r.floor : r.ceiling) as number, m = 0.4 + Math.min(0.6, 2 * Math.abs(rate - bound) / bound);
      const hit = { date: r.date, magnitude: m, fact: `${r.roomType} ${r.plan} : ${nf(rate, 2)} ${input.currency}, ${low ? "plancher" : "plafond"} ${nf(bound, 2)}` };
      if ((byDate.get(r.date)?.magnitude ?? -1) < m) byDate.set(r.date, hit);
    }
    weekly("rate_bounds", [...byDate.values()], (n, a, b, w) => ({ title: `Tarif hors bornes ${nightsLabel(n, a, b)}`, summary: `Un tarif du calendrier sort des limites fixées par l'hôtel. Le ${day(w.date)}, ${w.fact}.`,
      suggested_action: "Corriger le tarif dans le planning, ou ajuster la borne si elle n'est plus adaptée.", target_tab: "planning", nature: "observed", source: "Calendrier tarifaire FLOWTYM", data_as_of: input.asOf, floorScore: 55 }));
  });

  const landed = input.budget.filter((b) => b.landing !== null && b.target > 0);
  rule("budget_gap", landed.length ? null : input.budget[0]?.reason ?? "Aucun budget mensuel pour les mois à venir", () => {
    for (const b of landed) {
      const gap = calculateVariationPct(b.landing, b.target) as number;
      if (gap > -t.budgetGapPct) continue;
      const first = b.month < input.today ? input.today : b.month;
      const last = shiftDate(shiftDate(b.month, 32).slice(0, 8) + "01", -1), left = daysBetween(first, last) + 1;
      push("budget_gap", { dedupe_key: `budget_gap:${b.month}`, stay_from: b.month, stay_to: last, ...(left <= 7 ? { cap: { max: 54, reason: "Moins de 8 nuits encore à vendre : plafonné à « moyenne »" } } : {}), magnitude: Math.abs(gap) / (4 * t.budgetGapPct), lead: lead(first), nature: "forecast",
        title: `Atterrissage sous le budget en ${b.label} (${signed(gap, 1)} %)`, summary: `Chiffre d'affaires hébergement attendu ${nf(b.landing as number)} ${input.currency} pour un budget de ${nf(b.target)} ${input.currency}.`,
        facts: [{ label: "Écart", value: `${signed((b.landing as number) - b.target)} ${input.currency}` }, { label: "Nuits restantes", value: nf(left) }], suggested_action: left <= 7 ? "Expliquer l'écart en réunion et reporter l'effort sur le mois suivant." : "Répartir l'écart entre volume et prix moyen, puis cibler les semaines encore récupérables.", target_tab: "budgets",
        source: "Réalisé importé, prévision FLOWTYM et budget importé", data_as_of: input.asOf });
    }
  });

  const cancelRef = input.cancellations && input.cancellations.previousWeeks.length >= 6 ? robustScale(input.cancellations.previousWeeks) : null;
  rule("cancellations_spike", cancelRef ? null : "Moins de 6 semaines d'annulations datées", () => {
    const { median, scale } = cancelRef!, last = input.cancellations!.last7, limit = median + Math.max(3, t.cancellationSigma * Math.max(1, scale));
    if (last <= limit) return;
    push("cancellations_spike", { dedupe_key: "cancellations_spike", stay_from: null, stay_to: null, magnitude: (last - median) / (3 * Math.max(3, limit - median)), lead: 3, nature: "observed",
      title: `Pic d'annulations : ${nf(last)} nuitées en 7 jours`, summary: `Habituellement ${nf(median)} nuitées annulées par semaine ; seuil d'alerte ${nf(limit, 1)}.`,
      facts: [{ label: "Semaines comparées", value: nf(input.cancellations!.previousWeeks.length) }, { label: "Nuitées annulées, 7 jours", value: nf(last) }],
      suggested_action: "Rechercher un groupe, un canal ou une date commune, puis remettre les nuits libérées en vente.", target_tab: "opportunities", ...bookSource });
  });

  rule("recommendations_expiring", null, () => {
    const due = input.recommendations.filter((r) => r.deltaPct !== null && r.deltaPct !== 0 && r.stayDate >= input.today &&
      (lead(r.stayDate) <= t.recommendationLeadDays || (r.validUntil !== null && Date.parse(r.validUntil) - Date.parse(input.asOf) <= t.recommendationLeadDays * 86_400_000)));
    if (!due.length) return;
    const dates = due.map((r) => r.stayDate).sort(), max = Math.max(...due.map((r) => Math.abs(r.deltaPct as number)));
    push("recommendations_expiring", { dedupe_key: "recommendations_expiring", stay_from: dates[0], stay_to: dates[dates.length - 1], magnitude: 0.2 + max / 25, lead: lead(dates[0]), nature: "computed",
      title: `${nf(due.length)} recommandation(s) à décider avant l'arrivée`, summary: `Des changements de tarif proposés attendent une décision alors que l'arrivée est à ${nf(t.recommendationLeadDays)} jours ou moins, ou que leur validité s'achève.`,
      facts: [{ label: "Écart maximal proposé", value: pct(max) }, { label: "Première nuit", value: day(dates[0]) }], suggested_action: "Accepter, modifier ou refuser ces propositions.", target_tab: "opportunities",
      source: "Moteur de recommandation FLOWTYM", data_as_of: input.asOf });
  });

  // Durée minimale qui bute sur une nuit complète ou fermée : la nuit devient invendable.
  const closed = new Set(input.rates.filter((r) => r.stopSell).map((r) => `${r.roomTypeId}|${r.planId}|${r.date}`));
  const full = new Set(booked.filter((n) => n.rooms >= n.capacity).map((n) => n.date));
  const restricted = input.rates.filter((r) => r.date >= input.today && r.date <= end);
  rule("orphan_restrictions", restricted.length ? null : "Aucune cellule dans le calendrier", () => {
    const byDate = new Map<string, NightHit>();
    for (const r of restricted) {
      if (r.stopSell || full.has(r.date) || !r.minStay || r.minStay < 2) continue;
      let blocked: string | null = null;
      for (let i = 1; i < r.minStay && !blocked; i++) { const d = shiftDate(r.date, i); if (full.has(d) || closed.has(`${r.roomTypeId}|${r.planId}|${d}`)) blocked = d; }
      if (blocked && !byDate.has(r.date)) byDate.set(r.date, { date: r.date, magnitude: 0.5, fact: `${r.roomType} ${r.plan} : ${r.minStay} nuits minimum, mais ${day(blocked)} est complet ou fermé` });
    }
    weekly("orphan_restrictions", [...byDate.values()], (n, a, b, w) => ({ title: `Restriction orpheline ${nightsLabel(n, a, b)}`, summary: `Aucune arrivée n'est possible malgré des chambres libres. ${w.fact}.`,
      suggested_action: "Réduire ou lever la durée minimale de ces nuits.", target_tab: "planning", nature: "computed", source: "Calendrier tarifaire et carnet", data_as_of: input.asOf }));
  });

  rule("stale_source", null, () => {
    const age = (iso: string) => (Date.parse(input.asOf) - Date.parse(iso)) / 3_600_000;
    const stale = (key: string, label: string, at: string | null, limit: number) => {
      if (!at || age(at) <= limit) return;
      push("stale_source", { dedupe_key: `stale_source:${key}`, stay_from: null, stay_to: null, magnitude: age(at) / (4 * limit), lead: 0, nature: "observed", title: `${label} : dernière mise à jour il y a ${nf(age(at))} heures`,
        summary: `Au-delà de ${nf(limit)} heures, les recommandations et alertes fondées sur cette source ne sont plus fiables.`, facts: [{ label: "Dernière donnée reçue", value: new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC" }],
        suggested_action: "Importer un export récent ou contrôler la connexion.", target_tab: "sources", source: label, data_as_of: at });
    };
    stale("reservations", "Carnet de réservations", input.reservationsAsOf, t.staleReservationsHours);
    stale("compset", "Tarifs concurrents", input.compsetAsOf, t.staleCompsetHours);
    for (const j of input.failedJobs) push("stale_source", { dedupe_key: `stale_source:job:${j.source}:${j.type}`.slice(0, 160), stay_from: null, stay_to: null, magnitude: j.status === "failed" ? 0.7 : 0.4, lead: 0, nature: "observed",
      title: `Import ${j.status === "failed" ? "en échec" : "partiel"} : ${j.source}`.slice(0, 200), summary: (j.message ?? "Le dernier import de cette source ne s'est pas terminé normalement.").slice(0, 900), facts: [{ label: "Type", value: j.type }],
      suggested_action: "Ouvrir le journal d'import, corriger le fichier et relancer.", target_tab: "sources", source: "Journal des imports", data_as_of: j.at });
  });
  rule("missing_data", null, () => {
    for (const m of input.missing) push("missing_data", { dedupe_key: `missing_data:${m.key}`.slice(0, 160), stay_from: null, stay_to: null, magnitude: m.critical ? 0.8 : 0.2, lead: m.critical ? 0 : null, nature: "observed", title: `Donnée manquante : ${m.label}`.slice(0, 200),
      summary: m.reason.slice(0, 1000), facts: [], suggested_action: "Compléter cette donnée pour rendre les calculs disponibles.", target_tab: m.tab, source: "Contrôle de complétude FLOWTYM", data_as_of: input.asOf });
  });
  alerts.sort((a, b) => b.score - a.score || a.dedupe_key.localeCompare(b.dedupe_key));
  return { alerts, evaluated, skipped };
}

/**
 * Atterrissage mensuel = réalisé des nuits passées + prévision des nuits à venir. Une seule nuit
 * inconnue rend le mois indisponible : un total partiel comparé au budget serait trompeur.
 */
export function monthLandings(
  months: Array<{ month: string; target: number | null }>, nights: Array<{ date: string; past: boolean; revenue: number | null; rooms: number | null }>,
  forecast: Array<{ date: string; revenue: number | null }>,
): AlertInput["budget"] {
  const past = new Map(nights.filter((n) => n.past).map((n) => [n.date, n.revenue])), next = new Map(forecast.map((f) => [f.date, f.revenue]));
  return months.filter((m) => m.target !== null).map(({ month, target }) => {
    let total = 0, missing = 0;
    for (let d = month; d.slice(0, 7) === month.slice(0, 7); d = shiftDate(d, 1)) {
      const v = past.has(d) ? past.get(d) : next.get(d);
      if (v === null || v === undefined) missing++; else total += v;
    }
    const label = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}T00:00:00Z`));
    return { month, label, target: target as number, landing: missing ? null : total, reason: missing ? `${missing} nuit(s) de ${label} sans réalisé ni prévision de revenu` : null };
  });
}
