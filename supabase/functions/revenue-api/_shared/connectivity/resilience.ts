/** Erreurs typées, délais de relance et budget d'appels des connecteurs. Pur : ni horloge ni hasard implicites. */
import type { HttpClient, HttpResponse } from "./connectorPorts.ts";

export type ConnectorErrorCode =
  | "AUTH_REFUSED" | "RATE_LIMITED" | "UNAVAILABLE" | "NETWORK" | "REQUEST_REFUSED" | "CONTRACT_VIOLATION" | "FLOW_NOT_VERIFIED" | "WINDOW_TOO_LARGE"
  | "TOO_MANY_PAGES" | "CALL_BUDGET_EXHAUSTED" | "INVALID_COMMAND" | "WRITE_FORMAT_NOT_VERIFIED" | "WRITE_NOT_AUTHORISED" | "UNEXPECTED";
const RETRYABLE: ReadonlySet<ConnectorErrorCode> = new Set(["RATE_LIMITED", "UNAVAILABLE", "NETWORK", "CALL_BUDGET_EXHAUSTED"]);

export class ConnectorError extends Error {
  readonly retryable: boolean;
  constructor(readonly code: ConnectorErrorCode, message: string, readonly info: { httpStatus?: number; retryAfterSeconds?: number | null } = {}) {
    super(message);
    this.name = "ConnectorError";
    this.retryable = RETRYABLE.has(code);
  }
  /** Le fournisseur ne répond pas : compte pour le disjoncteur. Un refus ou une limite de débit est une réponse. */
  get outage(): boolean { return this.code === "UNAVAILABLE" || this.code === "NETWORK"; }
}

/** Retry-After : nombre de secondes ou date HTTP. */
export function parseRetryAfter(value: string | null | undefined, now: Date): number | null {
  if (!value) return null;
  if (/^\d+$/.test(value.trim())) return Number(value.trim());
  const t = Date.parse(value);
  return Number.isFinite(t) ? Math.max(0, Math.ceil((t - now.getTime()) / 1000)) : null;
}

export function errorFromStatus(provider: string, status: number, retryAfter: string | null | undefined, now: Date): ConnectorError {
  const info = { httpStatus: status, retryAfterSeconds: parseRetryAfter(retryAfter, now) };
  if (status === 401 || status === 403) return new ConnectorError("AUTH_REFUSED", `${provider} refuse l'accès (${status}) : identifiants ou autorisations à vérifier`, info);
  if (status === 429) return new ConnectorError("RATE_LIMITED", `${provider} limite le débit (429)`, info);
  if (status === 408 || status >= 500) return new ConnectorError("UNAVAILABLE", `${provider} est indisponible (${status})`, info);
  return new ConnectorError("REQUEST_REFUSED", `${provider} refuse la demande (${status})`, info);
}

export async function send(http: HttpClient, provider: string, request: Parameters<HttpClient>[0], now: Date): Promise<HttpResponse> {
  let res: HttpResponse;
  try { res = await http(request); } catch (e) {
    if (e instanceof ConnectorError) throw e;
    throw new ConnectorError("NETWORK", `${provider} est injoignable`);
  }
  if (res.status < 200 || res.status > 299) throw errorFromStatus(provider, res.status, res.headers["retry-after"], now);
  return res;
}

/**
 * Délai avant la tentative suivante : exponentiel (base × 2^(n-1)) avec part aléatoire de 0 à 50 %,
 * jamais inférieur au Retry-After du fournisseur, plafonné.
 */
export function retryDelaySeconds(attempt: number, jitter: number, options: { base?: number; max?: number; retryAfter?: number | null } = {}): number {
  const base = options.base ?? 15, max = options.max ?? 3600;
  const backoff = Math.min(max, base * 2 ** Math.max(0, attempt - 1) * (1 + 0.5 * Math.min(1, Math.max(0, jitter))));
  return Math.ceil(Math.max(backoff, options.retryAfter ?? 0));
}

/** Plafonne les appels d'un même passage pour rester sous le quota du fournisseur. */
export function withCallBudget(http: HttpClient, maxCalls: number): { http: HttpClient; calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    http: (request) => {
      if (calls >= maxCalls) return Promise.reject(new ConnectorError("CALL_BUDGET_EXHAUSTED", `Plafond de ${maxCalls} appels atteint pour ce passage`));
      calls++;
      return http(request);
    },
  };
}
