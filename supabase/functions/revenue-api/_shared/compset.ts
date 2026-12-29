/**
 * Rate shopper : calculs purs sur des relevés de prix concurrents déjà importés ou saisis.
 * Aucun prix n'est collecté, estimé ni interpolé ici. Une nuit sans relevé reste « missing »,
 * distincte de « sold_out » (relevé présent, hôtel complet).
 * Médiane, minimum et maximum : calculateCompsetSummary (kpi.ts), seule définition du produit.
 */
import { calculateCompsetSummary, calculateMedian, calculatePublishedRateIndex } from "./kpi.ts";

export type Availability = "available" | "sold_out" | "closed" | "unknown" | "not_comparable";
export type MappingQuality = "comparable" | "approximate" | "not_comparable";
export type CompsetObservation = {
  id: string; competitorId: string | null; competitorName: string; stayDate: string; observedAt: string; source: string;
  status: Availability; rate: number | null; currency: string; roomLabel: string | null; planLabel: string | null;
  los: number | null; guests: number | null; channel: string | null; breakfast: boolean | null; refundable: boolean | null;
};
export type CategoryMapping = { competitorId: string; label: string; roomTypeId: string | null; quality: MappingQuality };
export type CompsetMember = { competitorId: string; name: string; weight: number; activeFrom: string | null; activeTo: string | null };
export type CompsetCriteria = {
  asOf: string; currency: string; maxAgeHours: number;
  roomTypeId: string | null; los: number | null; guests: number | null; channel: string | null; plan: string | null;
  /** Libellé de référence du moteur : comparable d'office avec la catégorie de référence, sans correspondance saisie. */
  referenceLabel: string | null; referenceRoomTypeId: string | null;
};
export type ExclusionReason = "currency" | "future" | "status" | "los" | "guests" | "channel" | "plan" | "category_unmapped" | "category_other" | "category_not_comparable";
export type Comparability = { ok: true; approximate: boolean; unspecified: string[] } | { ok: false; reason: ExclusionReason };

export const EXCLUSION_LABELS: Record<ExclusionReason, string> = {
  currency: "autre devise", future: "relevé postérieur à la date d'analyse", status: "relevé en erreur ou non comparable",
  los: "autre durée de séjour", guests: "autre nombre de personnes", channel: "autre canal", plan: "autre condition tarifaire",
  category_unmapped: "catégorie non rapprochée", category_other: "rapprochée d'une autre catégorie", category_not_comparable: "catégorie déclarée non comparable",
};

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
const HOUR = 3_600_000;
export const ageHours = (asOf: string, at: string) => (Date.parse(asOf) - Date.parse(at)) / HOUR;
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

const mapKey = (competitorId: string, label: string) => `${competitorId}|${norm(label)}`;
export function indexMappings(mappings: CategoryMapping[]): Map<string, CategoryMapping> {
  return new Map(mappings.map((m) => [mapKey(m.competitorId, m.label), m]));
}

/** Un relevé est-il comparable aux critères choisis ? Une dimension vide est acceptée et signalée. */
export function classify(o: CompsetObservation, c: CompsetCriteria, mappings: Map<string, CategoryMapping>): Comparability {
  if (!(ageHours(c.asOf, o.observedAt) >= 0)) return { ok: false, reason: "future" };
  if (norm(o.currency) !== norm(c.currency)) return { ok: false, reason: "currency" };
  if (o.status === "unknown" || o.status === "not_comparable") return { ok: false, reason: "status" };
  const unspecified: string[] = [];
  const dim = (wanted: string | number | null, got: string | number | null, name: string) => {
    if (wanted === null || wanted === "") return true;
    if (got === null || got === "") { unspecified.push(name); return true; }
    return typeof wanted === "string" ? norm(wanted) === norm(String(got)) : wanted === got;
  };
  if (!dim(c.los, o.los, "durée")) return { ok: false, reason: "los" };
  if (!dim(c.guests, o.guests, "personnes")) return { ok: false, reason: "guests" };
  if (!dim(c.channel, o.channel, "canal")) return { ok: false, reason: "channel" };
  if (!dim(c.plan, o.planLabel, "conditions")) return { ok: false, reason: "plan" };
  let approximate = false;
  if (norm(o.roomLabel) === "") unspecified.push("catégorie");
  else {
    const m = o.competitorId ? mappings.get(mapKey(o.competitorId, o.roomLabel!)) : undefined;
    if (m) {
      if (m.quality === "not_comparable") return { ok: false, reason: "category_not_comparable" };
      if (c.roomTypeId && m.roomTypeId !== c.roomTypeId) return { ok: false, reason: "category_other" };
      approximate = m.quality === "approximate";
    } else if (c.referenceLabel && norm(o.roomLabel) === norm(c.referenceLabel)) {
      if (c.roomTypeId && c.referenceRoomTypeId && c.roomTypeId !== c.referenceRoomTypeId) return { ok: false, reason: "category_other" };
    } else return { ok: false, reason: "category_unmapped" };
  }
  return { ok: true, approximate, unspecified };
}

