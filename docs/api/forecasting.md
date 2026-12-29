# API : prévision de demande

Préfixe `/hotels/{id}/forecasting`. Méthode et formules : `docs/FORECASTING.md`.

| Méthode | Chemin | Rôle |
|---|---|---|
| GET | `/forecasting?days=1..366` ou `?from=&to=` | Prévision en direct (30 nuits par défaut), sans écriture |
| POST | `/forecasting/issues` | Émet et fige 366 nuits ; une fois par jour et par version |
| GET | `/forecasting/issues?before=AAAA-MM-JJ` | Prévisions émises, 30 par page (`nextBefore`) |
| GET | `/forecasting/issues/{issueId}` | Une prévision émise, avec réalisé et écart par nuit |
| POST | `/forecasting/backtests` | Rejoue le passé et enregistre le résultat |
| GET | `/forecasting/backtests/latest` | Dernier backtest et 12 entrées du journal |
| GET | `/forecasting/drift` | Contrôle de dérive sur 30 jours |

Lecture : tout utilisateur rattaché à l'hôtel. POST : `revenue_manager`, `admin`, `super_admin`. Rien ne sort de FLOWTYM.

## Réponses

**GET `/forecasting`** : `from`, `to`, `today`, `asOf`, `nature: "forecast"`, `currency`, `canManage`, `modelVersion`, `models[]`, `nights[]`, `months[]`, `total`, `diagnostics.buckets[]`, `evidence { level, text }`, `sources`, `unavailable[]`.

`nights[]` : `date`, `leadDays`, `bucket`, `capacity`, `onTheBooks`, `expectedOnTheBooks`, `p10`, `p50`, `p90`, `unconstrained`, `adr`, `revenue`, `adrBasis` (`carnet`, `carnet_et_reference`, `reference`), `model`, `floored`, `intervalBasis` (`backtest`, `samples`), `reason`, `lastYear`. `p50: null` a toujours un `reason`.

`diagnostics.buckets[]` : `chosen`, `chosenReason`, `conclusive`, `bestReference`, `ranking`, `weights`, `metrics` (par modèle : `pairs`, `nights`, `mae`, `rmse`, `wape`, `biasPct`), `procedure` (idem, plus `coveragePct`, `revenueWape`), `residuals`.

**POST `/forecasting/issues`** : `{ issueId, created, originDate, modelVersion }`. 201 à la création ; 200 et `created: false` si la prévision du jour existe déjà, inchangée.

**POST `/forecasting/backtests`** : 201, `{ backtest, durationMs }`. Chaque appel ajoute une ligne.

**GET `/forecasting/drift`** : `status` et `buckets[].status` parmi `normal`, `derive`, `effectif_insuffisant`, `reference_absente`, avec `explanation`.

## Erreurs

400 période invalide (`OUT_OF_HORIZON` avec `min` et `max`), 403 rôle, 404 prévision inconnue, 413 volume, 422 `NO_FORECAST` ou `INSUFFICIENT_HISTORY`, 503 `MIGRATION_REQUIRED`.

## Stockage (migration `20261229110000`)

- `demand_forecast_issues`, `demand_forecast_issue_nights` : ajout seul, écrites par la RPC `issue_demand_forecast`. Ni antidatage, ni nuit ajoutée après coup.
- `demand_model_versions` : registre des versions utilisées par hôtel, ajout seul.
- `hotel_backtest_evaluations` (existante, `model_name = "demand_365"`) : passée en ajout seul pour les utilisateurs.
- `revenue_forecast_runs` et `daily_demand_forecasts` ne sont pas réutilisées : la route `forecasts/baseline` modifie ses runs, et les écrans historiques en lisent toutes les lignes. Elles restent inchangées.
