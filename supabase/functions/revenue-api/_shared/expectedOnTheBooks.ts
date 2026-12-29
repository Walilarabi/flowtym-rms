/**
 * FLOWTYM RMS — carnet « attendu » : chaque réservation active pondérée par sa probabilité
 * d'aller jusqu'à l'arrivée, estimée sur les annulations déjà observées.
 *
 * Pourquoi : à l'hôtel pilote, des grossistes déposent des réservations pour des demandes de
 * visa puis les annulent vers J-3 (export D-EDGE réel du 11/12/2026 : jusqu'à 207 chambres
 * actives une nuit pour 45). Le carnet brut n'est alors pas une occupation.
 *
 * Méthode (actuarielle, déterministe, sans paramètre caché) :
 * 1. Le délai avant arrivée est découpé en tranches (LEAD_BUCKETS, en jours).
 * 2. Pour une tranche [a, b[ et un canal, sont « exposées » les réservations qui existaient
 *    et n'étaient pas annulées quand il restait b jours, ET dont toute la tranche est déjà
 *    observée (il reste aujourd'hui au plus a jours avant leur arrivée). La survie de la
 *    tranche = 1 − annulées dans la tranche / exposées.
 * 3. Moins de `minExposed` exposées pour un canal : la tranche reprend la survie tous canaux
 *    (signalé). Moins de `minExposed` tous canaux : survie inconnue (basis "unknown").
 * 4. Probabilité de séjour d'une réservation à J-d = produit des survies des tranches qui
 *    restent à traverser ; la tranche en cours est comptée au prorata du temps qui reste.
 *    Une tranche inconnue n'est PAS devinée : elle ne retire rien (on ne retire que les
 *    annulations réellement observées) et la réservation est comptée dans
 *    `roomsWithUnestimatedSlices`. Le carnet attendu est alors un plafond pour ces chambres.
 * 5. Carnet attendu d'une nuit = somme des chambres × probabilité ; jamais au-dessus du brut.
 *    Écart type indicatif = racine de Σ p(1−p) × chambres (incertitude d'échantillonnage des
 *    séjours seulement : l'erreur d'estimation des taux n'y est pas).
 *
 * Limites : no-show non observé (aucun statut dans les exports) ; une réservation modifiée est
 * prise dans son état actuel ; avec un export limité aux arrivées futures, les tranches courtes
 * (J-3 à J-0) ne sont observées que sur les arrivées des tout prochains jours. Voir
 * docs/EXPECTED_ON_THE_BOOKS.md.
 */

const DAY_MS = 86_400_000;

/** Bornes des tranches de délai (jours avant l'arrivée), du plus court au plus long. */
export const LEAD_BUCKETS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4], [4, 7], [7, 14], [14, 30], [30, 60], [60, 90], [90, 180], [180, 730],
];

export interface ExpectedBookingRow {
  reservation_key: string;
  status: string;
  booked_at?: string | null;
  cancelled_at?: string | null;
  arrival_date: string;
  departure_date: string;
  rooms_count: number | string | null;
  channel?: string | null;
  /** Libellé du plan tarifaire : donne les conditions (remboursable ou non). */
  rate_plan_label?: string | null;
}

export interface BucketSurvival {
  fromDays: number;
  toDays: number;
  exposedRooms: number;
  cancelledRooms: number;
  /** null : moins de `minExposed` chambres exposées (pour ce canal ou tous canaux). */
  survival: number | null;
  /** "channel" : estimée sur le canal ; "pooled" : reprise de tous canaux ; "unknown". */
  basis: "channel" | "pooled" | "unknown";
}

export interface ChannelCurve {
  channel: string;
  buckets: BucketSurvival[];
  /** Probabilité qu'une réservation faite à J-180 aille jusqu'à l'arrivée (null si une tranche est inconnue). */
  survivalFrom180: number | null;
}

export interface ExpectedNight {
  stayDate: string;
  rawRoomsOtb: number;
  expectedRoomsOtb: number;
  /**
   * Chambres dont le parcours restant traverse une tranche sans estimation : pour elles, le
   * carnet attendu ne retire que le risque des tranches estimées (c'est un plafond).
   */
  roomsWithUnestimatedSlices: number;
  standardDeviationRooms: number;
}

