/**
 * SIMULATION : réponses SYNTHÉTIQUES au format de chaque fournisseur, pour exercer les adaptateurs
 * sans réseau. Aucune valeur ne vient d'un hôtel. Le résultat reste dans le job de simulation.
 */
import type { ConnectorReadPort, HttpClient, HttpRequest, HttpResponse, ReadFlow } from "../connectorPorts.ts";
import { ApaleoConnector } from "./apaleo.ts";
import { CloudbedsConnector } from "./cloudbeds.ts";
import { FlowtymPmsConnector } from "./flowtymPms.ts";
import { FLOWTYM_PMS_CONTRACT } from "./flowtymPmsContract.ts";
import { MewsConnector } from "./mews.ts";

export const SIMULATED_PROVIDERS = ["flowtym_pms", "mews", "cloudbeds", "apaleo"] as const;
export type SimulatedProvider = typeof SIMULATED_PROVIDERS[number];
export const SCENARIOS = ["nominal", "rate_limited", "outage", "auth_refused", "invalid_rows"] as const;
export type Scenario = typeof SCENARIOS[number];
export const isSimulatedProvider = (v: unknown): v is SimulatedProvider => (SIMULATED_PROVIDERS as readonly unknown[]).includes(v);

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
type Stay = { n: number; id: string; arrival: string; nights: number; rate: number; status: "confirmed" | "cancelled"; updatedAt: string; category: string };

/** Douze séjours stables d'un passage à l'autre ; un incrément contient une modification, une annulation et une création. */
export function syntheticStays(from: string, asOf: string, delta: boolean): Stay[] {
  const base = Array.from({ length: 12 }, (_, i): Stay => ({ n: i, id: `SYNTHETIQUE-${String(i + 1).padStart(3, "0")}`, arrival: addDays(from, 1 + i % 9), nights: 1 + i % 3, rate: 90 + 7 * i, status: "confirmed", updatedAt: new Date(Date.parse(asOf) - 86_400_000).toISOString(), category: i % 3 === 0 ? "SUP" : "STD" }));
  if (!delta) return base;
  return [{ ...base[1], nights: base[1].nights + 1, updatedAt: asOf }, { ...base[2], status: "cancelled", updatedAt: asOf }, { ...base[0], n: 12, id: `SYNTHETIQUE-${asOf.replace(/\D/g, "").slice(0, 14)}`, updatedAt: asOf }];
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): HttpResponse => ({ status, headers, body });
const uuid = (n: number, kind: number) => `00000000-0000-4000-${8000 + kind}-${String(n + 1).padStart(12, "0")}`;

function flowtym(req: HttpRequest, asOf: string, invalid: boolean): HttpResponse {
  const url = new URL(req.url), flow = url.pathname.split("/").pop() as ReadFlow, q = url.searchParams, from = q.get("from")!, cursor = q.get("cursor");
  const cats = ["STD", "SUP"], nights = Array.from({ length: 14 }, (_, i) => addDays(from, i)), grid = nights.flatMap((stayDate, i) => cats.map((roomTypeCode, k) => ({ stayDate, roomTypeCode, i, k })));
  let items: Array<Record<string, unknown>>;
  if (flow === "reservations") items = syntheticStays(from, asOf, q.has("modifiedSince")).map((s) => ({
    id: s.id, status: s.status, bookedAt: "2026-01-05T10:00:00Z", updatedAt: s.updatedAt, cancelledAt: s.status === "cancelled" ? asOf : null, arrival: s.arrival, departure: addDays(s.arrival, s.nights), rooms: 1, guests: 2,
    roomTypeCode: s.category, ratePlanCode: "BAR", channel: "Direct", channelReference: null, segment: "Loisirs", roomRevenueNet: s.rate * s.nights, currency: "EUR",
  }));
  else if (flow === "room_types") items = cats.map((code, k) => ({ code, name: k ? "Supérieure" : "Standard", rooms: 20 - 8 * k }));
  else if (flow === "rate_plans") items = [{ code: "BAR", name: "Meilleur tarif", derivedFrom: null }, { code: "NR", name: "Non remboursable", derivedFrom: "BAR" }];
  else if (flow === "inventory") items = grid.map((g) => ({ stayDate: g.stayDate, roomTypeCode: g.roomTypeCode, totalRooms: 20 - 8 * g.k, outOfOrder: 0, sold: 4 + (g.i * 3) % 8 }));
  else if (flow === "rates") items = grid.map((g) => ({ stayDate: g.stayDate, roomTypeCode: g.roomTypeCode, ratePlanCode: "BAR", amount: 110 + 30 * g.k + g.i, currency: "EUR" }));
  else if (flow === "restrictions") items = grid.map((g) => ({ stayDate: g.stayDate, roomTypeCode: g.roomTypeCode, ratePlanCode: "BAR", minStay: g.i % 7 === 4 ? 2 : null, maxStay: null, closedToArrival: false, closedToDeparture: false, stopSell: false }));
  else items = nights.map((_, i) => ({ stayDate: addDays(from, i - 14), roomsAvailable: 32, roomsSold: 14 + i, roomRevenueNet: (14 + i) * 104, currency: "EUR" }));
  if (invalid) { items = items.map((x) => ({ ...x })); delete items[0][Object.keys(items[0])[1]]; items[1] = { ...items[1], champInconnu: 1 }; }
  // Deux pages, pour exercer la pagination.
  const size = Math.ceil(items.length / 2), start = cursor === "page-2" ? size : 0;
  return json({ contract: FLOWTYM_PMS_CONTRACT, propertyId: "SIMULATION", flow, generatedAt: asOf, nextCursor: start || items.length <= size ? null : "page-2", items: items.slice(start, start + size) });
}

