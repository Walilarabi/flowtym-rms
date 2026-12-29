/**
 * FLOWTYM RMS — hôtels SYNTHÉTIQUES pour développement et tests.
 *
 * Tout ce qui sort de ce module est généré (graine fixe), jamais observé. Les noms portent
 * le préfixe « [SYNTHÉTIQUE] » et les lignes portent source_system = "synthetic_*".
 * Les agrégats (réalisé, photos de carnet) sont calculés à partir des MÊMES réservations :
 * carnet, pickup, annulations et réalisé sont donc cohérents entre eux.
 */
export type SyntheticProfileKey = "urbain" | "saisonnier" | "affaires" | "residence" | "groupe_annexe";

export interface SyntheticProfile {
  key: SyntheticProfileKey;
  name: string;
  city: string;
  segment: string;
  stars: number;
  baseRate: number;
  /** Occupation moyenne visée par mois (janvier → décembre). */
  monthly: number[];
  /** Multiplicateur de demande par jour, dimanche → samedi. */
  weekday: number[];
  avgLos: number;
  medianLead: number;
  cancelRate: number;
  roomTypes: Array<{ code: string; name: string; rooms: number; capacity: number; ratio: number }>;
  segments: Array<{ code: string; weight: number; rateFactor: number }>;
  channels: Array<{ code: string; weight: number; commissionPct: number }>;
}

const OTA_MIX = [
  { code: "Booking.com", weight: 0.42, commissionPct: 17 },
  { code: "Expedia", weight: 0.18, commissionPct: 18 },
  { code: "Direct", weight: 0.28, commissionPct: 3 },
  { code: "GDS", weight: 0.12, commissionPct: 12 },
];

