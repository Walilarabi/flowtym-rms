/**
 * FLOWTYM RMS — tri du carnet : quelles réservations comptent dans la demande ?
 *
 * Un carnet peut contenir des réservations que l'hôtelier sait fausses ou très probablement
 * annulées (dépôts pour visa, lignes fictives du PMS, réservations jamais saisies au PMS). Ce
 * module est le point d'entrée UNIQUE de ce tri pour l'occupation, le pickup, les annulations, la
 * prévision et le prix. Toutes les règles sont des réglages PAR HÔTEL : sans réglage, rien n'est
 * écarté.
 *
 * Ordre de décision (le premier motif trouvé l'emporte) :
 * 1. décision manuelle de l'hôtelier (« écarter » ou « compter »), tracée ;
 * 2. ligne fictive du PMS (type de chambre désigné) ;
 * 3. règle de séjour (canaux × durée minimale × conditions) ;
 * 4. absente du PMS alors que le PMS a été exporté après la réservation ;
 * 5. profil massivement annulé, mesuré sur les arrivées récentes (unreliableBookingFilter).
 * Un motif trouvé sur la réservation du canal vaut pour la même réservation au PMS (référence canal).
 *
 * Garanties :
 * - écarter n'est PAS annuler : la ligne reste présente avec le statut « screened ». Elle sort des
 *   calculs de demande ; `heldRooms` donne les chambres qu'elle occupe toujours à l'inventaire ;
 * - une réservation dont l'arrivée est passée sans annulation a eu lieu : elle compte (sauf fictive) ;
 * - les arrivées écartées proches sont listées (`arrivingSoon`), car le client peut se présenter ;
 * - ni nom, ni nationalité, ni langue ne sont lus.
 *
 * Documentation : docs/BOOKING_SCREENING.md.
 */
import { currentStates, type ReservationEventRow } from "./importedData.ts";
import { rateConditionsOf, unreliableBookingFilter, type UnreliableBookingSummary } from "./expectedOnTheBooks.ts";

export const SCREENED_STATUS = "screened";
const DAY_MS = 86_400_000;
const ACTIVE = new Set(["confirmed", "checked_out"]);

export interface StayRule { label: string; channels: string[]; minNights: number; conditions: "refundable" | "any" }
export interface ScreeningSettings {
  enabled: boolean;
  /** Types de chambre du PMS qui n'existent pas physiquement (ex. « FICT »). */
  fictitiousRoomTypes: string[];
  stayRules: StayRule[];
  /** Une réservation du canal absente du PMS est douteuse, sauf si elle est plus récente que son export. */
  absentFromPms: boolean;
  /** Délai de saisie laissé à l'hôtel entre la réservation et l'export du PMS. */
  pmsEntryDelayHours: number;
  /** Écarte aussi les profils massivement annulés sur les arrivées récentes. */
  autoProfiles: boolean;
  /** Une arrivée écartée est signalée à partir de ce délai. */
  arrivingSoonDays: number;
}
export const DEFAULT_SCREENING: ScreeningSettings = {
  enabled: false, fictitiousRoomTypes: [], stayRules: [], absentFromPms: false, pmsEntryDelayHours: 24, autoProfiles: false, arrivingSoonDays: 7,
};

const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.trim().length <= max;
const textList = (v: unknown, max: number): string[] | null =>
  Array.isArray(v) && v.length <= max && v.every((x) => isText(x, 120)) ? [...new Set(v.map((x) => x.trim()))] : null;