export interface ExpectedOnTheBooksResult {
  asOf: string;
  method: "actuarial_cancellation_by_channel_and_lead_v1" | "profile_hazard_recent_window_v2";
  minExposed: number;
  pooled: ChannelCurve;
  channels: ChannelCurve[];
  nights: ExpectedNight[];
  /** Chambres-nuits actives sur la période, brutes et attendues, par canal (du plus gros écart au plus petit). */
  channelSummary: Array<{ channel: string; rawRoomNights: number; expectedRoomNights: number; roomNightsWithUnestimatedSlices: number }>;
  /** Plus long délai avant arrivée observé pour une tranche courte : si l'export ne contient que des arrivées futures, rappel du biais. */
  warnings: string[];
}

export interface ExpectedOptions {
  asOf: string;
  startDate: string;
  endDate: string;
  minExposed?: number;
  /** "profile" (v2) : conditions × canal × durée sur fenêtre récente. Défaut : v1, par canal. */
  model?: "channel" | "profile";
}

const ms = (v: string | null | undefined): number | null => {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};
const arrivalMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
const rooms = (r: ExpectedBookingRow) => {
  const n = Number(r.rooms_count ?? 1);
  return Number.isFinite(n) && n > 0 ? n : 1;
};
const channelOf = (r: ExpectedBookingRow) => (r.channel ?? "").trim() || "Canal inconnu";
const ACTIVE = new Set(["confirmed", "checked_out"]);

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Exposition et annulations par tranche, sur un ensemble de réservations. */
function countBuckets(rows: ExpectedBookingRow[], asOfMs: number): Array<{ exposed: number; cancelled: number }> {
  return LEAD_BUCKETS.map(([a, b]) => {
    let exposed = 0, cancelled = 0;
    for (const r of rows) {
      const arr = arrivalMs(r.arrival_date);
      const booked = ms(r.booked_at);
      if (!Number.isFinite(arr) || booked === null) continue;
      // Tranche entièrement observée : il reste au plus a jours avant l'arrivée.
      if ((arr - asOfMs) / DAY_MS > a) continue;
      const start = arr - b * DAY_MS, end = arr - a * DAY_MS;
      // La réservation existait au début de la tranche (la tranche la plus longue accueille
      // aussi les réservations faites pendant celle-ci : il n'y a rien avant).
      const isLongest = b === LEAD_BUCKETS[LEAD_BUCKETS.length - 1][1];
      if (booked > (isLongest ? end : start)) continue;
      const cancelledAt = r.status === "cancelled" ? ms(r.cancelled_at) : null;
      if (r.status === "cancelled" && cancelledAt === null) continue; // date d'annulation inconnue : inexploitable
      if (cancelledAt !== null && cancelledAt <= start && !isLongest) continue; // déjà annulée avant la tranche
      const n = rooms(r);
      exposed += n;
      if (cancelledAt !== null && cancelledAt <= end && (isLongest || cancelledAt > start)) cancelled += n;
    }
    return { exposed, cancelled };
  });
}

function curve(channel: string, counts: Array<{ exposed: number; cancelled: number }>, minExposed: number, pooled: BucketSurvival[] | null): ChannelCurve {
  const buckets: BucketSurvival[] = LEAD_BUCKETS.map(([a, b], i) => {
    const { exposed, cancelled } = counts[i];
    if (exposed >= minExposed) return { fromDays: a, toDays: b, exposedRooms: exposed, cancelledRooms: cancelled, survival: 1 - cancelled / exposed, basis: "channel" };
    const p = pooled?.[i];
    if (p && p.survival !== null) return { fromDays: a, toDays: b, exposedRooms: exposed, cancelledRooms: cancelled, survival: p.survival, basis: "pooled" };
    return { fromDays: a, toDays: b, exposedRooms: exposed, cancelledRooms: cancelled, survival: null, basis: "unknown" };
  });
  return { channel, buckets, survivalFrom180: probabilityToArrive(buckets, 180) };
}

