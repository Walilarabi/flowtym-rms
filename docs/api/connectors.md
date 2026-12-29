# API `connectors`

Préfixe : `/hotels/{hotelId}/connectors/`. Lecture : accès à l'hôtel. Écriture : revenue manager ou administrateur. Tous les échanges sont des simulations : aucun appel externe, aucune donnée de l'hôtel modifiée.

| Route | Corps ou paramètres | Effet |
|---|---|---|
| `GET overview` | — | Fournisseurs, flux réels et fraîcheur (`feeds`), simulations (`simulatedFreshness`), 50 derniers jobs, disjoncteurs, connexions sans secret |
| `GET job` | `id` | Demande, résultat, journal |
| `POST jobs` | `{provider, flow, scenario?, incremental?, idempotencyKey}` | Met une lecture simulée en file. 201 si créée, 200 si la clé existe |
| `POST run` | `{}` | Traite jusqu'à 5 jobs dus |
| `POST requeue` | `{jobId}` | Relance un échec définitif |
| `POST cancel` | `{jobId}` | Annule un job en attente ou en échec définitif |
| `POST writes` | `{provider, flow: rates\|restrictions, from, to, mode: preview\|simulate\|live}` | `preview` montre la demande, `simulate` la met en file, `live` est toujours refusé |

`flow` : `reservations`, `inventory`, `rates`, `restrictions`, `room_types`, `rate_plans`, `history`. `scenario` : `nominal`, `rate_limited`, `outage`, `auth_refused`, `invalid_rows`. Lecture : 30 nuits. Envoi : 92 nuits et 500 lignes au plus.

États d'un job : `queued`, `running`, `retry_scheduled`, `succeeded`, `dead_letter`, `cancelled`.

| Statut | Code | Cas |
|---|---|---|
| 403 | `WRITE_NOT_AUTHORISED` | Envoi réel demandé |
| 409 | `IDEMPOTENCY_KEY_REUSED` | Clé déjà utilisée pour une autre demande |
| 409 | `LEASE_LOST` | Job repris par un autre exécuteur |
| 413 | — | Plus de 500 lignes à envoyer |
| 422 | `FLOW_NOT_VERIFIED` | Lecture non écrite pour ce fournisseur |
| 422 | `WRITE_FORMAT_NOT_VERIFIED` | Format d'envoi non écrit pour ce fournisseur |