export const SYNTHETIC_PROFILES: SyntheticProfile[] = [
  {
    key: "urbain", name: "[SYNTHÉTIQUE] Hôtel Urbain Rive Droite", city: "Paris", segment: "urban", stars: 4, baseRate: 165,
    monthly: [58, 62, 72, 78, 84, 88, 80, 70, 88, 86, 70, 72], weekday: [0.86, 0.94, 1.02, 1.05, 1.03, 1.05, 1.08],
    avgLos: 2.3, medianLead: 26, cancelRate: 0.21,
    roomTypes: [
      { code: "CLA", name: "Classique", rooms: 22, capacity: 2, ratio: 1 },
      { code: "SUP", name: "Supérieure", rooms: 16, capacity: 2, ratio: 1.18 },
      { code: "SUI", name: "Suite junior", rooms: 7, capacity: 4, ratio: 1.62 },
    ],
    segments: [{ code: "loisir", weight: 0.62, rateFactor: 1 }, { code: "affaires", weight: 0.25, rateFactor: 1.04 }, { code: "groupe", weight: 0.13, rateFactor: 0.82 }],
    channels: OTA_MIX,
  },
  {
    key: "saisonnier", name: "[SYNTHÉTIQUE] Hôtel des Dunes", city: "Biarritz", segment: "leisure", stars: 3, baseRate: 120,
    monthly: [22, 28, 38, 55, 66, 80, 94, 96, 74, 50, 30, 34], weekday: [0.92, 0.82, 0.84, 0.9, 1, 1.18, 1.22],
    avgLos: 3.4, medianLead: 48, cancelRate: 0.16,
    roomTypes: [
      { code: "STD", name: "Standard", rooms: 30, capacity: 2, ratio: 1 },
      { code: "MER", name: "Vue mer", rooms: 18, capacity: 2, ratio: 1.35 },
      { code: "FAM", name: "Familiale", rooms: 12, capacity: 4, ratio: 1.5 },
    ],
    segments: [{ code: "loisir", weight: 0.88, rateFactor: 1 }, { code: "affaires", weight: 0.05, rateFactor: 0.95 }, { code: "groupe", weight: 0.07, rateFactor: 0.8 }],
    channels: OTA_MIX,
  },
  {
    key: "affaires", name: "[SYNTHÉTIQUE] Hôtel Business Part-Dieu", city: "Lyon", segment: "business", stars: 4, baseRate: 138,
    monthly: [62, 68, 74, 70, 68, 74, 46, 34, 78, 80, 76, 48], weekday: [0.62, 1.18, 1.32, 1.3, 1.12, 0.72, 0.7],
    avgLos: 1.6, medianLead: 12, cancelRate: 0.14,
    roomTypes: [
      { code: "STD", name: "Standard", rooms: 60, capacity: 2, ratio: 1 },
      { code: "EXE", name: "Executive", rooms: 24, capacity: 2, ratio: 1.25 },
      { code: "SUI", name: "Suite", rooms: 6, capacity: 3, ratio: 1.9 },
    ],
    segments: [{ code: "affaires", weight: 0.66, rateFactor: 1 }, { code: "loisir", weight: 0.18, rateFactor: 0.92 }, { code: "groupe", weight: 0.16, rateFactor: 0.8 }],
    channels: [
      { code: "Direct", weight: 0.38, commissionPct: 3 }, { code: "GDS", weight: 0.3, commissionPct: 12 },
      { code: "Booking.com", weight: 0.24, commissionPct: 17 }, { code: "Expedia", weight: 0.08, commissionPct: 18 },
    ],
  },
  {
    key: "residence", name: "[SYNTHÉTIQUE] Résidence du Lac", city: "Annecy", segment: "aparthotel", stars: 3, baseRate: 98,
    monthly: [58, 70, 62, 58, 64, 74, 90, 94, 72, 58, 44, 66], weekday: [0.96, 0.95, 0.96, 0.97, 1, 1.06, 1.1],
    avgLos: 5.8, medianLead: 55, cancelRate: 0.12,
    roomTypes: [
      { code: "STU", name: "Studio", rooms: 40, capacity: 2, ratio: 1 },
      { code: "T2", name: "Appartement 2 pièces", rooms: 25, capacity: 4, ratio: 1.4 },
      { code: "T3", name: "Appartement 3 pièces", rooms: 10, capacity: 6, ratio: 1.9 },
    ],
    segments: [{ code: "loisir", weight: 0.78, rateFactor: 1 }, { code: "affaires", weight: 0.18, rateFactor: 0.88 }, { code: "groupe", weight: 0.04, rateFactor: 0.8 }],
    channels: OTA_MIX,
  },
  {
    key: "groupe_annexe", name: "[SYNTHÉTIQUE] Hôtel Annexe Gare", city: "Paris", segment: "urban", stars: 3, baseRate: 112,
    monthly: [52, 56, 66, 72, 78, 82, 74, 66, 82, 80, 64, 66], weekday: [0.86, 0.96, 1.04, 1.05, 1.02, 1.04, 1.06],
    avgLos: 1.9, medianLead: 18, cancelRate: 0.23,
    roomTypes: [
      { code: "STD", name: "Standard", rooms: 24, capacity: 2, ratio: 1 },
      { code: "TRI", name: "Triple", rooms: 8, capacity: 3, ratio: 1.3 },
    ],
    segments: [{ code: "loisir", weight: 0.7, rateFactor: 1 }, { code: "affaires", weight: 0.22, rateFactor: 1.02 }, { code: "groupe", weight: 0.08, rateFactor: 0.82 }],
    channels: OTA_MIX,
  },
];

export interface SyntheticReservation {
  id: string; bookedAt: string; cancelledAt: string | null; noShow: boolean;
  arrival: string; departure: string; roomType: string; segment: string; channel: string;
  nightlyRate: number; guests: number; commissionPct: number;
}
export interface SyntheticDay {
  date: string; capacity: number; outOfOrder: number; sold: number; revenue: number; commission: number;
  cancellations: number; arrivals: number; guests: number; bar: number;
  otb: Record<number, number>; otbRevenue: Record<number, number>;
}
export interface SyntheticDataset {
  profile: SyntheticProfile; asOf: string; rooms: number;
  /** Trace explicite, à reporter dans toute interface ou tout rapport. */
  kind: "synthetic";
  reservations: SyntheticReservation[];
  /** Nuitées passées ET futures ; les futures ne portent que le carnet connu à asOf. */
  days: SyntheticDay[];
  competitors: Array<{ name: string; rates: Array<{ date: string; observedAt: string; rate: number | null }> }>;
  budget: Array<{ month: string; occupancyPct: number; adr: number; rooms: number; revenue: number }>;
}

