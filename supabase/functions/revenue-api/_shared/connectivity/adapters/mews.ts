/**
 * Adaptateur Mews Connector API : réservations, lecture seule. Testé sur réponses synthétiques.
 * Format vérifié le 29/12/2026 dans la documentation officielle (dépôt MewsSystems/open-api-docs) :
 * https://docs.mews.com/connector-api/operations/reservations (getAll 2023-06-06)
 * https://docs.mews.com/connector-api/operations/orderitems (getAll)
 * https://docs.mews.com/connector-api/guidelines/requests et /guidelines/pagination
 * Le client (AccountId, CustomerId, notes) n'est jamais lu.
 */
import type { ConnectorReadPort, FlowRecord, HttpClient, ReadFlow, ReadPage, ReadRequest } from "../connectorPorts.ts";
import { ConnectorError, send } from "../resilience.ts";

export type MewsReservation = {
  Id: string; ServiceId?: string; Number?: string | null; State: string; Origin?: string | null; CreatedUtc?: string | null; UpdatedUtc?: string | null; CancelledUtc?: string | null; BusinessSegmentId?: string | null; RateId?: string | null;
  RequestedResourceCategoryId?: string | null; ChannelNumber?: string | null; CancellationReason?: string | null; ScheduledStartUtc: string; ScheduledEndUtc: string; PersonCounts?: Array<{ AgeCategoryId?: string; Count: number }> | null;
};
export type MewsOrderItem = { Id: string; ServiceOrderId: string; Type: string; AccountingState?: string | null; Amount?: { Currency: string; NetValue: number; GrossValue: number } | null };
export type MewsConfig = { baseUrl: string; clientToken: string; accessToken: string; client: string; serviceId: string; timezone: string };

const STATUS: Record<string, string> = { Confirmed: "confirmed", Started: "confirmed", Processed: "checked_out", Canceled: "cancelled", Optional: "tentative" };

/** Mews donne des instants UTC ; la date d'arrivée est celle du fuseau de l'hôtel. */
export function localDate(utc: string, timezone: string): string | null {
  const t = Date.parse(utc);
  return Number.isFinite(t) ? new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t)) : null;
}

export function mapMewsReservation(r: MewsReservation, items: MewsOrderItem[], timezone: string): { record: FlowRecord } | { skipped: string } {
  const status = r.State === "Canceled" && r.CancellationReason === "NoShow" ? "no_show" : STATUS[r.State];
  if (!status) return { skipped: `état Mews non repris « ${r.State} »` };
  const arrival = localDate(r.ScheduledStartUtc, timezone), departure = localDate(r.ScheduledEndUtc, timezone);
  if (!arrival || !departure || departure <= arrival) return { skipped: "dates illisibles ou séjour sans nuit" };
  const nights = items.filter((i) => i.ServiceOrderId === r.Id && i.Type === "SpaceOrder" && i.AccountingState !== "Canceled" && i.AccountingState !== "Inactive" && i.Amount);
  const currencies = new Set(nights.map((i) => i.Amount!.Currency));
  // Plusieurs devises : montant inconnu plutôt qu'une addition fausse.
  const revenue = nights.length && currencies.size === 1 ? Math.round(100 * nights.reduce((s, i) => s + i.Amount!.NetValue, 0)) / 100 : null;
  const guests = (r.PersonCounts ?? []).reduce((s, p) => s + p.Count, 0);
  return { record: { key: r.Id, data: {
    reservation_key: r.Id, external_reservation_id: r.Number || r.Id, channel_reference: r.ChannelNumber ?? null, status, booked_at: r.CreatedUtc ?? null, source_updated_at: r.UpdatedUtc ?? null, cancelled_at: status === "cancelled" ? r.CancelledUtc ?? null : null,
    arrival_date: arrival, departure_date: departure, rooms_count: 1, guests_count: guests || null, room_type_label: r.RequestedResourceCategoryId ?? null, rate_plan_label: r.RateId ?? null, channel: r.Origin ?? null, segment: r.BusinessSegmentId ?? null,
    room_revenue: revenue !== null && revenue >= 0 ? revenue : null, revenue_basis: revenue === null ? "unknown" : "net_of_tax", currency: revenue === null ? null : [...currencies][0],
  } } };
}

export class MewsConnector implements ConnectorReadPort {
  readonly providerId = "mews";
  readonly flows = ["reservations"] as const;
  constructor(private readonly config: MewsConfig, private readonly http: HttpClient, private readonly now: () => Date) {}
  private async post<T>(operation: string, body: Record<string, unknown>): Promise<T> {
    const c = this.config;
    const res = await send(this.http, "Mews", { method: "POST", url: `${c.baseUrl}/api/connector/v1/${operation}`, headers: { "content-type": "application/json" }, body: { ClientToken: c.clientToken, AccessToken: c.accessToken, Client: c.client, ...body } }, this.now());
    if (!res.body || typeof res.body !== "object") throw new ConnectorError("CONTRACT_VIOLATION", "Réponse Mews illisible");
    return res.body as T;
  }
  async readPage(_flow: ReadFlow, r: ReadRequest, page: string | null): Promise<ReadPage> {
    // Intervalle limité à 3 mois par Mews.
    if (r.modifiedSince && Date.parse(r.asOf) - Date.parse(r.modifiedSince) > 90 * 86_400_000) throw new ConnectorError("WINDOW_TOO_LARGE", "Dernière lecture trop ancienne pour un incrément Mews (3 mois) : relancez une lecture complète");
    const filter = r.modifiedSince ? { UpdatedUtc: { StartUtc: r.modifiedSince, EndUtc: r.asOf } } : { CollidingUtc: { StartUtc: `${r.window.from}T00:00:00Z`, EndUtc: `${r.window.to}T23:59:59Z` } };
    const data = await this.post<{ Reservations?: MewsReservation[]; Cursor?: string | null }>("reservations/getAll/2023-06-06", { ServiceIds: [this.config.serviceId], ...filter, Limitation: { Count: 500, ...(page ? { Cursor: page } : {}) } });
    if (!Array.isArray(data.Reservations)) throw new ConnectorError("CONTRACT_VIOLATION", "Réponse Mews sans liste de réservations");
    const items: MewsOrderItem[] = [];
    if (data.Reservations.length) {
      let cursor: string | null = null;
      for (let n = 0; ; n++) {
        if (n >= 50) throw new ConnectorError("TOO_MANY_PAGES", "Trop de lignes de facturation Mews pour une page de réservations");
        const o: { OrderItems?: MewsOrderItem[]; Cursor?: string | null } = await this.post("orderItems/getAll", { ServiceOrderIds: data.Reservations.map((x) => x.Id), Limitation: { Count: 1000, ...(cursor ? { Cursor: cursor } : {}) } });
        items.push(...(o.OrderItems ?? []));
        cursor = o.Cursor ?? null;
        if (!cursor) break;
      }
    }
    const byOrder = new Map<string, MewsOrderItem[]>();
    for (const i of items) byOrder.set(i.ServiceOrderId, [...(byOrder.get(i.ServiceOrderId) ?? []), i]);
    const out: ReadPage = { records: [], skipped: [], next: data.Cursor ?? null };
    for (const x of data.Reservations) {
      const m = mapMewsReservation(x, byOrder.get(x.Id) ?? [], this.config.timezone);
      if ("record" in m) out.records.push(m.record); else out.skipped.push({ sourceId: x.Id, reason: m.skipped });
    }
    return out;
  }
}