function mews(req: HttpRequest, from: string, asOf: string, invalid: boolean, session: { delta: boolean }): HttpResponse {
  const body = req.body as { UpdatedUtc?: unknown; Limitation?: { Cursor?: string }; ServiceOrderIds?: string[] }, orders = req.url.includes("/orderItems/");
  // Les lignes de facturation doivent décrire les mêmes séjours que la liste lue juste avant.
  if (!orders) session.delta = !!body.UpdatedUtc;
  const all = syntheticStays(from, asOf, session.delta);
  if (orders) {
    const byId = new Map(all.map((s) => [uuid(s.n, 1), s]));
    return json({ OrderItems: (body.ServiceOrderIds ?? []).flatMap((id) => { const s = byId.get(id); return s ? Array.from({ length: s.nights }, (_, k) => ({ Id: uuid(s.n * 10 + k, 2), ServiceOrderId: id, Type: "SpaceOrder", AccountingState: s.status === "cancelled" ? "Canceled" : "Open", Amount: { Currency: "EUR", NetValue: s.rate, GrossValue: s.rate * 1.1 } })) : []; }), Cursor: null });
  }
  const second = body.Limitation?.Cursor === "page-2", list = second ? all.slice(6) : all.slice(0, 6);
  return json({
    Reservations: list.map((s, i) => ({
      Id: uuid(s.n, 1), ServiceId: uuid(0, 3), Number: s.id, State: invalid && i === 0 ? "Inquired" : s.status === "cancelled" ? "Canceled" : "Confirmed", Origin: "Connector", CreatedUtc: "2026-01-05T10:00:00Z", UpdatedUtc: s.updatedAt, CancelledUtc: s.status === "cancelled" ? asOf : null,
      RateId: uuid(1, 4), RequestedResourceCategoryId: uuid(s.category === "SUP" ? 1 : 0, 5), ChannelNumber: null, ScheduledStartUtc: `${s.arrival}T14:00:00Z`, ScheduledEndUtc: `${invalid && i === 1 ? s.arrival : addDays(s.arrival, s.nights)}T10:00:00Z`, PersonCounts: [{ AgeCategoryId: uuid(0, 6), Count: 2 }],
    })), Cursor: !second && all.length > 6 ? "page-2" : null,
  });
}

