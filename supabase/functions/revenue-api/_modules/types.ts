/** Contrat commun des modules de l'API RMS. Voir docs/API_CONTRACTS.md. */
export type ModuleProfile = { id: string; organization_id: string | null; role: string; email: string | null };
export type ModuleHotel = {
  id: string; organization_id: string; name: string; room_count: number | null; timezone: string; currency: string;
  rate_floor: number | null; rate_ceiling: number | null; max_rate_change_pct: number | null; segment: string | null;
};
export type ModuleResult = { status: number; body: Record<string, unknown> };
export type OrgContext = {
  /** Client Supabase au nom de l'utilisateur : la RLS s'applique à chaque lecture et écriture. */
  // deno-lint-ignore no-explicit-any
  supabase: any;
  profile: ModuleProfile;
  /** Niveau d'authentification de la session ; « aal2 » = second facteur vérifié. */
  aal: "aal1" | "aal2";
  method: "GET" | "POST";
  /** Reste du chemin après le préfixe du module, sans barre initiale. */
  path: string;
  searchParams: URLSearchParams;
  headers: Headers;
  // deno-lint-ignore no-explicit-any
  readJson: () => Promise<any>;
  now: () => Date;
};
export type HotelContext = OrgContext & { hotel: ModuleHotel };
/** Renvoie null quand la route n'existe pas dans le module (le routeur répond alors 404). */
export type HotelModule = (ctx: HotelContext) => Promise<ModuleResult | null>;
export type OrgModule = (ctx: OrgContext) => Promise<ModuleResult | null>;

export const ok = (body: Record<string, unknown>, status = 200): ModuleResult => ({ status, body: { ok: true, ...body } });
export const ko = (error: string, status = 400, details?: unknown): ModuleResult =>
  ({ status, body: { ok: false, error, ...(details === undefined ? {} : { details }) } });

/** Contrôle de confort : la décision finale appartient toujours à la RLS et aux RPC. */
export const isManager = (p: ModuleProfile) => ["super_admin", "admin", "revenue_manager"].includes(p.role);
export const isAdmin = (p: ModuleProfile) => ["super_admin", "admin"].includes(p.role);
export const MFA_REQUIRED = ko("Cette action sensible exige la double authentification. Activez-la puis reconnectez-vous.", 403, { code: "MFA_REQUIRED" });

export const isIsoDate = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/** Date civile de l'hôtel (et non celle du serveur) : base de tout calcul de délai. */
export const hotelToday = (now: Date, timezone: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: timezone || "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/** Traduit une erreur PostgREST en réponse lisible, sans divulguer la structure interne. */
export function dbError(error: { code?: string; message?: string } | null, action: string): ModuleResult {
  const message = error?.message ?? "";
  if (message.includes("MFA_REQUIRED")) return MFA_REQUIRED;
  if (error?.code === "42501" || /SCOPE_FORBIDDEN|row-level security/i.test(message)) return ko("Action non autorisée pour votre rôle", 403);
  if (["42P01", "PGRST205", "PGRST202"].includes(error?.code ?? "")) return ko("Module indisponible : migration de base de données non appliquée", 503, { code: "MIGRATION_REQUIRED" });
  if (error?.code === "23505") return ko("Cet élément existe déjà", 409);
  if (error?.code === "P0001" || error?.code === "22023") return ko(message, 422);
  return ko(`${action} impossible`, 400);
}