export type RateCell = {
  competitorId: string;
  state: "available" | "sold_out" | "closed" | "missing" | "inactive";
  rate: number | null; observedAt: string | null; source: string | null; channel: string | null; roomLabel: string | null; planLabel: string | null;
  breakfast: boolean | null; refundable: boolean | null;
  ageHours: number | null; stale: boolean; approximate: boolean; unspecified: string[];
  previous: { state: "available" | "sold_out" | "closed"; rate: number | null; observedAt: string } | null;
};
export type OwnRate = { rate: number | null; source: string; asOf: string | null; stopSell: boolean };
export type RateDay = {
  date: string; own: OwnRate | null; cells: RateCell[];
  median: number | null; minimum: number | null; maximum: number | null; weightedAverage: number | null;
  available: number; soldOut: number; stale: number; missing: number;
  /** 1 = tarif le plus élevé parmi l'hôtel et les concurrents disponibles et frais. */
  rank: number | null; rankOf: number | null;
  /** Tarif de l'hôtel / médiane × 100. */
  index: number | null; unavailableReason: string | null;
};

const isActive = (m: CompsetMember, date: string) => (!m.activeFrom || m.activeFrom <= date) && (!m.activeTo || m.activeTo >= date);

/** Relevés d'une nuit : le plus récent d'abord ; à instant égal, le prix disponible le plus bas (celui que voit le client). */
function sortObservations(a: CompsetObservation, b: CompsetObservation): number {
  return Date.parse(b.observedAt) - Date.parse(a.observedAt)
    || Number(b.status === "available") - Number(a.status === "available")
    || (a.rate ?? Infinity) - (b.rate ?? Infinity) || (a.id < b.id ? -1 : 1);
}

export function buildRateGrid(input: {
  dates: string[]; members: CompsetMember[]; observations: CompsetObservation[]; mappings: CategoryMapping[];
  own: Map<string, OwnRate>; criteria: CompsetCriteria; minimumHotels: number;
}): { days: RateDay[]; exclusions: Partial<Record<ExclusionReason, number>>; outsideGroup: number; comparable: number; approximate: number; unspecified: number } {
  const { criteria: c, members } = input, maps = indexMappings(input.mappings);
  const memberIds = new Set(members.map((m) => m.competitorId));
  const exclusions: Partial<Record<ExclusionReason, number>> = {};
  const cells = new Map<string, Array<{ o: CompsetObservation; approximate: boolean; unspecified: string[] }>>();
  let outsideGroup = 0, comparable = 0, approximate = 0, unspecified = 0;
  for (const o of input.observations) {
    if (!o.competitorId || !memberIds.has(o.competitorId)) { outsideGroup++; continue; }
    const k = classify(o, c, maps);
    if (!k.ok) { exclusions[k.reason] = (exclusions[k.reason] ?? 0) + 1; continue; }
    comparable++;
    if (k.approximate) approximate++;
    if (k.unspecified.length) unspecified++;
    const key = `${o.stayDate}|${o.competitorId}`, entry = { o, approximate: k.approximate, unspecified: k.unspecified };
    const list = cells.get(key);
    if (list) list.push(entry); else cells.set(key, [entry]);
  }
  const days = input.dates.map((date): RateDay => {
    const row = members.map((m): RateCell => {
      const empty = { competitorId: m.competitorId, rate: null, observedAt: null, source: null, channel: null, roomLabel: null, planLabel: null, breakfast: null, refundable: null, ageHours: null, stale: false, approximate: false, unspecified: [], previous: null };
      if (!isActive(m, date)) return { ...empty, state: "inactive" };
      const list = (cells.get(`${date}|${m.competitorId}`) ?? []).sort((x, y) => sortObservations(x.o, y.o));
      const last = list[0];
      if (!last) return { ...empty, state: "missing" };
      const prev = list.find((x) => Date.parse(x.o.observedAt) < Date.parse(last.o.observedAt))?.o;
      const age = ageHours(c.asOf, last.o.observedAt);
      return {
        competitorId: m.competitorId, state: last.o.status as RateCell["state"], rate: last.o.rate, observedAt: last.o.observedAt, source: last.o.source,
        channel: last.o.channel, roomLabel: last.o.roomLabel, planLabel: last.o.planLabel, breakfast: last.o.breakfast, refundable: last.o.refundable,
        ageHours: round(age, 1), stale: age > c.maxAgeHours, approximate: last.approximate, unspecified: last.unspecified,
        previous: prev ? { state: prev.status as "available", rate: prev.rate, observedAt: prev.observedAt } : null,
      };
    });
    const summary = calculateCompsetSummary(row.filter((x) => x.observedAt).map((x) => ({
      rate: x.rate, availability: x.state === "available" || x.state === "sold_out" ? x.state : "unknown", observedAt: x.observedAt!, currency: c.currency,
    })), { asOf: c.asOf, maxAgeHours: c.maxAgeHours, currency: c.currency });
    const fresh = row.filter((x) => x.state === "available" && !x.stale && x.rate !== null);
    const weights = fresh.map((x) => members.find((m) => m.competitorId === x.competitorId)!.weight);
    const total = weights.reduce((s, w) => s + w, 0);
    const own = input.own.get(date) ?? null, enough = summary.availableCount >= input.minimumHotels;
    const ownRate = own && !own.stopSell ? own.rate : null;
    const reason = !enough ? `${summary.availableCount} concurrent(s) comparable(s) et frais, ${input.minimumHotels} requis`
      : own?.stopSell ? "Vente fermée ce jour pour cette catégorie" : ownRate === null ? "Tarif de l'hôtel inconnu" : null;
    return {
      date, own, cells: row, median: summary.median, minimum: summary.minimum, maximum: summary.maximum,
      weightedAverage: total > 0 ? round(fresh.reduce((s, x, i) => s + x.rate! * weights[i], 0) / total) : null,
      available: summary.availableCount, soldOut: summary.soldOutCount, stale: row.filter((x) => x.stale).length, missing: row.filter((x) => x.state === "missing").length,
      rank: enough && ownRate !== null ? 1 + fresh.filter((x) => x.rate! > ownRate).length : null, rankOf: enough && ownRate !== null ? fresh.length + 1 : null,
      index: enough && ownRate !== null ? calculatePublishedRateIndex(ownRate, summary.median) : null, unavailableReason: reason,
    };
  });
  return { days, exclusions, outsideGroup, comparable, approximate, unspecified };
}