/** Valide des réglages reçus ou relus. Une valeur invalide est refusée, jamais corrigée en silence. */
export function parseScreeningSettings(input: unknown): { ok: true; value: ScreeningSettings } | { ok: false; errors: string[] } {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return { ok: false, errors: ["Réglages invalides"] };
  const raw = input as Record<string, unknown>, errors: string[] = [], value: ScreeningSettings = { ...DEFAULT_SCREENING };
  for (const k of Object.keys(raw)) if (!Object.hasOwn(DEFAULT_SCREENING, k)) errors.push(`Réglage inconnu : ${k.slice(0, 60)}`);
  for (const k of ["enabled", "absentFromPms", "autoProfiles"] as const) {
    if (raw[k] === undefined) continue;
    if (typeof raw[k] === "boolean") value[k] = raw[k] as boolean; else errors.push(`${k} : oui ou non attendu`);
  }
  for (const [k, max] of [["pmsEntryDelayHours", 240], ["arrivingSoonDays", 60]] as const) {
    if (raw[k] === undefined) continue;
    if (Number.isInteger(raw[k]) && (raw[k] as number) >= 0 && (raw[k] as number) <= max) value[k] = raw[k] as number; else errors.push(`${k} : entier entre 0 et ${max}`);
  }
  if (raw.fictitiousRoomTypes !== undefined) {
    const list = textList(raw.fictitiousRoomTypes, 20);
    if (list) value.fictitiousRoomTypes = list; else errors.push("fictitiousRoomTypes : liste de 20 types au plus");
  }
  if (raw.stayRules !== undefined) {
    if (!Array.isArray(raw.stayRules) || raw.stayRules.length > 20) errors.push("stayRules : 20 règles au plus");
    else value.stayRules = raw.stayRules.flatMap((r, i) => {
      const channels = textList(r?.channels, 60), ok = isText(r?.label, 120) && channels?.length && Number.isInteger(r.minNights) && r.minNights >= 1 && r.minNights <= 365 && ["refundable", "any"].includes(r.conditions);
      if (!ok) { errors.push(`Règle de séjour ${i + 1} : libellé, au moins un canal, durée de 1 à 365 nuits et conditions attendus`); return []; }
      return [{ label: r.label.trim(), channels: channels!, minNights: r.minNights, conditions: r.conditions }];
    });
  }
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

export interface ManualDecision {
  source_system: string;
  external_reservation_id: string;
  /** « auto » : la décision manuelle est retirée, les règles s'appliquent de nouveau. */
  decision: "exclude" | "keep" | "auto";
  reason: string;
  decided_at: string;
}
export type ScreeningReason = "manual" | "fictitious_room" | "stay_rule" | "absent_from_pms" | "cancelled_profile";

export interface ScreenedBooking {
  sourceSystem: string; reservationKey: string; externalReservationId: string; channelReference: string | null;
  channel: string | null; ratePlan: string | null; arrivalDate: string; departureDate: string; rooms: number; status: string;
  reason: ScreeningReason; detail: string;
}
/** Active au PMS mais annulée au canal : la chambre est peut-être bloquée pour rien. Jamais écartée d'office. */
export interface CancelledInChannel { pmsReservationId: string; channelSource: string; channelReservationId: string; cancelledAt: string | null; arrivalDate: string; departureDate: string; rooms: number }

export interface ScreeningResult {
  events: ReservationEventRow[];
  /** Réservations actives écartées de la demande. */
  excluded: ScreenedBooking[];
  /** Réservations annulées sorties des taux d'annulation, pour les mêmes motifs. */
  excludedCancelled: number;
  arrivingSoon: ScreenedBooking[];
  cancelledInChannel: CancelledInChannel[];
  /** Raison pour laquelle un réglage actif n'a pas pu s'appliquer. */
  unavailable: Array<{ field: string; reason: string }>;
  autoProfiles: UnreliableBookingSummary | null;
}

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
const ms = (v: string | null | undefined): number | null => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
const rooms = (r: ReservationEventRow) => { const n = Number(r.rooms_count ?? 1); return Number.isFinite(n) && n > 0 ? n : 1; };
const nights = (r: ReservationEventRow) => Math.round((Date.parse(r.departure_date) - Date.parse(r.arrival_date)) / DAY_MS);

export interface ScreeningOptions {
  asOf: string;
  /** Date civile de l'hôtel. */
  today: string;
  settings: ScreeningSettings;
  decisions: ManualDecision[];
  /** Source complète (PMS) qui fait foi ; null si l'hôtel n'en a pas. */
  referenceSource: string | null;
  /** Exports par source : dernier export et période couverte. */
  exports: Array<{ sourceSystem: string; observedAt: string; coverageStart: string; coverageEnd: string }>;
  /** État des réservations dont l'arrivée est récente, pour mesurer les profils. */
  history?: ReservationEventRow[];
}

export function screenReservations(events: ReservationEventRow[], options: ScreeningOptions): ScreeningResult {
  const { settings, today, referenceSource } = options, asOfMs = ms(options.asOf);
  if (asOfMs === null) throw new Error("asOf must be an ISO timestamp");
  const result: ScreeningResult = { events, excluded: [], excludedCancelled: 0, arrivingSoon: [], cancelledInChannel: [], unavailable: [], autoProfiles: null };
  const latestDecision = new Map<string, ManualDecision>();
  for (const d of [...options.decisions].sort((a, b) => (ms(a.decided_at) ?? 0) - (ms(b.decided_at) ?? 0))) {
    if ((ms(d.decided_at) ?? Infinity) <= asOfMs) latestDecision.set(`${d.source_system}|${norm(d.external_reservation_id)}`, d);
  }
  const manualActive = [...latestDecision.values()].some((d) => d.decision !== "auto");
  const states = [...currentStates(events, asOfMs).values()];
  const pms = referenceSource ? states.filter((s) => s.source_system === referenceSource) : [];

  // Même réservation dans deux sources : seule la référence canal rapproche (jamais deux numéros internes).
  const pmsByRef = new Map<string, ReservationEventRow[]>();
  for (const s of pms) if (norm(s.channel_reference)) pmsByRef.set(norm(s.channel_reference), [...(pmsByRef.get(norm(s.channel_reference)) ?? []), s]);
  const pmsOf = (s: ReservationEventRow) => pmsByRef.get(norm(s.external_reservation_id)) ?? pmsByRef.get(norm(s.channel_reference)) ?? [];
  const channelRowsOf = new Map<ReservationEventRow, ReservationEventRow[]>();
  for (const s of states) if (s.source_system !== referenceSource) for (const p of pmsOf(s)) channelRowsOf.set(p, [...(channelRowsOf.get(p) ?? []), s]);
  for (const [p, list] of channelRowsOf) {
    if (!ACTIVE.has(p.status) || p.departure_date <= today || list.some((c) => ACTIVE.has(c.status))) continue;
    const c = list.find((x) => x.status === "cancelled");
    if (c) result.cancelledInChannel.push({ pmsReservationId: p.external_reservation_id, channelSource: c.source_system, channelReservationId: c.external_reservation_id, cancelledAt: c.cancelled_at ?? null, arrivalDate: p.arrival_date, departureDate: p.departure_date, rooms: rooms(p) });
  }
  if (!settings.enabled && !manualActive) return result;

  const fictitious = new Set(settings.enabled ? settings.fictitiousRoomTypes.map(norm) : []);
  if (fictitious.size && pms.length && !pms.some((s) => norm(s.room_type_label))) result.unavailable.push({ field: "lignes fictives", reason: "L'export PMS importé ne donne pas le type de chambre : les lignes fictives ne sont pas reconnaissables." });

  // Absence du PMS : jugée seulement sur la période couverte par son dernier export, et si l'export
  // porte la référence du canal (sans elle, tout paraîtrait absent).
  let pmsExport: ScreeningOptions["exports"][number] | null = null;
  if (settings.enabled && settings.absentFromPms) {
    for (const x of options.exports) if (x.sourceSystem === referenceSource && (ms(x.observedAt) ?? Infinity) <= asOfMs && (!pmsExport || ms(x.observedAt)! > ms(pmsExport.observedAt)!)) pmsExport = x;
    if (!pmsExport) result.unavailable.push({ field: "absentes du PMS", reason: "Aucun export PMS importé : l'absence ne peut pas être constatée." });
    else if (!pmsByRef.size) { pmsExport = null; result.unavailable.push({ field: "absentes du PMS", reason: "L'export PMS importé ne contient pas la référence du canal : aucune réservation n'est écartée pour absence." }); }
  }

  // Profils : appris séparément dans chaque source, une même réservation n'est jamais comptée deux fois.
  const profiles = new Map<string, ReturnType<typeof unreliableBookingFilter>>();
  if (settings.enabled && settings.autoProfiles) {
    const learn = options.history ?? states;
    for (const source of new Set(learn.map((s) => s.source_system))) profiles.set(source, unreliableBookingFilter(learn.filter((s) => s.source_system === source), { asOf: options.asOf }));
    result.autoProfiles = [...profiles.values()].map((p) => p.summary).sort((a, b) => b.judgedBookings - a.judgedBookings)[0] ?? null;
  }

  const manual = (s: ReservationEventRow) => latestDecision.get(`${s.source_system}|${norm(s.external_reservation_id)}`);
  const own = (s: ReservationEventRow): { reason: ScreeningReason; detail: string } | null => {
    if (!settings.enabled) return null;
    if (s.source_system === referenceSource && fictitious.has(norm(s.room_type_label))) return { reason: "fictitious_room", detail: `Ligne fictive (${s.room_type_label})` };
    const n = nights(s), conditions = rateConditionsOf(s.rate_plan_label);
    // Conditions inconnues : une règle « remboursable » ne s'applique pas, on n'invente pas la condition.
    const rule = settings.stayRules.find((r) => n >= r.minNights && r.channels.some((c) => norm(c) === norm(s.channel)) && (r.conditions === "any" || conditions === "refundable"));
    if (rule) return { reason: "stay_rule", detail: rule.label };
    if (pmsExport && s.source_system !== referenceSource && ACTIVE.has(s.status) && !pmsOf(s).length
      && s.arrival_date >= pmsExport.coverageStart && s.arrival_date < pmsExport.coverageEnd
      && ms(s.booked_at) !== null && ms(s.booked_at)! <= ms(pmsExport.observedAt)! - settings.pmsEntryDelayHours * 3_600_000) {
      return { reason: "absent_from_pms", detail: "Non saisie au PMS" };
    }
    if (profiles.get(s.source_system)?.isUnreliable(s)) return { reason: "cancelled_profile", detail: "Profil massivement annulé sur les arrivées récentes" };
    return null;
  };

  const screenedKeys = new Set<string>();
  for (const s of states) {
    const related = s.source_system === referenceSource ? channelRowsOf.get(s) ?? [] : pmsOf(s);
    const decision = [s, ...related].map(manual).filter((d) => d && d.decision !== "auto").sort((a, b) => ms(b!.decided_at)! - ms(a!.decided_at)!)[0];
    if (decision?.decision === "keep") continue;
    const found = decision ? { reason: "manual" as const, detail: decision.reason } : [s, ...related].map(own).find((x) => x) ?? null;
    if (!found) continue;
    const active = ACTIVE.has(s.status);
    // Séjour commencé avant aujourd'hui et jamais annulé : il a eu lieu, il compte.
    if (active && found.reason !== "fictitious_room" && s.arrival_date < today) continue;
    if (!active && s.status !== "cancelled") continue;
    screenedKeys.add(`${s.source_system}|${s.reservation_key}`);
    if (!active) { result.excludedCancelled++; continue; }
    result.excluded.push({
      sourceSystem: s.source_system, reservationKey: s.reservation_key, externalReservationId: s.external_reservation_id, channelReference: s.channel_reference ?? null,
      channel: s.channel ?? null, ratePlan: s.rate_plan_label ?? null, arrivalDate: s.arrival_date, departureDate: s.departure_date, rooms: rooms(s), status: s.status, ...found,
    });
  }
  result.excluded.sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate) || a.reservationKey.localeCompare(b.reservationKey));
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + settings.arrivingSoonDays * DAY_MS).toISOString().slice(0, 10);
  result.arrivingSoon = result.excluded.filter((e) => e.reason !== "fictitious_room" && e.arrivalDate >= today && e.arrivalDate <= soon);
  // Toutes les observations de la réservation : sinon le pickup compterait sa disparition.
  result.events = events.map((e) => screenedKeys.has(`${e.source_system}|${e.reservation_key}`) ? { ...e, status: SCREENED_STATUS, cancelled_at: null } : e);
  return result;
}

/**
 * Chambres occupées à l'inventaire par des réservations écartées, par nuit et dans une source.
 * Les lignes fictives n'occupent aucune vraie chambre.
 */
export function heldRooms(excluded: ScreenedBooking[], sourceSystem: string | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of excluded) {
    if (e.sourceSystem !== sourceSystem || e.reason === "fictitious_room") continue;
    for (let t = Date.parse(`${e.arrivalDate}T00:00:00Z`); t < Date.parse(`${e.departureDate}T00:00:00Z`); t += DAY_MS) {
      const d = new Date(t).toISOString().slice(0, 10);
      out.set(d, (out.get(d) ?? 0) + e.rooms);
    }
  }
  return out;
}
