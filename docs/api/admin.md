# API administration

Préfixe `/org/admin`, en-tête `Authorization: Bearer <jeton Supabase>`. Réponse `{ ok: true, … }` ou `{ ok: false, error, details: { code } }`. L'organisation visée est celle du compte ; un `super_admin` ajoute `organizationId` (requête ou corps).

**A** = administrateur de l'organisation. **2** = session AAL2 exigée. **S** = `super_admin`. **G** = gestionnaire de l'hôtel. **L** = accès à l'hôtel.

| Route | Droit | Corps ou paramètres | Réponse |
|---|---|---|---|
| GET `me` | connecté | | rôle, `aal`, `canAdmin`, `hotelRoles` |
| GET `organizations` | connecté (RLS) | | `organizations` |
| POST `organizations` | S 2 | `name`, `trialDays` (1 à 365 ou null) | 201 `organization` |
| GET `members` | A | | `members[]` avec `memberships[]` |
| POST `members/role` | A 2 | `userId`, `role`, `expectedRole`, `reason` | `role`, invitations révoquées |
| POST `members/active` | A 2 | `userId`, `active`, `reason` | |
| POST `members/hotel-access` | A 2 | `userId`, `hotelId`, `role` ou null | `role`, `changed` |
| GET `invitations` | A | | 200 plus récentes, état `expired` calculé |
| POST `invitations` | A 2 | `email`, `role`, `hotels[{hotelId, role}]`, `days` (1 à 30), `reason` | 201 `id`, `token` (une seule fois), `expiresAt`, `emailSent: false` |
| POST `invitations/revoke` | A | `invitationId`, `reason` | |
| POST `invitations/accept` | invité | `token` | `organizationId`, `role` |
| GET `hotels` | A | | actifs et archivés, 1 000 au plus |
| POST `hotels` | A | `fields` | 201 `hotel` |
| POST `hotels/update` | G | `hotelId`, `fields`, `expectedUpdatedAt`, `reason` | `updatedAt` |
| POST `hotels/active` | A 2 | `hotelId`, `active`, `reason` | |
| GET `onboarding` | L | `hotelId` | `facts`, `checklist` |
| POST `onboarding/progress` | G | `hotelId`, `step`, `notApplicable`, `declaredSources`, `version` | `version` |
| POST `onboarding/items` | G | `hotelId`, `kind` (`room_types`, `rate_plans`, `competitors`), `rows` (1 à 100) | `saved` |
| GET `plan` | A | | `plans` (`price: null`), `subscription`, `usage`, `billing: not_connected` |
| POST `plan` | S 2 | `planCode`, `status`, `trialStartedOn`, `trialEndsOn`, `version`, `reason` | `subscription` |
| GET `activity` | A | `source`, `hotelId`, `actorId`, `action`, `from`, `to`, `offset` (0 à 1 000) | `entries` (50), `hasMore` |
| GET `privacy` | A | | `requests`, `waitingDays`, `automaticDeletion: false` |
| POST `privacy/export` | A 2 | `reason` | `requestId`, `complete`, `summary[]`, `export` |
| POST `privacy/export` (suite) | A 2 | `requestId`, `table`, `offset` | `rows`, `nextOffset` |
| POST `privacy/deletion` | A 2 | `confirmation` (nom exact), `reason` | 201 `id`, `notBefore` |
| POST `privacy/cancel` | A | `requestId`, `note` | |
| POST `privacy/close` | S 2 | `requestId`, `note` (10 caractères) | après 30 jours seulement ; n'efface rien |

Champs d'hôtel (`fields`, liste fermée) : `name`, `city`, `country`, `address`, `groupName`, `stars`, `segment`, `timezone` (IANA), `currency` (ISO 4217), `roomCount`, `rateFloor`, `rateCeiling`, `maxRateChangePct`. Les trois derniers ne sont pris en compte que par `hotels/update`. Un champ inconnu est refusé.

Un export est complet quand `summary[]` n'a plus ni `nextOffset` ni `error`. La suite est acceptée 24 h après l'export d'origine, pour le même demandeur.

## Erreurs

| Statut | Codes |
|---|---|
| 403 | `MFA_REQUIRED`, `ORG_SCOPE_FORBIDDEN`, `HOTEL_SCOPE_FORBIDDEN`, `SELF_CHANGE_FORBIDDEN`, `PROTECTED_ACCOUNT`, `ACCOUNT_DEACTIVATED`, `EMAIL_NOT_CONFIRMED`, `FEATURE_NOT_IN_PLAN` |
| 404 | `MEMBER_NOT_FOUND`, `HOTEL_NOT_FOUND`, `INVITATION_NOT_FOUND`, `INVITATION_INVALID`, `REQUEST_NOT_FOUND` |
| 409 | `VERSION_CONFLICT`, `ALREADY_MEMBER`, `ALREADY_IN_ORGANIZATION`, `INVITATION_ALREADY_PENDING`, `INVITATION_EXPIRED`, `INVITATION_REVOKED`, `INVITATION_ACCEPTED`, `ORGANIZATION_EXISTS`, `DELETION_ALREADY_REQUESTED`, `REQUEST_NOT_OPEN` |
| 422 | `LAST_ADMIN`, `QUOTA_EXCEEDED`, `SUBSCRIPTION_INACTIVE`, `WAITING_PERIOD`, `ROLE_NOT_ASSIGNABLE`, `HOTEL_ROLE_NOT_ASSIGNABLE`, `HOTEL_REQUIRED`, `FIELD_INVALID`, `RATE_BOUNDS_INVALID` et autres erreurs de saisie |
| 429 | `RATE_LIMITED` (10 exports par 24 h) |

## Pour les autres modules

- `_modules/lib/entitlements.ts`, `requireFeature(ctx, organizationId, code)` : refuse si l'offre n'inclut pas la fonction. En SQL : `organization_has_feature(org, code)`.
- `_modules/lib/hotelAccess.ts`, `profileForHotel(supabase, profile, hotelId)` : rôle effectif sur un hôtel.
- `src/auth/StepUp.tsx`, `useStepUp().withStepUp(action)` : rejoue l'action après vérification du second facteur.