export type Positioning = { nights: number; compared: number; averageIndex: number | null; above: number; aligned: number; below: number };
/** Moyenne simple des indices des nuits comparables ; ±2 points autour de 100 = aligné. */
export function summarizePositioning(days: RateDay[]): Positioning {
  const idx = days.map((d) => d.index).filter((v): v is number => v !== null);
  return {
    nights: days.length, compared: idx.length, averageIndex: idx.length ? round(idx.reduce((a, b) => a + b, 0) / idx.length, 1) : null,
    above: idx.filter((v) => v > 102).length, aligned: idx.filter((v) => v >= 98 && v <= 102).length, below: idx.filter((v) => v < 98).length,
  };
}

export type RateChange = {
  date: string; competitorId: string; kind: "increase" | "decrease" | "sold_out" | "reopened" | "closed";
  from: number | null; to: number | null; changePct: number | null; previousAt: string; observedAt: string;
};
/** Écarts entre les deux derniers relevés comparables d'une même nuit et d'un même concurrent. */
export function detectRateChanges(days: RateDay[], thresholdPct: number): RateChange[] {
  const out: RateChange[] = [];
  for (const d of days) for (const c of d.cells) {
    if (!c.previous || !c.observedAt || c.stale) continue;
    const base = { date: d.date, competitorId: c.competitorId, from: c.previous.rate, to: c.rate, previousAt: c.previous.observedAt, observedAt: c.observedAt };
    if (c.state === "available" && c.previous.state === "available" && c.rate !== null && c.previous.rate) {
      const pct = 100 * (c.rate - c.previous.rate) / c.previous.rate;
      if (pct !== 0 && Math.abs(pct) >= thresholdPct) out.push({ ...base, kind: pct > 0 ? "increase" : "decrease", changePct: round(pct, 1) });
    } else if (c.state !== c.previous.state && c.state !== "missing" && c.state !== "inactive") {
      out.push({ ...base, kind: c.state === "sold_out" ? "sold_out" : c.state === "closed" ? "closed" : "reopened", changePct: null });
    }
  }
  return out.sort((a, b) => Math.abs(b.changePct ?? 1000) - Math.abs(a.changePct ?? 1000) || a.date.localeCompare(b.date));
}