/**
 * Probabilité d'aller jusqu'à l'arrivée quand il reste `leadDays` jours, sur les seules
 * tranches estimées ; `crossesUnknown` : une tranche restante n'a pas d'estimation.
 */
export function observedSurvival(buckets: BucketSurvival[], leadDays: number): { probability: number; crossesUnknown: boolean } {
  let probability = 1, crossesUnknown = false;
  for (const bk of buckets) {
    if (leadDays <= bk.fromDays) continue;
    const share = Math.min(1, (leadDays - bk.fromDays) / (bk.toDays - bk.fromDays));
    if (bk.survival === null) { crossesUnknown = true; continue; }
    probability *= Math.pow(bk.survival, share);
  }
  return { probability, crossesUnknown };
}

/** Probabilité stricte : null dès qu'une tranche restante est inconnue. */
export function probabilityToArrive(buckets: BucketSurvival[], leadDays: number): number | null {
  const r = observedSurvival(buckets, leadDays);
  return r.crossesUnknown ? null : r.probability;
}

// ---------------------------------------------------------------------------
// v2 — profils de réservation (conditions tarifaires × canal × durée), fenêtre récente
// ---------------------------------------------------------------------------

/**
 * Pourquoi une v2 : sur un an d'export réel, les réservations qui s'annulent en masse se
 * reconnaissent à la combinaison tarif flexible × canal × durée, pas au canal seul, et le
 * phénomène change d'ampleur en quelques semaines. La v1 (canal seul, toute l'année) laisse
 * alors un carnet attendu très au-dessus du réalisé.
 *
 * Méthode (occurrence / exposition, déterministe) :
 * 1. Pour chaque tranche de délai, risque journalier = chambres annulées / chambres-jours
 *    d'exposition, observés pendant les `windowDays` derniers jours CALENDAIRES. Les tranches
 *    en cours comptent pour leur partie déjà vécue : pas besoin d'attendre les arrivées.
 * 2. Estimation emboîtée : tous → conditions → conditions × canal → conditions × canal × durée.
 *    Chaque niveau est ramené vers son parent avec un poids de `priorEvents` annulation : un petit
 *    profil reprend la valeur du parent, un gros profil garde la sienne.
 * 3. Probabilité d'arriver = exp(−Σ risque × jours restants dans la tranche).
 * 4. Tranche avec moins de `minExposed` réservations exposées, tous profils confondus : inconnue,
 *    elle ne retire rien (même règle que la v1).
 *
 * L'information postérieure à `asOf` n'est jamais lue : une annulation future est traitée
 * comme une réservation encore active. C'est ce qui rend le rejeu du passé honnête.
 */
export type RateConditions = "non_refundable" | "refundable" | "unknown";

const NON_REFUNDABLE = /\bn[-_ ]?a?nr\b|\bnrf\b|\bnref\b|non[-_ ]?(refund|rembours)/i;
/** Conditions lues sur le libellé du plan tarifaire. Sans libellé : inconnues, jamais supposées flexibles. */
export function rateConditionsOf(label: string | null | undefined): RateConditions {
  const l = (label ?? "").replace(/_/g, "-").trim();
  if (!l) return "unknown";
  return NON_REFUNDABLE.test(l) ? "non_refundable" : "refundable";
}

const nightsOf = (r: ExpectedBookingRow) => Math.round((arrivalMs(r.departure_date) - arrivalMs(r.arrival_date)) / DAY_MS);
export type StayLengthBand = "1-2" | "3-4" | "5-6" | "7" | "8+";
export function stayLengthBand(nights: number): StayLengthBand {
  return nights <= 2 ? "1-2" : nights <= 4 ? "3-4" : nights <= 6 ? "5-6" : nights === 7 ? "7" : "8+";
}

/** Tranches v2 : le jour d'arrivée (J0) est une tranche à part, des annulations y surviennent. */
const V2_BUCKETS: ReadonlyArray<readonly [number, number]> = [[-1, 0], ...LEAD_BUCKETS];

