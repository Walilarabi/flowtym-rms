/** Lecture d'un flux page par page, dédoublonnage, contrôle, rapprochement avec l'état précédent, issue du job. */
import { stableStringify, validateCanonicalBatch, type CanonicalRecord } from "./canonical.ts";
import type { ConnectorReadPort, FlowRecord, ReadFlow, ReadRequest, SkippedRow } from "./connectorPorts.ts";
import { ConnectorError, retryDelaySeconds } from "./resilience.ts";

export type ReadResult = { records: FlowRecord[]; skipped: SkippedRow[]; duplicates: number; pages: number; cursorAfter: { modifiedSince: string } };

const DAY = 86_400_000;
export async function runRead(port: ConnectorReadPort, flow: ReadFlow, request: ReadRequest, options: { maxPages?: number } = {}): Promise<ReadResult> {
  if (!port.flows.includes(flow)) throw new ConnectorError("FLOW_NOT_VERIFIED", "Ce flux n'est pas pris en charge : format non vérifié dans la documentation officielle");
  if ((Date.parse(request.window.to) - Date.parse(request.window.from)) / DAY > 92) throw new ConnectorError("WINDOW_TOO_LARGE", "Fenêtre de lecture limitée à 92 nuits");
  const maxPages = options.maxPages ?? 50, byKey = new Map<string, FlowRecord>(), skipped: SkippedRow[] = [], seenPages = new Set<string>();
  let page: string | null = null, pages = 0, duplicates = 0;
  do {
    if (pages >= maxPages) throw new ConnectorError("TOO_MANY_PAGES", `Plus de ${maxPages} pages : réduisez la fenêtre`);
    const res = await port.readPage(flow, request, page);
    pages++;
    for (const r of res.records) { if (byKey.has(r.key)) duplicates++; byKey.set(r.key, r); }
    skipped.push(...res.skipped);
    if (res.next !== null && seenPages.has(res.next)) throw new ConnectorError("CONTRACT_VIOLATION", "Le fournisseur renvoie deux fois le même jeton de page");
    if (res.next !== null) seenPages.add(res.next);
    page = res.next;
  } while (page !== null);
  let records = [...byKey.values()];
  if (flow === "reservations" && records.length) {
    const check = validateCanonicalBatch("reservations", records.map((r) => r.data as CanonicalRecord));
    const reasons = new Map<number, string>();
    for (const i of check.issues) if (!reasons.has(i.index)) reasons.set(i.index, i.message);
    for (const [index, reason] of reasons) skipped.push({ sourceId: records[index].key, reason });
    records = check.validIndexes.map((i) => records[i]);
  }
  return { records, skipped, duplicates, pages, cursorAfter: { modifiedSince: request.asOf } };
}

export type Reconciliation = { created: number; modified: number; cancelled: number; unchanged: number; missing: number; missingKeys: string[] };
/**
 * Compare une lecture à l'état précédent. Une ligne absente n'est signalée que sur une photo complète ;
 * elle n'est jamais supprimée d'office. En lecture incrémentale, l'absence est normale.
 */
export function reconcileSnapshot(previous: FlowRecord[], incoming: FlowRecord[], mode: "full" | "delta"): { summary: Reconciliation; state: FlowRecord[] } {
  const prev = new Map(previous.map((r) => [r.key, r])), next = new Map(incoming.map((r) => [r.key, r]));
  const s: Reconciliation = { created: 0, modified: 0, cancelled: 0, unchanged: 0, missing: 0, missingKeys: [] };
  for (const [key, r] of next) {
    const before = prev.get(key);
    if (!before) s.created++;
    else if (stableStringify(before.data) === stableStringify(r.data)) s.unchanged++;
    else if (r.data.status === "cancelled" && before.data.status !== "cancelled") s.cancelled++;
    else s.modified++;
  }
  if (mode === "full") for (const key of prev.keys()) if (!next.has(key)) { s.missing++; if (s.missingKeys.length < 20) s.missingKeys.push(key); }
  return { summary: s, state: [...new Map([...prev, ...next]).values()] };
}

export type Outcome = { outcome: "retry" | "dead_letter"; retryInSeconds: number | null; outage: boolean; error: { code: string; message: string; httpStatus: number | null } };
/** Une erreur passagère est relancée tant qu'il reste des tentatives ; toute autre part en échec définitif. */
export function outcomeOf(error: unknown, attempt: number, maxAttempts: number, jitter: number): Outcome {
  const e = error instanceof ConnectorError ? error : new ConnectorError("UNEXPECTED", "Erreur interne du connecteur");
  const retry = e.retryable && attempt < maxAttempts;
  return {
    outcome: retry ? "retry" : "dead_letter", outage: e.outage, retryInSeconds: retry ? retryDelaySeconds(attempt, jitter, { retryAfter: e.info.retryAfterSeconds }) : null,
    error: { code: e.code, message: e.message, httpStatus: e.info.httpStatus ?? null },
  };
}

/** Clé dérivée du contenu : la même demande donne la même clé, quel que soit l'ordre des champs. */
export async function contentKey(prefix: string, content: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableStringify(content)));
  return `${prefix}:${Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
