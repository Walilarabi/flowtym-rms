# API rate-calendar

Préfixe : `/hotels/{hotelId}/rate-calendar`. Lecture : tout membre de l'hôtel. Écriture : revenue manager ou administrateur. Dates `AAAA-MM-JJ`, 366 nuits au plus par lecture.

| Méthode | Route | Paramètres ou corps |
|---|---|---|
| GET | `calendar` | `from`, `to`, `ratePlanId?`, `roomTypeId?` → `config`, `nights`, `cells`, `compset`, `sources`, `unavailable` |
| GET | `demand` | `from`, `to` → occupation, prévision, variation 7 j par nuit |
| GET | `night` | `date`, `roomTypeId`, `ratePlanId` → détail complet, historique, décisions |
| POST | `simulate` | voir ci-dessous → 201 `simulation { id, hash, expiresAt, lines, summary }` |
| POST | `apply` | `simulationId`, `hash`, `reason?` |
| POST | `reject` | `recommendationIds[]`, `reason` |
| GET | `change-sets`, `change-sets/{id}` | 100 derniers lots appliqués ; détail avec lignes |
| POST | `change-sets/{id}/undo` | `reason` |
| GET / POST | `locks` | `locks[{ stayFrom, stayTo, roomTypeId?, ratePlanId?, weekdays? }]`, `reason`, `expiresOn?` |
| POST | `locks/{id}/release` | `reason` |
| POST | `bounds` | `bound { id?, version?, label, roomTypeId?, stayFrom?, stayTo?, floor?, ceiling?, isActive }`, `reason?` |
| GET | `publications`, `publications/{id}` | lots préparés ; `changedSince` = tarifs modifiés depuis |
| POST | `publications/prepare` | `from`, `to`, `roomTypeIds?`, `ratePlanIds?`, `onlyDifferences?`, `note?` |
| POST | `publications/{id}/cancel` | aucun |

## simulate
Cibles : `cells[{ roomTypeId, stayDate }]`, ou `from`, `to`, `weekdays` (0 = dimanche), `roomTypeIds`. Puis `ratePlanIds`, `rounding`, `cascadePlans`, `cascadeCategories`, `reason`.
- `operation.type` : `none`, `set`, `delta_amount`, `delta_pct` (avec `value`), `copy` (`sourceFrom`, `sameWeekday`, `adjustPct`, `includeRestrictions`), `recommendation` (`decision` : `accept` ou `modify` avec `value`).
- `restrictions` : `minStay`, `maxStay` (nombre, ou `null` pour retirer), `cta`, `ctd`, `stop`. Clé absente = inchangé.

Ligne : `kind` (`direct`, `derived_plan`, `derived_category`), `before`, `after`, `blocked { code, message }` ou `null`, `warning`.

## Erreurs
| HTTP | Cas |
|---|---|
| 400 | Paramètre mal formé |
| 403 | Droits insuffisants |
| 404 | Hôtel, lot, plan ou publication introuvable |
| 409 | Version ou réglages modifiés, simulation expirée ou déjà appliquée, empreinte fausse, nuit verrouillée ou tarif hors borne au moment d'écrire, lot déjà annulé |
| 422 | Valeur refusée, motif manquant, plus de 2 000 lignes, rien à appliquer ou à publier |