/** Date d'annulation connue à `asOfMs` ; null si la réservation est encore active à cet instant. */
function cancellationKnownAt(r: ExpectedBookingRow, asOfMs: number): number | null {
  const c = r.status === "cancelled" ? ms(r.cancelled_at) : null;
  return c !== null && c <= asOfMs ? c : null;
}
/** Statut inexploitable pour mesurer une annulation (option, no-show, annulée sans date). */
const measurable = (r: ExpectedBookingRow) => ACTIVE.has(r.status) || (r.status === "cancelled" && ms(r.cancelled_at) !== null);

export interface ProfileSurvivalOptions { asOf: string; windowDays?: number; priorEvents?: number; minExposed?: number }

export function estimateProfileSurvival(rows: ExpectedBookingRow[], options: ProfileSurvivalOptions) {
  const asOfMs = ms(options.asOf);
  if (asOfMs === null) throw new Error("asOf must be an ISO timestamp");
  const windowDays = options.windowDays ?? 30, k = options.priorEvents ?? 0.5, minExposed = options.minExposed ?? 20;
  const from = asOfMs - windowDays * DAY_MS;
  type Cell = { exposure: number[]; cancelled: number[] };
  const cells = new Map<string, Cell>();
  const exposedBookings = V2_BUCKETS.map(() => 0);
  const keysOf = (r: ExpectedBookingRow) => {
    const cond = rateConditionsOf(r.rate_plan_label);
    return ["", cond, `${cond}|${channelOf(r)}`, `${cond}|${channelOf(r)}|${stayLengthBand(nightsOf(r))}`];
  };
  for (const r of rows) {
    const arr = arrivalMs(r.arrival_date), booked = ms(r.booked_at);
    if (!Number.isFinite(arr) || booked === null || booked > asOfMs || !measurable(r)) continue;
    const cancelledRaw = cancellationKnownAt(r, asOfMs);
    // Une annulation enregistrée après le jour d'arrivée est rattachée au jour d'arrivée.
    const cancelled = cancelledRaw === null ? null : Math.min(cancelledRaw, arr + DAY_MS - 1);
    const start = Math.max(booked, from), end = Math.min(cancelled ?? Infinity, asOfMs, arr + DAY_MS);
    if (end <= start) continue;
    const hi = (arr - start) / DAY_MS, lo = (arr - end) / DAY_MS, n = rooms(r);
    const targets = keysOf(r).map((key) => {
      let c = cells.get(key);
      if (!c) { c = { exposure: V2_BUCKETS.map(() => 0), cancelled: V2_BUCKETS.map(() => 0) }; cells.set(key, c); }
      return c;
    });
    V2_BUCKETS.forEach(([a, b], i) => {
      const days = Math.min(hi, b) - Math.max(lo, a);
      if (days > 0) { exposedBookings[i]++; for (const c of targets) c.exposure[i] += days * n; }
      if (cancelled !== null && cancelled > from && lo >= a && lo < b) for (const c of targets) c.cancelled[i] += n;
    });
  }
  const memo = new Map<string, number[]>();
  const hazards = (keys: string[]): number[] => {
    const id = keys[keys.length - 1];
    const hit = memo.get(id);
    if (hit) return hit;
    const parent = keys.length > 1 ? hazards(keys.slice(0, -1)) : null;
    const c = cells.get(id);
    const out = V2_BUCKETS.map((_, i) => {
      const x = c?.exposure[i] ?? 0, e = c?.cancelled[i] ?? 0;
      if (!parent) return x > 0 ? e / x : 0;
      return parent[i] > 0 ? (e + k) / (x + k / parent[i]) : 0;
    });
    memo.set(id, out);
    return out;
  };
  const unknown = exposedBookings.map((n) => n < minExposed);
  return {
    windowDays, priorEvents: k, minExposed,
    unknownSlices: V2_BUCKETS.filter((_, i) => unknown[i]).map(([a, b]) => ({ fromDays: a, toDays: b })),
    /** Probabilité d'aller jusqu'à l'arrivée, vue à `asOf`. */
    probability(r: ExpectedBookingRow): { probability: number; crossesUnknown: boolean } {
      const lead = (arrivalMs(r.arrival_date) - asOfMs) / DAY_MS, h = hazards(keysOf(r));
      let sum = 0, crossesUnknown = false;
      V2_BUCKETS.forEach(([a, b], i) => {
        const days = Math.min(lead, b) - a;
        if (days <= 0) return;
        if (unknown[i]) { crossesUnknown = true; return; }
        sum += h[i] * days;
      });
      return { probability: Math.exp(-sum), crossesUnknown };
    },
  };
}

