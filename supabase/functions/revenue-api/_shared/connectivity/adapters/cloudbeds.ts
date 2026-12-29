/**
 * Adaptateur Cloudbeds API v1.3 : réservations, tarifs et restrictions, lecture seule.
 * Testé sur réponses synthétiques. Format vérifié le 29/12/2026 dans la documentation officielle :
 * https://developers.cloudbeds.com/reference/get_getreservationswithratedetails-2
 * https://developers.cloudbeds.com/reference/get_getrateplans-2
 * Le nom et les coordonnées du client ne sont ni demandés (includeGuestsDetails=false) ni conservés.
 */
import type { ConnectorReadPort, FlowRecord, HttpClient, ReadFlow, ReadPage, ReadRequest } from "../connectorPorts.ts";
import { ConnectorError, send } from "../resilience.ts";

type Room = { roomTypeID?: string | null; roomTypeName?: string | null; subReservationID?: string | null; rateName?: string | null; ratePlanNamePublic?: string | null; adults?: number | string | null; children?: number | string | null; roomCheckIn?: string | null; roomCheckOut?: string | null; marketCode?: string | null; roomStatus?: string | null; detailedRoomRates?: Record<string, number | string> | null };
export type CloudbedsReservation = { reservationID: string; status: string; dateCreatedUTC?: string | null; dateModifiedUTC?: string | null; dateCancelledUTC?: string | null; reservationCheckIn: string; reservationCheckOut: string; sourceName?: string | null; sourceReservationID?: string | null; propertyCurrency?: string | null; rooms?: Room[] | null };
export type CloudbedsRate = { rateID: string; isDerived?: boolean; roomTypeID: string; ratePlanID?: string | null; ratePlanNamePublic?: string | null; roomRateDetailed?: Array<{ date: string; rate?: number | string; roomsAvailable?: number; closedToArrival?: boolean; closedToDeparture?: boolean; blocked?: boolean; minLos?: number; maxLos?: number }> };
export type CloudbedsConfig = { baseUrl: string; propertyId: string; apiKey: string; currency: string };

const STATUS: Record<string, string> = { confirmed: "confirmed", not_confirmed: "tentative", canceled: "cancelled", checked_in: "confirmed", checked_out: "checked_out", no_show: "no_show" };
const day = (v: string | null | undefined) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
/** Cloudbeds écrit « 2026-12-29 08:00:00 » en UTC, sans fuseau. */
const utc = (v: string | null | undefined) => v && Number.isFinite(Date.parse(v.replace(" ", "T").replace(/Z?$/, "Z"))) ? new Date(v.replace(" ", "T").replace(/Z?$/, "Z")).toISOString() : null;

/** Une observation par chambre : chaque chambre a sa catégorie, ses dates et son montant. */
export function mapCloudbedsReservation(r: CloudbedsReservation): { records: FlowRecord[]; skipped: string | null } {
  const status = STATUS[r.status];
  if (!status) return { records: [], skipped: `statut Cloudbeds inconnu « ${r.status} »` };
  const rooms = r.rooms?.length ? r.rooms : [{} as Room], records: FlowRecord[] = [];
  for (const [i, x] of rooms.entries()) {
    const arrival = day(x.roomCheckIn) ?? day(r.reservationCheckIn), departure = day(x.roomCheckOut) ?? day(r.reservationCheckOut);
    if (!arrival || !departure || departure <= arrival) return { records: [], skipped: "dates illisibles ou séjour sans nuit" };
    const s = x.roomStatus === "cancelled" ? "cancelled" : status, key = x.subReservationID || `${r.reservationID}#${i + 1}`;
    const amounts = Object.values(x.detailedRoomRates ?? {}).map(Number), known = amounts.length > 0 && amounts.every((a) => Number.isFinite(a) && a >= 0);
    const guests = Number(x.adults ?? 0) + Number(x.children ?? 0);
    records.push({ key, data: {
      reservation_key: key, external_reservation_id: r.reservationID, channel_reference: r.sourceReservationID || null, status: s, booked_at: utc(r.dateCreatedUTC), source_updated_at: utc(r.dateModifiedUTC), cancelled_at: s === "cancelled" ? utc(r.dateCancelledUTC) : null,
      arrival_date: arrival, departure_date: departure, rooms_count: 1, guests_count: guests > 0 ? guests : null, room_type_label: x.roomTypeName ?? x.roomTypeID ?? null, rate_plan_label: x.ratePlanNamePublic ?? x.rateName ?? null, channel: r.sourceName ?? null, segment: x.marketCode ?? null,
      // La documentation ne dit pas si detailedRoomRates est hors taxes : base « inconnue », donc hors ADR.
      room_revenue: known ? Math.round(100 * amounts.reduce((a, b) => a + b, 0)) / 100 : null, revenue_basis: "unknown", currency: r.propertyCurrency ?? null,
    } });
  }
  return { records, skipped: null };
}

