/**
 * Écriture vers un PMS ou un channel manager.
 *
 * SimulationWriteTransport prépare la requête exacte et la rend, sans l'envoyer.
 * AuthorisedWriteTransport est la seule voie réelle : elle refuse (WRITE_NOT_AUTHORISED) sans une
 * autorisation complète ET un client HTTP. Aucun code du produit ne la construit avec les deux.
 */
import type { ConnectorWriteFormat, HttpClient, HttpRequest, WriteBatch } from "./connectorPorts.ts";
import { ConnectorError, send } from "./resilience.ts";

export const MAX_WRITE_ITEMS = 500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Contrôles communs, avant toute traduction. */
export function validateWriteBatch(batch: WriteBatch, bounds: { minRate: number | null; maxRate: number | null }): string[] {
  const out: string[] = [], seen = new Set<string>();
  if (!batch.items.length) out.push("Aucune ligne à transmettre");
  if (batch.items.length > MAX_WRITE_ITEMS) out.push(`Plus de ${MAX_WRITE_ITEMS} lignes`);
  for (const i of batch.items) {
    const at = `${i.stayDate} ${i.roomTypeCode}/${i.ratePlanCode}`;
    if (!DATE.test(i.stayDate) || !i.roomTypeCode || !i.ratePlanCode) out.push(`${at} : date, catégorie ou plan manquant`);
    if (seen.has(at)) out.push(`${at} : ligne en double`);
    seen.add(at);
    if ("amount" in i) {
      if (!Number.isFinite(i.amount) || i.amount <= 0) out.push(`${at} : tarif invalide`);
      else if (bounds.minRate !== null && i.amount < bounds.minRate) out.push(`${at} : ${i.amount} sous le plancher ${bounds.minRate}`);
      else if (bounds.maxRate !== null && i.amount > bounds.maxRate) out.push(`${at} : ${i.amount} au-dessus du plafond ${bounds.maxRate}`);
      if (!/^[A-Z]{3}$/.test(i.currency)) out.push(`${at} : devise invalide`);
    } else if (i.minStay !== null && i.maxStay !== null && i.minStay > i.maxStay) out.push(`${at} : durée minimale supérieure à la durée maximale`);
  }
  return out;
}

export type WriteReceipt = { sent: boolean; items: number; request: HttpRequest; response: unknown };
export interface WriteTransport { write(batch: WriteBatch, options: { idempotencyKey: string; dryRun: boolean }): Promise<WriteReceipt> }

function prepare(format: ConnectorWriteFormat, batch: WriteBatch, bounds: { minRate: number | null; maxRate: number | null }, options: { idempotencyKey: string; dryRun: boolean }): HttpRequest {
  if (!format.flows.includes(batch.flow)) throw new ConnectorError("WRITE_FORMAT_NOT_VERIFIED", "Format d'écriture non vérifié pour ce fournisseur");
  const issues = validateWriteBatch(batch, bounds);
  if (issues.length) throw new ConnectorError("INVALID_COMMAND", issues.slice(0, 5).join(" ; "));
  return format.toRequest(batch, options);
}

export class SimulationWriteTransport implements WriteTransport {
  constructor(private readonly format: ConnectorWriteFormat, private readonly bounds: { minRate: number | null; maxRate: number | null }) {}
  write(batch: WriteBatch, options: { idempotencyKey: string; dryRun: boolean }): Promise<WriteReceipt> {
    try { return Promise.resolve({ sent: false, items: batch.items.length, request: prepare(this.format, batch, this.bounds, { ...options, dryRun: true }), response: null }); } catch (e) { return Promise.reject(e); }
  }
}

/** Preuves exigées avant tout envoi réel. Chacune doit être apportée par un humain et tracée. */
export type WriteAuthorisation = { hotelAgreementRef: string; providerCertificationRef: string; approvedByUserId: string; expiresAt: string };

export class AuthorisedWriteTransport implements WriteTransport {
  constructor(private readonly format: ConnectorWriteFormat, private readonly bounds: { minRate: number | null; maxRate: number | null }, private readonly authorisation: WriteAuthorisation | null, private readonly http: HttpClient | null, private readonly now: () => Date) {}
  async write(batch: WriteBatch, options: { idempotencyKey: string; dryRun: boolean }): Promise<WriteReceipt> {
    const a = this.authorisation;
    if (!a || !a.hotelAgreementRef || !a.providerCertificationRef || !a.approvedByUserId || !(Date.parse(a.expiresAt) > this.now().getTime()) || !this.http) {
      throw new ConnectorError("WRITE_NOT_AUTHORISED", "Envoi réel refusé : accord de l'hôtel, certification du fournisseur et autorisation en cours de validité requis");
    }
    const request = prepare(this.format, batch, this.bounds, options);
    const res = await send(this.http, this.format.providerId, request, this.now());
    return { sent: true, items: batch.items.length, request, response: res.body };
  }
}