function cloudbeds(req: HttpRequest, from: string, asOf: string, invalid: boolean): HttpResponse {
  const url = new URL(req.url), q = url.searchParams;
  if (url.pathname.endsWith("getRatePlans")) return json({ success: true, data: ["STD", "SUP"].map((c, k) => ({ rateID: `SYN-${c}`, isDerived: false, roomTypeID: c, ratePlanID: null, ratePlanNamePublic: "BAR", roomRateDetailed: Array.from({ length: 14 }, (_, i) => ({ date: addDays(from, i), rate: invalid && i === 0 ? 0 : 110 + 30 * k + i, roomsAvailable: 5, closedToArrival: false, closedToDeparture: false, blocked: false, minLos: i % 7 === 4 ? 2 : 0, maxLos: 0 })) })) });
  const all = syntheticStays(from, asOf, q.has("modifiedFrom")), stamp = (iso: string) => iso.slice(0, 19).replace("T", " ");
  return json({ success: true, count: all.length, total: all.length, data: all.map((s, i) => ({
    reservationID: s.id, status: invalid && i === 0 ? "unknown_status" : s.status === "cancelled" ? "canceled" : "confirmed", dateCreatedUTC: "2026-01-05 10:00:00", dateModifiedUTC: stamp(s.updatedAt), dateCancelledUTC: s.status === "cancelled" ? stamp(asOf) : null, reservationCheckIn: s.arrival, reservationCheckOut: addDays(s.arrival, s.nights),
    sourceName: "Website/Booking Engine", sourceReservationID: "", propertyCurrency: "EUR", rooms: [{ roomTypeID: s.category, roomTypeName: s.category, subReservationID: `${s.id}-1`, ratePlanNamePublic: "BAR", adults: 2, children: 0, roomCheckIn: s.arrival, roomCheckOut: addDays(s.arrival, s.nights), roomStatus: "not_checked_in", detailedRoomRates: Object.fromEntries(Array.from({ length: s.nights }, (_, k) => [addDays(s.arrival, k), s.rate])) }],
  })) });
}

function apaleo(req: HttpRequest, from: string, asOf: string, invalid: boolean): HttpResponse {
  if (req.url.endsWith("/connect/token")) return json({ access_token: "jeton-synthetique" });
  const all = syntheticStays(from, asOf, new URL(req.url).searchParams.get("dateFilter") === "Modification");
  return json({ count: all.length, reservations: all.map((s, i) => ({
    id: s.id, status: invalid && i === 0 ? "Inconnu" : s.status === "cancelled" ? "Canceled" : "Confirmed", arrival: `${s.arrival}T15:00:00+01:00`, departure: `${addDays(s.arrival, s.nights)}T11:00:00+01:00`, created: "2026-01-05T10:00:00Z", modified: s.updatedAt, cancellationTime: s.status === "cancelled" ? asOf : null, adults: 2, channelCode: "Direct",
    unitGroup: { code: s.category }, ratePlan: { code: "BAR" }, timeSlices: Array.from({ length: s.nights }, (_, k) => ({ serviceDate: addDays(s.arrival, k), baseAmount: { netAmount: s.rate, currency: "EUR" } })),
  })) });
}

/** Client HTTP factice : ne contacte rien. `attempt` : rang de la tentative du job (1 = première). */
export function simulatedHttp(provider: SimulatedProvider, o: { scenario: Scenario; attempt: number; from: string; asOf: string }): HttpClient {
  const session = { delta: false };
  return (req) => {
    if (o.scenario === "outage") return Promise.resolve(json(null, 503));
    if (o.scenario === "auth_refused") return Promise.resolve(json(null, 401));
    if (o.scenario === "rate_limited" && o.attempt === 1) return Promise.resolve(json(null, 429, { "retry-after": "5" }));
    const invalid = o.scenario === "invalid_rows";
    return Promise.resolve(provider === "flowtym_pms" ? flowtym(req, o.asOf, invalid) : provider === "mews" ? mews(req, o.from, o.asOf, invalid, session) : provider === "cloudbeds" ? cloudbeds(req, o.from, o.asOf, invalid) : apaleo(req, o.from, o.asOf, invalid));
  };
}

/** Adaptateur réel branché sur le client factice. Adresses en « .invalid » : elles ne peuvent pas exister. */
export function simulatedConnector(provider: SimulatedProvider, http: HttpClient, asOf: string, timezone: string): ConnectorReadPort {
  const now = () => new Date(asOf), url = "https://simulation.invalid", secret = "SIMULATION";
  switch (provider) {
    case "flowtym_pms": return new FlowtymPmsConnector({ baseUrl: url, propertyId: "SIMULATION", token: secret }, http, now);
    case "mews": return new MewsConnector({ baseUrl: url, clientToken: secret, accessToken: secret, client: "FLOWTYM RMS", serviceId: uuid(0, 3), timezone }, http, now);
    case "cloudbeds": return new CloudbedsConnector({ baseUrl: url, propertyId: "SIMULATION", apiKey: secret, currency: "EUR" }, http, now);
    case "apaleo": return new ApaleoConnector({ propertyId: "SIMULATION", clientId: secret, clientSecret: secret, identityBaseUrl: url, apiBaseUrl: url }, http, now);
  }
}