export class CloudbedsConnector implements ConnectorReadPort {
  readonly providerId = "cloudbeds";
  readonly flows = ["reservations", "rates", "restrictions"] as const;
  constructor(private readonly config: CloudbedsConfig, private readonly http: HttpClient, private readonly now: () => Date) {}
  private async get(operation: string, params: Record<string, string>): Promise<{ data: unknown[]; total: number }> {
    const res = await send(this.http, "Cloudbeds", { method: "GET", url: `${this.config.baseUrl}/api/v1.3/${operation}?${new URLSearchParams({ propertyID: this.config.propertyId, ...params })}`, headers: { "x-api-key": this.config.apiKey } }, this.now());
    const b = res.body as { success?: boolean; data?: unknown; total?: number; message?: string } | null;
    if (!b || typeof b.success !== "boolean") throw new ConnectorError("CONTRACT_VIOLATION", "Réponse Cloudbeds illisible");
    // Cloudbeds peut répondre 200 avec success=false.
    if (!b.success) throw new ConnectorError("REQUEST_REFUSED", "Cloudbeds refuse la demande (success=false)");
    if (!Array.isArray(b.data)) throw new ConnectorError("CONTRACT_VIOLATION", "Réponse Cloudbeds sans liste");
    return { data: b.data, total: Number(b.total ?? b.data.length) };
  }
  async readPage(flow: ReadFlow, r: ReadRequest, page: string | null): Promise<ReadPage> {
    if (flow === "reservations") {
      const n = page ? Number(page) : 1, stamp = (iso: string) => iso.slice(0, 19).replace("T", " ");
      const filter: Record<string, string> = r.modifiedSince ? { modifiedFrom: stamp(r.modifiedSince), modifiedTo: stamp(r.asOf) } : { reservationCheckOutFrom: r.window.from };
      const { data, total } = await this.get("getReservationsWithRateDetails", { ...filter, includeGuestsDetails: "false", pageNumber: String(n), pageSize: "100" });
      const out: ReadPage = { records: [], skipped: [], next: data.length && n * 100 < total ? String(n + 1) : null };
      // Départs après le début de fenêtre ; les arrivées après la fin sont hors demande.
      for (const x of data as CloudbedsReservation[]) { if (!r.modifiedSince && day(x.reservationCheckIn)! > r.window.to) continue; const m = mapCloudbedsReservation(x); out.records.push(...m.records); if (m.skipped) out.skipped.push({ sourceId: x.reservationID, reason: m.skipped }); }
      return out;
    }
    const { data } = await this.get("getRatePlans", { startDate: r.window.from, endDate: r.window.to, detailedRates: "true" });
    const records: FlowRecord[] = [], skipped: ReadPage["skipped"] = [];
    for (const p of data as CloudbedsRate[]) for (const d of p.roomRateDetailed ?? []) {
      const key = `${d.date}|${p.roomTypeID}|${p.rateID}`, base = { stayDate: d.date, roomTypeCode: p.roomTypeID, ratePlanCode: p.ratePlanNamePublic ?? p.rateID };
      if (flow === "restrictions") records.push({ key, data: { ...base, minStay: d.minLos || null, maxStay: d.maxLos || null, closedToArrival: !!d.closedToArrival, closedToDeparture: !!d.closedToDeparture, stopSell: !!d.blocked } });
      else if (Number(d.rate) > 0) records.push({ key, data: { ...base, amount: Number(d.rate), currency: this.config.currency, derived: !!p.isDerived } });
      else skipped.push({ sourceId: key, reason: "tarif absent ou nul" });
    }
    return { records, skipped, next: null };
  }
}
