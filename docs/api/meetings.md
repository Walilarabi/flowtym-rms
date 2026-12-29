# API Revenue Meeting

Préfixe : `/hotels/{hotelId}/meetings`. Mêmes droits et format que l'API Alertes.

| Méthode et chemin | Corps | Réponse |
|---|---|---|
| `GET` | | `meetings` (100 dernières), `openActions`, `today`, `canManage` |
| `POST` | `cadence` (`daily`, `weekly`, `monthly`), `date`, `title?`, `participants?` | 201 `id` |
| `GET {id}` | | `meeting`, `snapshot`, `decisions`, `actions`, `addenda`, `followUp`, `closing`, `team` |
| `POST {id}/prepare` | `version` | `version` ; fige une nouvelle photo |
| `POST {id}/notes` | `version`, `notes`, `participants` | `version` |
| `POST {id}/decisions` | `title`, `detail?`, `ownerId?`, `dueDate?`, `expectedImpact?` | 201 `id` |
| `POST {id}/remove-decision` | `decisionId` | `removed` |
| `POST {id}/actions` | `title`, `ownerId?`, `dueDate?` | 201 `id` |
| `POST actions/{actionId}` | `version` et `status`, `note`, `dueDate` ou `ownerId` | `action` |
| `POST {id}/close` | `version` | `status: closed`, irréversible |
| `POST {id}/addenda` | `body` | 201 `id`, réunion clôturée seulement |

Statuts d'action : `todo`, `in_progress`, `done`, `cancelled`. Schéma de la photo : `_shared/meetingSnapshot.ts`.

Erreurs : 400 valeur invalide, 403 droits, 404 introuvable, 409 réunion déjà existante ou `VERSION_CONFLICT`, 422 réunion clôturée.