export type QualityRow = { competitorId: string; expected: number; observed: number; fresh: number; coveragePct: number | null; medianAgeHours: number | null; lastObservedAt: string | null; approximate: number };
export function compsetQuality(days: RateDay[], members: CompsetMember[]): QualityRow[] {
  return members.map((m) => {
    const cells = days.map((d) => d.cells.find((c) => c.competitorId === m.competitorId)!).filter((c) => c.state !== "inactive");
    const seen = cells.filter((c) => c.observedAt);
    return {
      competitorId: m.competitorId, expected: cells.length, observed: seen.length, fresh: seen.filter((c) => !c.stale).length,
      coveragePct: cells.length ? round(100 * seen.length / cells.length, 1) : null, medianAgeHours: calculateMedian(seen.map((c) => c.ageHours!)),
      lastObservedAt: seen.reduce<string | null>((a, c) => !a || Date.parse(c.observedAt!) > Date.parse(a) ? c.observedAt : a, null), approximate: seen.filter((c) => c.approximate).length,
    };
  });
}

export type HistoryPoint = { observedAt: string; state: "available" | "sold_out" | "closed"; rate: number | null; source: string; channel: string | null; roomLabel: string | null; planLabel: string | null };
/** Évolution des relevés comparables d'une nuit : un point par concurrent et par instant de relevé. */
export function nightHistory(observations: CompsetObservation[], members: CompsetMember[], mappings: CategoryMapping[], criteria: CompsetCriteria): Array<{ competitorId: string; name: string; points: HistoryPoint[] }> {
  const maps = indexMappings(mappings);
  return members.map((m) => {
    const list = observations.filter((o) => o.competitorId === m.competitorId && classify(o, criteria, maps).ok).sort(sortObservations);
    const seen = new Set<string>(), points: HistoryPoint[] = [];
    for (const o of list) {
      if (seen.has(o.observedAt)) continue;
      seen.add(o.observedAt);
      points.push({ observedAt: o.observedAt, state: o.status as HistoryPoint["state"], rate: o.rate, source: o.source, channel: o.channel, roomLabel: o.roomLabel, planLabel: o.planLabel });
    }
    return { competitorId: m.competitorId, name: m.name, points: points.reverse() };
  });
}

export type OwnChannelObservation = { id: string; stayDate: string; channel: string; observedAt: string; rate: number | null; status: "available" | "sold_out" | "closed"; los: number | null; guests: number | null; source: string; conditions: string | null; direct: boolean };
export type ParityNight = { date: string; channels: Array<OwnChannelObservation & { gapPct: number | null; stale: boolean }>; directRate: number | null; lowestOther: number | null; state: "aligned" | "undercut" | "direct_lower" | "unavailable"; reason: string | null };
/**
 * Parité : compare le tarif direct relevé et les autres canaux de l'hôtel, à durée et occupation identiques.
 * Les relevés sont ceux de l'hôtel lui-même ; sans relevé direct et au moins un autre canal frais, aucun verdict.
 */
export function buildParity(rows: OwnChannelObservation[], options: { asOf: string; maxAgeHours: number; tolerancePct: number; los: number; guests: number }): ParityNight[] {
  const byNight = new Map<string, Map<string, OwnChannelObservation>>();
  for (const r of rows) {
    if (!(ageHours(options.asOf, r.observedAt) >= 0) || r.los !== options.los || r.guests !== options.guests) continue;
    const m = byNight.get(r.stayDate) ?? new Map<string, OwnChannelObservation>(), k = norm(r.channel), prev = m.get(k);
    if (!prev || Date.parse(r.observedAt) > Date.parse(prev.observedAt)) m.set(k, r);
    byNight.set(r.stayDate, m);
  }
  return [...byNight].sort(([a], [b]) => a.localeCompare(b)).map(([date, m]) => {
    const list = [...m.values()].map((r) => ({ ...r, stale: ageHours(options.asOf, r.observedAt) > options.maxAgeHours }));
    const usable = list.filter((r) => !r.stale && r.status === "available" && r.rate !== null);
    const direct = usable.filter((r) => r.direct).map((r) => r.rate!), others = usable.filter((r) => !r.direct).map((r) => r.rate!);
    const directRate = direct.length ? Math.min(...direct) : null, lowestOther = others.length ? Math.min(...others) : null;
    const gap = directRate !== null && lowestOther !== null ? 100 * (lowestOther - directRate) / directRate : null;
    return {
      date, directRate, lowestOther,
      channels: list.map((r) => ({ ...r, gapPct: directRate !== null && !r.direct && r.rate !== null && !r.stale ? round(100 * (r.rate - directRate) / directRate, 1) : null })).sort((a, b) => Number(b.direct) - Number(a.direct) || a.channel.localeCompare(b.channel)),
      state: gap === null ? "unavailable" : gap < -options.tolerancePct ? "undercut" : gap > options.tolerancePct ? "direct_lower" : "aligned",
      reason: gap !== null ? null : directRate === null ? "Aucun relevé frais du canal direct" : "Aucun relevé frais d'un autre canal",
    };
  });
}