const DAY = 86_400_000;
export const addDaysIso = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const OTB_LEADS = [0, 1, 3, 7, 14, 21, 30, 45, 60, 90] as const;

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
function pick<T extends { weight: number }>(items: T[], r: () => number): T {
  let x = r() * items.reduce((s, i) => s + i.weight, 0);
  for (const i of items) { x -= i.weight; if (x <= 0) return i; }
  return items[items.length - 1];
}
const round2 = (n: number) => Math.round(n * 100) / 100;

export function generateSyntheticHotel(profile: SyntheticProfile, options: { asOf: string; historyDays?: number; futureDays?: number; seed?: number }): SyntheticDataset {
  const { asOf, historyDays = 1095, futureDays = 365 } = options;
  const today = asOf.slice(0, 10);
  const nowMs = Date.parse(asOf);
  const r = mulberry32((options.seed ?? 42) + SYNTHETIC_PROFILES.findIndex((p) => p.key === profile.key) * 1009);
  const rooms = profile.roomTypes.reduce((s, t) => s + t.rooms, 0);
  const first = addDaysIso(today, -historyDays);
  const total = historyDays + futureDays + 1;
  const dates = Array.from({ length: total }, (_, i) => addDaysIso(first, i));
  const index = new Map(dates.map((d, i) => [d, i]));
  // Chocs de demande datés (événements) et tendance annuelle : ce que les modèles doivent retrouver.
  const shock = dates.map(() => 0);
  for (let i = 0; i < total; i += 40 + Math.floor(r() * 45)) for (let k = 0; k < 3 && i + k < total; k++) shock[i + k] = 0.25 + r() * 0.25;
  const demand = dates.map((d, i) => {
    const dt = new Date(`${d}T00:00:00Z`);
    const m = dt.getUTCMonth(), next = (m + 1) % 12, w = (dt.getUTCDate() - 1) / 30;
    const season = profile.monthly[m] * (1 - w) + profile.monthly[next] * w;
    return Math.max(4, season * profile.weekday[dt.getUTCDay()] * (1 + 0.025 * (i - historyDays) / 365) * (1 + shock[i])) / 100;
  });
  const bar = dates.map((_, i) => round2(profile.baseRate * (0.62 + 0.62 * Math.min(1.25, demand[i])) * (1 + gauss(r) * 0.03)));

  const free = profile.roomTypes.map((t) => new Int16Array(total + 40).fill(t.rooms));
  const reservations: SyntheticReservation[] = [];
  let serial = 0;
  for (let i = 0; i < total; i++) {
    // Demande brute (annulations comprises) ; l'inventaire refuse ce qui ne tient pas.
    const expected = (demand[i] * rooms) / profile.avgLos / (1 - profile.cancelRate * 0.82);
    const arrivals = Math.max(0, Math.round(expected + gauss(r) * Math.sqrt(expected) * 0.75));
    for (let a = 0; a < arrivals; a++) {
      const seg = pick(profile.segments, r), chan = pick(profile.channels, r);
      const los = Math.max(1, Math.min(28, Math.round(1 + -Math.log(1 - r()) * (profile.avgLos - 0.75))));
      const lead = Math.max(0, Math.min(360, Math.round(profile.medianLead * Math.exp(gauss(r) * 0.95) * (seg.code === "groupe" ? 2 : 1))));
      const typeIndex = profile.roomTypes.indexOf(pick(profile.roomTypes.map((t) => Object.assign(t, { weight: t.rooms })) as any, r) as any);
      const type = profile.roomTypes[typeIndex];
      const bookedMs = Date.parse(`${dates[i]}T00:00:00Z`) - lead * DAY - Math.floor(r() * 0.6 * DAY);
      const cancels = r() < profile.cancelRate;
      const cancelMs = cancels ? bookedMs + (Date.parse(`${dates[i]}T00:00:00Z`) - bookedMs) * (0.15 + 0.85 * Math.sqrt(r())) : null;
      const rate = round2(bar[i] * type.ratio * seg.rateFactor * (1 - Math.min(0.1, los * 0.008)) * (1 + gauss(r) * 0.05));
      const noShow = !cancels && r() < 0.012;
      if (bookedMs > nowMs) continue; // Réservation future : inconnue à asOf, jamais fournie.
      const nights = Array.from({ length: los }, (_, k) => i + k);
      // Une annulation à venir occupe encore l'inventaire : elle n'est pas connue à asOf.
      const holds = !cancels || (cancelMs !== null && cancelMs > nowMs);
      if (holds && nights.some((n) => free[typeIndex][n] <= 0)) continue;
      if (holds) for (const n of nights) free[typeIndex][n]--;
      reservations.push({
        id: `SYN-${profile.key}-${++serial}`, bookedAt: new Date(bookedMs).toISOString(),
        cancelledAt: cancelMs !== null && cancelMs <= nowMs ? new Date(cancelMs).toISOString() : null,
        noShow: noShow && dates[i] < today, arrival: dates[i], departure: addDaysIso(dates[i], los), roomType: type.code,
        segment: seg.code, channel: chan.code, nightlyRate: rate, guests: 1 + Math.floor(r() * type.capacity), commissionPct: chan.commissionPct,
      });
    }
  }

  const days: SyntheticDay[] = dates.map((date, i) => ({
    date, capacity: rooms, outOfOrder: 0, sold: 0, revenue: 0, commission: 0, cancellations: 0, arrivals: 0, guests: 0, bar: bar[i],
    otb: Object.fromEntries(OTB_LEADS.map((l) => [l, 0])), otbRevenue: Object.fromEntries(OTB_LEADS.map((l) => [l, 0])),
  }));
  for (const res of reservations) {
    const start = index.get(res.arrival)!;
    const nights = Math.round((Date.parse(res.departure) - Date.parse(res.arrival)) / DAY);
    const bookedMs = Date.parse(res.bookedAt), cancelledMs = res.cancelledAt ? Date.parse(res.cancelledAt) : null;
    for (let k = 0; k < nights && start + k < total; k++) {
      const day = days[start + k];
      const nightMs = Date.parse(`${day.date}T00:00:00Z`);
      if (cancelledMs === null) {
        day.sold++; day.revenue += res.nightlyRate; day.commission += (res.nightlyRate * res.commissionPct) / 100; day.guests += res.guests;
      } else if (k === 0) day.cancellations++;
      if (k === 0 && cancelledMs === null) day.arrivals++;
      for (const l of OTB_LEADS) {
        const cut = nightMs - l * DAY + (l === 0 ? DAY : 0);
        if (bookedMs < cut && (cancelledMs === null || cancelledMs >= cut)) { day.otb[l]++; day.otbRevenue[l] += res.nightlyRate; }
      }
    }
  }
  for (const d of days) { d.revenue = round2(d.revenue); d.commission = round2(d.commission); for (const l of OTB_LEADS) d.otbRevenue[l] = round2(d.otbRevenue[l]); }

  const competitors = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"].map((n, c) => {
    const level = 0.86 + c * 0.075;
    const rates: Array<{ date: string; observedAt: string; rate: number | null }> = [];
    for (let i = historyDays; i < Math.min(total, historyDays + 120); i++) {
      for (const age of [7, 1]) rates.push({
        date: dates[i], observedAt: new Date(nowMs - age * DAY + 3_600_000).toISOString(),
        rate: demand[i] > 0.98 && r() < 0.3 ? null : Math.round(bar[i] * level * (1 + gauss(r) * 0.05)),
      });
    }
    return { name: `[SYNTHÉTIQUE] Concurrent ${n}`, rates };
  });

  const year = Number(today.slice(0, 4));
  const budget = [year, year + 1].flatMap((y) => profile.monthly.map((occ, m) => {
    const monthDays = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const occupancyPct = round2(Math.min(96, occ * 1.02));
    const sold = Math.round((rooms * monthDays * occupancyPct) / 100);
    const adr = round2(profile.baseRate * (0.62 + (0.62 * occ) / 100) * 1.12);
    return { month: `${y}-${String(m + 1).padStart(2, "0")}-01`, occupancyPct, adr, rooms: sold, revenue: round2(sold * adr) };
  }));
  return { kind: "synthetic", profile, asOf, rooms, reservations, days, competitors, budget };
}
