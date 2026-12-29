# API Alertes

Préfixe : `/hotels/{hotelId}/alerts`. Réponses `{ ok: true, … }` ou `{ ok: false, error, details? }`. Lecture : tout utilisateur ayant accès à l'hôtel. Écriture : administrateur ou revenue manager.

| Méthode et chemin | Corps | Réponse |
|---|---|---|
| `GET ?view=active\|resolved` | | `alerts`, `team`, `canManage`, `notifications`, `lastEvaluation`, `settings` |
| `GET {id}/history` | | `events` |
| `POST evaluate` | `ifOlderThanMinutes?` | `evaluated`, `counts`, `detected`, `skipped` |
| `POST settings` | `thresholds`, `disabledRules`, `version` | nouvelle version |
| `POST {id}/acknowledge`, `{id}/reopen` | `version`, `note?` | alerte |
| `POST {id}/assign` | `version`, `assigneeId` (ou `null`) | alerte |
| `POST {id}/snooze` | `version`, `until` (60 jours au plus) | alerte |
| `POST {id}/resolve`, `{id}/note` | `version`, `note` | alerte |

`thresholds` ne contient que les écarts aux valeurs par défaut (`settings.specs`).

`POST evaluate` est idempotent : c'est la route prévue pour un futur planificateur, non branché aujourd'hui.

Erreurs : 400 valeur invalide, 403 droits insuffisants, 404 introuvable pour cet hôtel, 409 `VERSION_CONFLICT`, 413 volume trop grand.
