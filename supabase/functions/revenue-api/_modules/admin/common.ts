import { dbError, isAdmin, ko, type ModuleResult, type OrgContext } from "../types.ts";

const MESSAGES: Record<string, [string, number]> = {
  ORG_SCOPE_FORBIDDEN: ["Action réservée aux administrateurs de l'organisation", 403],
  HOTEL_SCOPE_FORBIDDEN: ["Vous ne gérez pas cet hôtel", 403],
  SELF_CHANGE_FORBIDDEN: ["Vous ne pouvez pas modifier vos propres droits : demandez à un autre administrateur", 403],
  PROTECTED_ACCOUNT: ["Ce compte appartient à l'équipe FLOWTYM et ne se modifie pas ici", 403],
  ACCOUNT_DEACTIVATED: ["Ce compte est désactivé : demandez sa réactivation à un administrateur", 403],
  EMAIL_NOT_CONFIRMED: ["Confirmez d'abord votre adresse e-mail", 403],
  MEMBER_NOT_FOUND: ["Membre introuvable dans cette organisation", 404],
  HOTEL_NOT_FOUND: ["Hôtel introuvable", 404],
  INVITATION_NOT_FOUND: ["Invitation introuvable ou déjà traitée", 404],
  INVITATION_INVALID: ["Ce lien n'est pas valable pour votre compte. Vérifiez que vous êtes connecté avec l'adresse invitée.", 404],
  REQUEST_NOT_FOUND: ["Demande introuvable", 404],
  VERSION_CONFLICT: ["Cette donnée a été modifiée entre-temps : rechargez la page", 409],
  ALREADY_MEMBER: ["Cette personne est déjà membre de l'organisation", 409],
  ALREADY_IN_ORGANIZATION: ["Ce compte appartient déjà à une autre organisation", 409],
  INVITATION_ALREADY_PENDING: ["Une invitation est déjà en attente pour cette adresse : révoquez-la d'abord", 409],
  INVITATION_EXPIRED: ["Cette invitation a expiré : demandez-en une nouvelle", 409],
  INVITATION_REVOKED: ["Cette invitation a été révoquée", 409],
  INVITATION_ACCEPTED: ["Cette invitation a déjà été utilisée", 409],
  ORGANIZATION_EXISTS: ["Une organisation porte déjà ce nom", 409],
  DELETION_ALREADY_REQUESTED: ["Une demande de suppression est déjà en cours", 409],
  REQUEST_NOT_OPEN: ["Cette demande est déjà traitée", 409],
  LAST_ADMIN: ["Dernier administrateur actif : nommez-en un autre avant", 422],
  QUOTA_EXCEEDED: ["Plafond de l'offre atteint", 422],
  SUBSCRIPTION_INACTIVE: ["Abonnement suspendu ou résilié : contactez FLOWTYM", 422],
  WAITING_PERIOD: ["Le délai de 30 jours n'est pas écoulé", 422],
  ROLE_NOT_ASSIGNABLE: ["Ce rôle ne peut pas être attribué", 422],
  HOTEL_ROLE_NOT_ASSIGNABLE: ["Ce rôle d'hôtel ne convient pas à ce type de compte", 422],
  HOTEL_REQUIRED: ["Ce rôle ne voit que ses hôtels : choisissez-en au moins un", 422],
  EMAIL_INVALID: ["Adresse e-mail invalide", 422],
  EXPIRY_INVALID: ["La validité doit être comprise entre 1 et 30 jours", 422],
  NAME_INVALID: ["Le nom doit compter de 2 à 120 caractères", 422],
  TRIAL_INVALID: ["L'essai doit durer de 1 à 365 jours", 422],
  PLAN_UNKNOWN: ["Offre inconnue", 422],
  FIELDS_REQUIRED: ["Nom, ville, pays, fuseau horaire et devise sont obligatoires", 422],
  FIELD_NOT_ALLOWED: ["Champ non modifiable", 422],
  FIELD_INVALID: ["Valeur invalide", 422],
  TIMEZONE_UNKNOWN: ["Fuseau horaire inconnu", 422],
  CURRENCY_INVALID: ["Devise invalide : code à trois lettres, par exemple EUR", 422],
  RATE_BOUNDS_INVALID: ["Renseignez le plancher et le plafond ensemble, le plancher étant inférieur au plafond", 422],
  ROW_INVALID: ["Ligne invalide : code (lettres, chiffres, tirets) et nom de 2 caractères au moins", 422],
  ROWS_INVALID: ["Fournissez de 1 à 100 lignes", 422],
  NOT_APPLICABLE_INVALID: ["Seules les étapes facultatives s'écartent, avec un motif", 422],
  CONFIRMATION_MISMATCH: ["Le nom saisi ne correspond pas à celui de l'organisation", 422],
  REASON_REQUIRED: ["Indiquez le motif", 422],
  NOTE_REQUIRED: ["Décrivez ce qui a été fait (10 caractères au moins)", 422],
  RATE_LIMITED: ["Trop de demandes en 24 heures : réessayez demain", 429],
};

/** Traduit les codes levés par les RPC d'administration ; tout le reste passe par dbError. */
export function adminError(error: { code?: string; message?: string; details?: string } | null, action: string): ModuleResult {
  const code = (error?.message ?? "").match(/^[A-Z_]{5,}$/)?.[0] ?? "";
  const known = Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : null;
  if (known) return ko(`${known[0]}${code.startsWith("FIELD_") && error?.details ? ` (${error.details})` : ""}`, known[1], { code });
  if (error?.code === "23514" || error?.code === "22P02" || error?.code === "22003") return ko("Valeur invalide", 422);
  return dbError(error, action);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const text = (v: unknown, max = 500): string | null => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

/** Organisation visée : la sienne, ou celle demandée par un super_admin. Les RPC revérifient. */
export function targetOrg(ctx: OrgContext, requested: unknown): string | ModuleResult {
  const { profile } = ctx;
  if (profile.role === "super_admin") {
    const id = requested ?? profile.organization_id;
    return isUuid(id) ? id : ko("Choisissez une organisation", 400, { code: "ORGANIZATION_REQUIRED" });
  }
  if (!isAdmin(profile) || !profile.organization_id || (requested && requested !== profile.organization_id)) return ko("Action réservée aux administrateurs de l'organisation", 403);
  return profile.organization_id;
}

// deno-lint-ignore no-explicit-any
export async function body(ctx: OrgContext): Promise<Record<string, any>> {
  const value = await ctx.readJson().catch(() => null);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
