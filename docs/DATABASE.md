# Base de données

PostgreSQL sur Supabase. Colonnes : `DATA_DICTIONARY.md`. Ordre d'application : `DEPLOYMENT.md`.

## Tables ajoutées le 29/12/2026

| Domaine | Tables |
|---|---|
| Prévision | `demand_model_versions`, `demand_forecast_issues`, `demand_forecast_issue_nights` |
| Stratégies et restrictions | `hotel_pricing_strategies`, `hotel_pricing_strategy_assignments`, `hotel_yield_settings`, `hotel_restriction_rules`, `hotel_yield_journal` |
| Calendrier et plans | `hotel_rate_locks`, `hotel_rate_bounds`, `hotel_rate_change_sets`, `hotel_rate_publication_sets`, `hotel_rate_plan_settings`, `hotel_room_type_differentials`, `hotel_rate_tax_settings`, `hotel_channel_commissions` |
| Groupes | `hotel_group_requests`, `hotel_group_analyses`, `hotel_group_events` |
| Budget | `hotel_budget_versions`, `hotel_budget_version_lines`, `hotel_budget_events`, `organization_fx_rates` |
| Alertes et réunions | `hotel_alert_*`, `hotel_revenue_meetings`, `hotel_meeting_*` |
| Automatisation | `hotel_automation_*`, `hotel_simulated_channel_rates` |
| Concurrence | `hotel_compset_*`, `hotel_competitor_category_mappings`, `hotel_own_channel_rate_observations` |
| Connecteurs | `connector_sync_jobs`, `connector_sync_events`, `connector_circuit_states` |
| Administration | `organization_access_audit_logs`, `organization_invitations`, `saas_*`, `organization_subscriptions`, `hotel_onboarding`, `privacy_requests` |
| Assistant | `assistant_conversations`, `assistant_messages` |
| Tri du carnet | `hotel_booking_screening_settings`, `hotel_booking_screening_decisions` |

## Conventions

- `organization_id` et `hotel_id` sur chaque table d'hôtel, avec clés étrangères composées : une ligne ne peut pas pointer vers un autre hôtel.
- RLS active partout. Le test `supabase/tests/modules/00_invariants.sql` échoue si une nouvelle table l'oublie.
- Journaux en ajout seul. Conflit de version signalé par `P0001 VERSION_CONFLICT`, jamais 40001.
- Une valeur inconnue reste `NULL`. L'historique de réservation absent n'est jamais reconstruit.
- PostgREST plafonne à 1 000 lignes : lire par pages (`readAllPages`).