// ---------------------------------------------------------------------------
// Filtre unique : profils non fiables (réservations déposées puis annulées en masse)
// ---------------------------------------------------------------------------

export interface UnreliableProfile { conditions: RateConditions; channel: string | null; stay: StayLengthBand | null; judged: number; cancelled: number; rate: number; low: number }
export interface UnreliableOptions { asOf: string; windowDays?: number; minJudged?: number; threshold?: number }

/** Borne basse de l'intervalle de Wilson à 95 %. */
function wilsonLow(x: number, n: number): number {
  const z = 1.96, p = x / n;
  return Math.max(0, (p + z * z / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / (1 + z * z / n));
}

/**
 * Point d'entrée UNIQUE pour écarter les réservations « visa » d'un pickup, d'un taux
 * d'annulation ou d'une alerte. Le classement se fait sur ce qui est connu à la réservation
 * (conditions, canal, durée), jamais sur le fait qu'elle soit annulée : retirer seulement les
 * annulées laisserait dans la demande celles qui ne le sont pas encore.
 * Ni nom, ni nationalité, ni langue ne sont utilisés.
 *
 * Un profil est non fiable quand, sur les arrivées des `windowDays` derniers jours, la borne
 * basse (Wilson 95 %) de son taux d'annulation atteint `threshold`. Le niveau le plus fin qui
 * compte `minJudged` réservations décide : conditions × canal × durée, puis conditions × canal,
 * puis conditions × durée. Aucun niveau assez fourni : la réservation est gardée.
 */
export function unreliableBookingFilter(rows: ExpectedBookingRow[], options: UnreliableOptions) {
  const asOfMs = ms(options.asOf);
  if (asOfMs === null) throw new Error("asOf must be an ISO timestamp");
  const windowDays = options.windowDays ?? 90, minJudged = options.minJudged ?? 20, threshold = options.threshold ?? 0.7;
  const today = arrivalMs(options.asOf.slice(0, 10));
  const levels = (r: ExpectedBookingRow) => {
    const conditions = rateConditionsOf(r.rate_plan_label), channel = channelOf(r), stay = stayLengthBand(nightsOf(r));
    return [{ conditions, channel, stay }, { conditions, channel, stay: null }, { conditions, channel: null, stay }];
  };
  const id = (l: { conditions: string; channel: string | null; stay: string | null }) => JSON.stringify([l.conditions, l.channel, l.stay]);
  const counts = new Map<string, UnreliableProfile>();
  const judged: ExpectedBookingRow[] = [];
  for (const r of rows) {
    const arr = arrivalMs(r.arrival_date), booked = ms(r.booked_at);
    if (!Number.isFinite(arr) || booked === null || booked > asOfMs || !measurable(r)) continue;
    if (arr >= today || arr < today - windowDays * DAY_MS) continue;
    judged.push(r);
    const cancelled = cancellationKnownAt(r, asOfMs) !== null;
    for (const l of levels(r)) {
      const p = counts.get(id(l)) ?? { ...l, judged: 0, cancelled: 0, rate: 0, low: 0 };
      p.judged++; if (cancelled) p.cancelled++;
      counts.set(id(l), p);
    }
  }
  for (const p of counts.values()) { p.rate = p.cancelled / p.judged; p.low = wilsonLow(p.cancelled, p.judged); }
  const decidingProfile = (r: ExpectedBookingRow) => levels(r).map((l) => counts.get(id(l))).find((p) => p && p.judged >= minJudged) ?? null;
  const isUnreliable = (r: ExpectedBookingRow) => (decidingProfile(r)?.low ?? 0) >= threshold;
  const kept = judged.filter((r) => !isUnreliable(r));
  const cancelledIn = (list: ExpectedBookingRow[]) => list.filter((r) => cancellationKnownAt(r, asOfMs) !== null).length;
  const pct = (list: ExpectedBookingRow[]) => list.length ? Math.round(cancelledIn(list) / list.length * 1000) / 10 : null;
  const excluded = judged.length - kept.length;
  return {
    isUnreliable,
    summary: {
      method: "profile_wilson_v1" as const, windowDays, minJudged, threshold,
      judgedBookings: judged.length, excludedBookings: excluded,
      /** Réservations écartées mais honorées : coût connu du filtre. */
      excludedHonoured: excluded - (cancelledIn(judged) - cancelledIn(kept)),
      cancellationRatePct: pct(judged), cancellationRateExcludingPct: pct(kept),
      rateConditionsKnown: judged.some((r) => rateConditionsOf(r.rate_plan_label) !== "unknown"),
      profiles: [...counts.values()].filter((p) => p.channel !== null && p.stay !== null && p.judged >= minJudged && p.low >= threshold)
        .sort((a, b) => b.judged - a.judged),
    },
  };
}
export type UnreliableBookingSummary = ReturnType<typeof unreliableBookingFilter>["summary"];

/**
 * Carnet brut et carnet attendu par nuit, à partir de l'état courant des réservations
 * (une ligne par réservation, état connu à `asOf`).
 */
export function computeExpectedOnTheBooks(rows: ExpectedBookingRow[], options: ExpectedOptions): ExpectedOnTheBooksResult {
  const asOfMs = ms(options.asOf);
  if (asOfMs === null) throw new Error("asOf must be an ISO timestamp");
  const minExposed = options.minExposed ?? 20;
  // « screened » : écartée par le tri du carnet (bookingScreening.ts), ni active ni annulée.
  const known = rows.filter((r) => r.status !== "screened" && (ms(r.booked_at) ?? Infinity) <= asOfMs);

  const pooled = curve("Tous canaux", countBuckets(known, asOfMs), minExposed, null);
  const byChannel = new Map<string, ExpectedBookingRow[]>();
  for (const r of known) byChannel.set(channelOf(r), [...(byChannel.get(channelOf(r)) ?? []), r]);
  const channels = [...byChannel.entries()]
    .map(([name, list]) => curve(name, countBuckets(list, asOfMs), minExposed, pooled.buckets))
    .sort((x, y) => x.channel.localeCompare(y.channel));
  const curveOf = new Map(channels.map((c) => [c.channel, c]));

  const profileModel = options.model === "profile" ? estimateProfileSurvival(known, { asOf: options.asOf, minExposed }) : null;

  const nights = new Map<string, { raw: number; expected: number; unknown: number; variance: number }>();
  for (let d = options.startDate; d <= options.endDate; d = addDays(d, 1)) nights.set(d, { raw: 0, expected: 0, unknown: 0, variance: 0 });

  const perChannel = new Map<string, { raw: number; expected: number; unknown: number }>();
  for (const r of known) {
    if (!ACTIVE.has(r.status)) continue;
    const lead = Math.max(0, (arrivalMs(r.arrival_date) - asOfMs) / DAY_MS);
    const { probability: p, crossesUnknown } = profileModel ? profileModel.probability(r) : observedSurvival(curveOf.get(channelOf(r))!.buckets, lead);
    const n = rooms(r);
    const ch = perChannel.get(channelOf(r)) ?? { raw: 0, expected: 0, unknown: 0 };
    for (let d = r.arrival_date; d < r.departure_date; d = addDays(d, 1)) {
      const night = nights.get(d);
      if (!night) continue;
      night.raw += n; ch.raw += n;
      night.expected += n * p; ch.expected += n * p;
      night.variance += n * p * (1 - p);
      if (crossesUnknown) { night.unknown += n; ch.unknown += n; }
    }
    perChannel.set(channelOf(r), ch);
  }

  const warnings: string[] = [];
  const pastArrivals = known.some((r) => arrivalMs(r.arrival_date) < asOfMs - 7 * DAY_MS);
  if (!pastArrivals) {
    warnings.push("Aucune arrivée passée dans les données : les tranches courtes (J-7 à J-0) ne sont observées que sur les arrivées des prochains jours ; les annulations tardives des autres réservations ne sont pas encore survenues. Fournir un export incluant les séjours passés.");
  }
  const unknownSlices = (profileModel ? profileModel.unknownSlices : pooled.buckets.filter((b) => b.basis === "unknown")).map((b) => `J-${b.toDays} à J-${b.fromDays}`);
  if (unknownSlices.length) warnings.push(`Tranches sans estimation (moins de ${minExposed} chambres exposées, tous canaux) : ${unknownSlices.join(", ")}. Elles ne retirent rien : pour les chambres qui les traversent, le carnet attendu est un plafond.`);

  return {
    asOf: options.asOf,
    method: profileModel ? "profile_hazard_recent_window_v2" : "actuarial_cancellation_by_channel_and_lead_v1",
    minExposed,
    pooled,
    channels,
    nights: [...nights.entries()].map(([stayDate, v]) => ({
      stayDate,
      rawRoomsOtb: v.raw,
      expectedRoomsOtb: Math.round(v.expected * 10) / 10,
      roomsWithUnestimatedSlices: v.unknown,
      standardDeviationRooms: Math.round(Math.sqrt(v.variance) * 10) / 10,
    })),
    channelSummary: [...perChannel.entries()]
      .map(([channel, v]) => ({ channel, rawRoomNights: v.raw, expectedRoomNights: Math.round(v.expected * 10) / 10, roomNightsWithUnestimatedSlices: v.unknown }))
      .filter((c) => c.rawRoomNights > 0)
      .sort((a, b) => (b.rawRoomNights - b.expectedRoomNights) - (a.rawRoomNights - a.expectedRoomNights)),
    warnings,
  };
}

export interface ExpectedOnTheBooksSummary {
  status: "available" | "no_future_nights" | "no_reservations";
  /** Source dont les réservations sont pondérées. */
  sourceSystem: string | null;
  /**
   * "reference" : source complète configurée (tout l'hôtel) ; "partial_source" : une seule source
   * partielle (canal / channel manager), pas tout l'hôtel : à lire comme le carnet de cette source.
   */
  perimeter: "reference" | "partial_source" | null;
  result: ExpectedOnTheBooksResult | null;
  /** Profils écartés des taux d'annulation et du pickup (réservations déposées puis annulées en masse). */
  unreliable?: UnreliableBookingSummary;
}

/**
 * Carnet attendu prêt à afficher, sur une seule source : la référence si elle est configurée,
 * sinon la source qui compte le plus de réservations (périmètre partiel, signalé).
 * `rows` doit contenir l'état courant des réservations, arrivées passées comprises (au moins
 * l'année écoulée) : ce sont elles qui donnent les taux d'annulation des tranches courtes.
 */
export function summarizeExpectedOnTheBooks(
  rows: Array<ExpectedBookingRow & { source_system: string }>,
  options: ExpectedOptions & { referenceSource: string | null },
): ExpectedOnTheBooksSummary {
  const asOfDate = options.asOf.slice(0, 10);
  const startDate = options.startDate > asOfDate ? options.startDate : asOfDate;
  if (startDate > options.endDate) return { status: "no_future_nights", sourceSystem: null, perimeter: null, result: null };
  let sourceSystem = options.referenceSource;
  let perimeter: ExpectedOnTheBooksSummary["perimeter"] = "reference";
  if (!sourceSystem) {
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.source_system, (counts.get(r.source_system) ?? 0) + 1);
    sourceSystem = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
    perimeter = "partial_source";
  }
  const own = rows.filter((r) => r.source_system === sourceSystem);
  if (!sourceSystem || own.length === 0) return { status: "no_reservations", sourceSystem: null, perimeter: null, result: null };
  return {
    status: "available",
    sourceSystem,
    perimeter,
    result: computeExpectedOnTheBooks(own, { asOf: options.asOf, startDate, endDate: options.endDate, minExposed: options.minExposed, model: options.model ?? "profile" }),
    unreliable: unreliableBookingFilter(own, { asOf: options.asOf }).summary,
  };
}
