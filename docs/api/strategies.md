# API `strategies`

Préfixe : `/hotels/{hotelId}/strategies`. GET et POST seulement. Écriture : revenue manager ou administrateur (403 sinon). Nuits en date locale de l'hôtel.

| Route | Rôle |
|---|---|
| `GET /` | catalogue des modèles (avec raison d'indisponibilité), stratégies, affectations, croisements ambigus, typologies, hypothèses économiques et sources, élasticité, `today`, `canEdit` |
| `GET /preview?from&to` | stratégie effective par nuit et typologie, avec la raison (366 nuits au plus) |
| `GET /simulate?from&to&strategy&roomTypeId` | recommandations sans écriture (90 nuits au plus). `strategy` : `active` (défaut), `none`, ou identifiant appliqué partout |
| `GET /history` | 100 dernières écritures |
| `POST /save` | `{id?, expectedVersion?, name, kind, params, reason?}` ; archivage : `{id, expectedVersion, archived: true}` |
| `POST /assignments/save` | `{id?, expectedVersion?, strategyId, roomTypeId?, dateFrom?, dateTo?, weekdays?, priority?, reason?}` ; retrait : `{id, expectedVersion, isActive: false}` |
| `POST /settings` | `{expectedVersion?, variableCostPerRoom, commissionPct, walkCost, elasticityLow, elasticityCentral, elasticityHigh, overbookingMaxPct?, overbookingMinSample?, reason?}`. **Remplace tout** : un champ de coût ou d'élasticité absent est vidé |
| `POST /what-if` | `{stayDate, roomTypeId, rate}` : effet et avertissements, sans écriture |

`params` : `objective` (modèle personnalisé seulement), `intensity` 0 à 2, `maxChangePct`, `floor`, `ceiling`, `ladderPct` 0 à 20, `ladderStepPct` 0,5 à 10, `rounding` `cent|euro|five`, `robustness` `no_regret|central`. `weekdays` : 0 = dimanche … 6 = samedi.

Cellule simulée : `status` (`recommendation`, `hold`, `skipped` + `reason`), `current`, `proposed`, `deltaAmount`, `deltaPct`, `withoutStrategy`, `factors` (valeur, poids, points, raison d'absence), `data` (dates des sources), `confidence`, `constraints`, `impact` (hypothèse), `strategy` (version, prix étudiés), `engineVersion`.

Erreurs : 400 saisie, 403 droits, 404 introuvable, 409 `VERSION_CONFLICT` ou nom déjà pris, 413 période trop longue, 422 règle métier, 503 `MIGRATION_REQUIRED`.
