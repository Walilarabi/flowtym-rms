/** Adaptateur FLOWTYM PMS, contrat 1.0. Lecture des sept flux ; format d'écriture des tarifs et restrictions. */
import type { ConnectorReadPort, ConnectorWriteFormat, FlowRecord, HttpClient, HttpRequest, ReadFlow, ReadPage, ReadRequest, WriteBatch } from "../connectorPorts.ts";
import { READ_FLOWS, WRITE_FLOWS } from "../connectorPorts.ts";
import { ConnectorError, send } from "../resilience.ts";
import { FLOWTYM_ITEM_SCHEMAS, FLOWTYM_PMS_CONTRACT, flowtymPageSchema, flowtymWriteSchema, schemaErrors } from "./flowtymPmsContract.ts";

type Item = Record<string, unknown>;
export type FlowtymPmsConfig = { baseUrl: string; propertyId: string; token: string };

export function mapFlowtymItem(flow: ReadFlow, i: Item): FlowRecord {
  if (flow === "reservations") return {
    key: String(i.id), data: {
      reservation_key: i.id, external_reservation_id: i.id, channel_reference: i.channelReference, status: i.status, booked_at: i.bookedAt, source_updated_at: i.updatedAt, cancelled_at: i.status === "cancelled" ? i.cancelledAt : null,
      arrival_date: i.arrival, departure_date: i.departure, rooms_count: i.rooms, guests_count: i.guests, room_type_label: i.roomTypeCode, rate_plan_label: i.ratePlanCode, channel: i.channel, segment: i.segment,
      room_revenue: i.roomRevenueNet, revenue_basis: i.roomRevenueNet === null ? "unknown" : "net_of_tax", currency: i.currency,
    },
  };
  const key = flow === "room_types" || flow === "rate_plans" ? i.code : flow === "history" ? i.stayDate : flow === "inventory" ? `${i.stayDate}|${i.roomTypeCode}` : `${i.stayDate}|${i.roomTypeCode}|${i.ratePlanCode}`;
  return { key: String(key), data: i };
}

export class FlowtymPmsConnector implements ConnectorReadPort {
  readonly providerId = "flowtym_pms";
  readonly flows = READ_FLOWS;
  constructor(private readonly config: FlowtymPmsConfig, private readonly http: HttpClient, private readonly now: () => Date) {}
  async readPage(flow: ReadFlow, r: ReadRequest, page: string | null): Promise<ReadPage> {
    const q = new URLSearchParams({ from: r.window.from, to: r.window.to });
    if (r.modifiedSince) q.set("modifiedSince", r.modifiedSince);
    if (page) q.set("cursor", page);
    const res = await send(this.http, "FLOWTYM PMS", { method: "GET", url: `${this.config.baseUrl}/v1/properties/${encodeURIComponent(this.config.propertyId)}/${flow}?${q}`, headers: { authorization: `Bearer ${this.config.token}`, accept: "application/json" } }, this.now());
    // L'enveloppe doit être conforme ; une ligne fautive est écartée avec sa raison, sans bloquer les autres.
    const body = res.body as { items?: unknown; nextCursor?: string | null } | null, items = Array.isArray(body?.items) ? body.items : null;
    const envelope = schemaErrors(flowtymPageSchema(flow), items ? { ...body, items: [] } : body);
    if (envelope.length || !items) throw new ConnectorError("CONTRACT_VIOLATION", `Réponse hors contrat ${FLOWTYM_PMS_CONTRACT} : ${envelope.slice(0, 3).join(" ; ")}`);
    const records: FlowRecord[] = [], skipped: ReadPage["skipped"] = [];
    items.forEach((x, i) => {
      const errors = schemaErrors(FLOWTYM_ITEM_SCHEMAS[flow], x);
      if (errors.length) skipped.push({ sourceId: String((x as Item | null)?.id ?? (x as Item | null)?.code ?? `ligne ${i + 1}`), reason: errors.slice(0, 2).join(" ; ") });
      else records.push(mapFlowtymItem(flow, x as Item));
    });
    return { records, skipped, next: body!.nextCursor ?? null };
  }
}

export class FlowtymPmsWriteFormat implements ConnectorWriteFormat {
  readonly providerId = "flowtym_pms";
  readonly flows = WRITE_FLOWS;
  constructor(private readonly config: Pick<FlowtymPmsConfig, "baseUrl" | "propertyId">) {}
  toRequest(batch: WriteBatch, o: { dryRun: boolean; idempotencyKey: string }): HttpRequest {
    const body = { contract: FLOWTYM_PMS_CONTRACT, propertyId: this.config.propertyId, dryRun: o.dryRun, items: batch.items };
    const errors = schemaErrors(flowtymWriteSchema(batch.flow), body);
    if (errors.length) throw new ConnectorError("INVALID_COMMAND", errors.slice(0, 3).join(" ; "));
    // L'autorisation est ajoutée au dernier moment par le client HTTP réel : jamais dans une demande conservée.
    return { method: "POST", url: `${this.config.baseUrl}/v1/properties/${encodeURIComponent(this.config.propertyId)}/${batch.flow}`, headers: { "content-type": "application/json", "idempotency-key": o.idempotencyKey }, body };
  }
}
