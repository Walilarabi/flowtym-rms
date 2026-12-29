# API Automatisation

Préfixe : `/hotels/{hotelId}/automation`. Mêmes droits et format que l'API Alertes. Aucune route n'écrit hors de FLOWTYM.

| Méthode et chemin | Corps | Réponse |
|---|---|---|
| `GET` | | `mode`, `version`, `emergencyStop`, `guardrails`, `limits`, `prerequisites`, `runs`, `events`, `simulatedRates`, `currency`, `aal` |
| `GET runs/{id}` | | `run`, `items` avec les règles évaluées |
| `POST guardrails` | `guardrails` (complet), `version` | `version` |
| `POST mode` | `mode`, `version`, `confirmation` pour `autopilot` | `mode` |
| `POST simulate` | `fault` : `none`, `rejected`, `wrong_value` | 201 `runId`, `status`, `counts`, `reconciliation` |
| `POST runs/{id}/rollback` | | 201 `restored`, `conflicts` |
| `POST runs/{id}/accept` | `itemIds` (1 à 200) | `accepted`, `refused`, `published: false` |
| `POST emergency-stop` | `reason?` | `stopped` |
| `POST restart` | `note` | aal2 exigé |
| `POST simulated-channel/reset` | | `reset` |

Erreurs : 400 garde-fou invalide, 403 droits ou `MFA_REQUIRED`, 404 introuvable, 409 `VERSION_CONFLICT` ou exécution déjà annulée, 422 `AUTOPILOT_PREREQUISITES_MISSING` avec `details.missing`, garde-fous non enregistrés, simulation périmée.
