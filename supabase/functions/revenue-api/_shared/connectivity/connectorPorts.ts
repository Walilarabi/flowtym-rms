/**
 * Ports des connecteurs PMS / CM : lecture par flux et écriture contrôlée.
 *
 * Le client HTTP est toujours fourni par l'appelant : aucun adaptateur n'importe `fetch`, et aucun
 * client réel n'est construit dans le produit. Le seul client utilisé par l'API est celui de
 * syntheticFixtures.ts (simulation).
 */
export const READ_FLOWS = ["reservations", "inventory", "rates", "restrictions", "room_types", "rate_plans", "history"] as const;
export type ReadFlow = typeof READ_FLOWS[number];
export const WRITE_FLOWS = ["rates", "restrictions"] as const;
export type WriteFlow = typeof WRITE_FLOWS[number];
export const FLOW_LABELS: Record<ReadFlow, string> = {
  reservations: "Réservations", inventory: "Inventaire", rates: "Tarifs", restrictions: "Restrictions", room_types: "Catégories de chambres", rate_plans: "Plans tarifaires", history: "Historique journalier",
};

export type HttpRequest = { method: "GET" | "POST" | "PATCH"; url: string; headers: Record<string, string>; body?: unknown };
/** Clés d'en-têtes en minuscules. `body` : JSON déjà lu, ou null. */
export type HttpResponse = { status: number; headers: Record<string, string>; body: unknown };
export type HttpClient = (request: HttpRequest) => Promise<HttpResponse>;

export type FlowRecord = { key: string; data: Record<string, unknown> };
export type SkippedRow = { sourceId: string; reason: string };
export type ReadRequest = {
  /** Nuits de séjour, bornes incluses. */
  window: { from: string; to: string };
  /** Présent : lecture incrémentale depuis cet instant. Absent : photo complète de la fenêtre. */
  modifiedSince: string | null;
  /** Instant de début de lecture : borne haute de l'incrément et repère du prochain passage. */
  asOf: string;
};
export type ReadPage = { records: FlowRecord[]; skipped: SkippedRow[]; next: string | null };

export interface ConnectorReadPort {
  readonly providerId: string;
  readonly flows: readonly ReadFlow[];
  /** `page` : jeton opaque renvoyé par la page précédente, jamais conservé après la lecture. */
  readPage(flow: ReadFlow, request: ReadRequest, page: string | null): Promise<ReadPage>;
}

export type RateCommand = { stayDate: string; roomTypeCode: string; ratePlanCode: string; amount: number; currency: string };
export type RestrictionCommand = { stayDate: string; roomTypeCode: string; ratePlanCode: string; minStay: number | null; maxStay: number | null; closedToArrival: boolean; closedToDeparture: boolean; stopSell: boolean };
export type WriteBatch = { flow: "rates"; items: RateCommand[] } | { flow: "restrictions"; items: RestrictionCommand[] };

/** Traduit une demande en requête du fournisseur. Ne l'envoie pas. */
export interface ConnectorWriteFormat {
  readonly providerId: string;
  readonly flows: readonly WriteFlow[];
  toRequest(batch: WriteBatch, options: { dryRun: boolean; idempotencyKey: string }): HttpRequest;
}
