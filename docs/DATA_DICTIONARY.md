# Dictionnaire de données

Extrait du schéma du banc d'essai après toutes les migrations (107 tables). À régénérer après chaque migration. `*` : valeur obligatoire. Le sens des indicateurs est dans `KPI_DEFINITIONS.md`.

## assistant_conversations

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `user_id` uuid *, `title` text *, `created_at` timestamptz *.

## assistant_messages

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `user_id` uuid *, `conversation_id` uuid *, `question` text *, `kind` text *, `intent` text, `answer` jsonb *, `feedback` text, `feedback_note` text, `feedback_at` timestamptz, `created_at` timestamptz *.

## cities

RLS active, 4 politique(s).

`id` uuid *, `name` text *, `normalized_name` text *, `region` text, `country_code` character *, `latitude` numeric, `longitude` numeric, `territory_code` text, `created_at` timestamptz *.

## competitor_hotels

RLS active, 5 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `competitor_name` text *, `provider_competitor_id` text, `address` text, `latitude` numeric, `longitude` numeric, `distance_meters` integer, `stars` integer, `room_count` integer, `room_type_mapping` jsonb *, `is_active` boolean *, `created_at` timestamptz *, `updated_at` timestamptz *.

## connector_circuit_states

RLS active, 3 politique(s).

`hotel_id` uuid *, `organization_id` uuid *, `provider` text *, `consecutive_failures` integer *, `open_until` timestamptz, `updated_at` timestamptz *.

## connector_sync_events

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `job_id` uuid *, `kind` text *, `attempt` integer *, `detail` jsonb *, `actor_user_id` uuid *, `created_at` timestamptz *.

## connector_sync_jobs

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `provider` text *, `flow` text *, `direction` text *, `mode` text *, `scenario` text *, `status` text *, `attempts` integer *, `max_attempts` integer *, `next_attempt_at` timestamptz *, `lease_token` uuid, `lease_until` timestamptz, `idempotency_key` text *, `request` jsonb *, `result` jsonb, `last_error` jsonb, `cursor_after` jsonb, `created_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *, `finished_at` timestamptz.

## daily_demand_forecasts

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `forecast_run_id` uuid *, `stay_date` date *, `room_type_id` uuid, `occupancy_p10` numeric, `occupancy_p50` numeric, `occupancy_p90` numeric, `adr_p50` numeric, `revpar_p50` numeric, `demand_index` integer, `confidence_score` integer, `drivers` jsonb *, `source_status` text *, `created_at` timestamptz *.

## daily_rate_intelligence

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `room_type_id` uuid, `rate_plan_id` uuid, `stay_date` date *, `currency` character *, `current_bar` numeric, `suggested_bar` numeric, `delta_amount` numeric, `delta_pct` numeric, `demand_index` integer, `demand_level` text, `occupancy_pct` numeric, `rooms_remaining` integer, `pickup_24h` integer, `pickup_3d` integer, `pickup_7d` integer, `lighthouse_median` numeric, `flowtym_compset_median` numeric, `compset_min` numeric, `compset_max` numeric, `forecast_occupancy_p50` numeric, `forecast_occupancy_p10` numeric, `forecast_occupancy_p90` numeric, `strategy_code` text, `explanation` text, `evidence` jsonb *, `confidence_score` integer, `data_quality_status` text *, `input_snapshot` jsonb *, `engine_version` text *, `recommendation_status` text *, `approved_rate` numeric, `approved_min_stay` integer, `decision_by` uuid, `decision_at` timestamptz, `valid_until` timestamptz, `created_at` timestamptz *, `updated_at` timestamptz *.

## data_ingestion_jobs

RLS active, 7 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `integration_id` uuid, `source_system` text *, `job_type` text *, `status` text *, `idempotency_key` text, `started_at` timestamptz, `finished_at` timestamptz, `records_read` integer *, `records_written` integer *, `records_rejected` integer *, `error_summary` text, `metadata` jsonb *, `created_by` uuid, `created_at` timestamptz *.

## demand_forecast_issue_nights

RLS active, 2 politique(s).

`issue_id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `stay_date` date *, `lead_days` integer *, `capacity` integer *, `rooms_otb` integer, `expected_rooms_otb` numeric, `p10` numeric, `p50` numeric, `p90` numeric, `unconstrained` numeric, `adr` numeric, `revenue` numeric, `model` text, `interval_basis` text, `reason` text.

## demand_forecast_issues

Prévisions de demande émises, conservées sans limite pour mesurer leur erreur réelle. Ajout seul. RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `origin_date` date *, `model_version` text *, `issued_at` timestamptz *, `horizon_start` date *, `horizon_end` date *, `history_nights` integer *, `history_through` date, `reservations_source` text, `reservations_as_of` timestamptz, `parameters` jsonb *, `created_by` uuid *.

## demand_model_versions

Registre en ajout seul : première utilisation de chaque version du modèle de demande par hôtel. RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `model_name` text *, `model_version` text *, `catalogue` jsonb *, `parameters` jsonb *, `first_used_at` timestamptz *, `created_by` uuid *.

## event_evidence

RLS active, 4 politique(s).

`id` uuid *, `event_id` uuid *, `occurrence_id` uuid, `source_id` uuid, `source_name` text *, `source_url` text *, `excerpt` text, `evidence_type` text *, `trust_score` numeric, `verified_at` timestamptz, `captured_at` timestamptz *, `created_at` timestamptz *.

## event_hotel_impacts

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `event_id` uuid *, `occurrence_id` uuid, `distance_km` numeric, `drive_time_minutes` integer, `transit_time_minutes` integer, `attendance_score` numeric, `international_score` numeric, `duration_score` numeric, `proximity_score` numeric, `recurrence_score` numeric, `capacity_score` numeric, `final_rm_score` integer, `confidence_score` integer, `estimated_demand_lift_pct` numeric, `estimated_adr_lift_pct` numeric, `recommended_action` text, `impact_status` text *, `calculated_at` timestamptz, `created_at` timestamptz *, `updated_at` timestamptz *, `notoriety_score` numeric, `extra_nights_score` numeric, `segment_fit_score` numeric, `source_confidence_score` integer, `score_components` jsonb *, `source_evidence` jsonb *, `historical_demand_score` numeric, `historical_demand_sample_count` integer, `reviewed_by` uuid, `reviewed_at` timestamptz.

## event_impact_decision_audit_logs

RLS active, 1 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `impact_id` uuid *, `actor_user_id` uuid *, `action` text *, `reason_code` text *, `reason_text` text, `before_state` jsonb *, `after_state` jsonb *, `created_at` timestamptz *.

## event_occurrences

RLS active, 4 politique(s).

`id` uuid *, `event_id` uuid *, `start_date` date *, `end_date` date *, `date_status` text *, `attendance_estimate` integer, `notes` text, `created_at` timestamptz *.

## event_sources

RLS active, 4 politique(s).

`id` uuid *, `name` text *, `source_url` text *, `source_type` text *, `city` text, `country_code` character, `reliability_score` numeric *, `is_official` boolean *, `status` text *, `last_crawled_at` timestamptz, `created_at` timestamptz *.

## event_suggestions

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `proposed_event` jsonb *, `source_url` text, `confidence_score` integer, `review_status` text *, `reviewed_by` uuid, `reviewed_at` timestamptz, `created_at` timestamptz *, `published_occurrence_id` uuid, `review_reason` text.

## events

RLS active, 4 politique(s).

`id` uuid *, `title` text *, `normalized_title` text *, `subtitle` text, `category` text *, `venue_id` uuid, `city` text *, `country_code` character *, `status` text *, `expected_attendance` integer, `international_ratio_pct` numeric, `recurrence_frequency` text, `official_url` text, `first_verified_at` timestamptz, `last_verified_at` timestamptz, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_alert_events

RLS active, 1 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `alert_id` uuid *, `action` text *, `origin` text *, `actor_user_id` uuid, `detail` jsonb *, `note` text, `created_at` timestamptz *.

## hotel_alert_runs

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `evaluated_at` timestamptz *, `actor_user_id` uuid, `evaluated_rules` _text *, `unavailable` jsonb *, `counts` jsonb *.

## hotel_alert_settings

RLS active, 3 politique(s).

`hotel_id` uuid *, `organization_id` uuid *, `thresholds` jsonb *, `disabled_rules` _text *, `version` integer *, `updated_by` uuid, `updated_at` timestamptz *.

## hotel_alerts

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `rule_code` text *, `dedupe_key` text *, `priority` text *, `score` integer *, `score_parts` jsonb *, `title` text *, `summary` text *, `stay_from` date, `stay_to` date, `facts` jsonb *, `suggested_action` text *, `target_tab` text *, `nature` text *, `source` text *, `data_as_of` timestamptz, `status` text *, `assigned_to` uuid, `snoozed_until` timestamptz, `resolved_at` timestamptz, `resolved_by` uuid, `resolution_kind` text, `resolution_note` text, `condition_cleared_at` timestamptz, `first_detected_at` timestamptz *, `last_detected_at` timestamptz *, `occurrences` integer *, `version` integer *.

## hotel_automation_events

RLS active, 1 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `action` text *, `detail` jsonb *, `actor_user_id` uuid, `created_at` timestamptz *.

## hotel_automation_run_items

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `run_id` uuid *, `recommendation_id` uuid, `room_type_id` uuid *, `rate_plan_id` uuid *, `stay_date` date *, `currency` character *, `previous_rate` numeric, `proposed_rate` numeric, `outcome` text *, `rules` jsonb *, `channel_rate_after` numeric, `reconciliation` text *.

## hotel_automation_runs

RLS active, 2 politique(s).

`id` uuid *, `sequence` bigint *, `organization_id` uuid *, `hotel_id` uuid *, `simulation` boolean *, `kind` text *, `parent_run_id` uuid, `mode` text *, `status` text *, `guardrails` jsonb *, `counts` jsonb *, `reconciliation` jsonb *, `actor_user_id` uuid, `created_at` timestamptz *.

## hotel_automation_settings

RLS active, 3 politique(s).

`hotel_id` uuid *, `organization_id` uuid *, `mode` text *, `guardrails` jsonb *, `guardrails_confirmed_at` timestamptz, `emergency_stop` boolean *, `emergency_stop_reason` text, `emergency_stop_at` timestamptz, `emergency_stop_by` uuid, `version` integer *, `updated_by` uuid, `updated_at` timestamptz *.

## hotel_backtest_evaluations

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `model_name` text *, `model_version` text *, `evaluated_from` date *, `evaluated_to` date *, `horizon_days` integer, `sample_count` integer *, `wape` numeric, `mae` numeric, `rmse` numeric, `bias_pct` numeric, `baseline_metrics` jsonb *, `metrics_by_horizon` jsonb *, `calibration` jsonb *, `leakage_checks` jsonb *, `evaluated_at` timestamptz *, `created_by` uuid.

## hotel_booking_screening_decisions

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `source_system` text *, `external_reservation_id` text *, `decision` text *, `reason` text *, `decided_by` uuid, `decided_at` timestamptz *.

## hotel_booking_screening_settings

RLS active, 3 politique(s).

`hotel_id` uuid *, `organization_id` uuid *, `settings` jsonb *, `version` integer *, `updated_by` uuid, `updated_at` timestamptz *.

## hotel_budget_events

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `budget_version_id` uuid *, `action` text *, `before_state` jsonb, `after_state` jsonb *, `reason_text` text, `actor_user_id` uuid, `created_at` timestamptz *.

## hotel_budget_targets

RLS active, 5 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `ingestion_job_id` uuid, `granularity` text *, `period_start` date *, `rooms_sold_target` integer, `occupancy_target_pct` numeric, `adr_target` numeric, `room_revenue_target` numeric, `currency` character *, `source_system` text *, `created_by` uuid, `created_at` timestamptz *.

## hotel_budget_version_lines

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `budget_version_id` uuid *, `month` date *, `segment` text *, `rooms_sold` integer *, `room_revenue` numeric *.

## hotel_budget_versions

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `budget_year` integer *, `version_number` integer *, `label` text *, `status` text *, `by_segment` boolean *, `assumptions` jsonb *, `currency` character *, `version` integer *, `created_by` uuid, `approved_by` uuid, `approved_at` timestamptz, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_calibration_rules

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `rule_type` text *, `rule_key` text *, `rule_version` integer *, `rule_value` jsonb *, `source_method` text *, `sample_count` integer *, `r_squared` numeric, `confidence_level` numeric, `rule_status` text *, `valid_from` date, `valid_to` date, `created_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_channel_commissions

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `channel_code` text *, `label` text *, `commission_pct` numeric *, `commission_basis` text *, `is_active` boolean *, `updated_at` timestamptz *.

## hotel_competitor_category_mappings

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `competitor_id` uuid *, `competitor_label` text *, `room_type_id` uuid, `quality` text *, `updated_by` uuid, `updated_at` timestamptz *.

## hotel_competitor_rate_observations

RLS active, 5 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `ingestion_job_id` uuid, `competitor_id` uuid, `competitor_name` text *, `stay_date` date *, `observed_at` timestamptz *, `source_system` text *, `rate_amount` numeric, `availability_status` text *, `room_type_label` text, `rate_plan_label` text, `los_nights` integer, `guests_count` integer, `breakfast_included` boolean, `refundable` boolean, `channel` text, `currency` character *, `raw_payload` jsonb *, `created_at` timestamptz *.

## hotel_compset_audit_logs

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `actor_user_id` uuid *, `action` text *, `entity_id` uuid *, `before_state` jsonb, `after_state` jsonb *, `created_at` timestamptz *.

## hotel_compset_groups

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `name` text *, `kind` text *, `description` text, `is_active` boolean *, `version` integer *, `created_by` uuid, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_compset_members

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `group_id` uuid *, `competitor_id` uuid *, `weight` numeric *, `active_from` date, `active_to` date, `created_at` timestamptz *.

## hotel_demand_censoring_observations

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `stay_date` date *, `room_type_id` uuid, `rate_plan_id` uuid, `channel` text, `currency` character, `censoring_status` text *, `observed_at` timestamptz *, `last_available_at` timestamptz, `sold_out_at` timestamptz, `search_demand_count` integer, `booking_attempt_count` integer, `rejected_attempt_count` integer, `estimated_lost_rooms` numeric, `source_status` text *, `source_name` text *, `evidence` jsonb *, `created_at` timestamptz *.

## hotel_group_analyses

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `request_id` uuid *, `inputs_version` integer *, `engine_version` text *, `proposal` text *, `target_rate` numeric, `result` jsonb *, `created_by` uuid, `created_at` timestamptz *.

## hotel_group_events

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `request_id` uuid *, `request_version` integer *, `analysis_id` uuid, `action` text *, `before_state` jsonb, `after_state` jsonb *, `reason_text` text, `actor_user_id` uuid, `created_at` timestamptz *.

## hotel_group_requests

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `name` text *, `reference` text, `arrival` date *, `departure` date *, `blocks` jsonb *, `room_nights` integer *, `peak_rooms` integer *, `currency` character *, `proposed_rate` numeric, `free_room_nights` integer *, `commission_pct` numeric, `variable_cost_per_room` numeric, `meals_revenue` numeric, `meals_margin_pct` numeric, `meeting_revenue` numeric, `meeting_margin_pct` numeric, `transient_distribution_pct` numeric, `transient_ancillary_margin` numeric, `max_negotiation_gap_pct` numeric *, `option_date` date, `release_date` date, `cutoff_date` date, `deposit_terms` text, `notes` text, `in_pms` boolean *, `status` text *, `decision` text, `decided_rate` numeric, `decided_at` timestamptz, `version` integer *, `inputs_version` integer *, `created_by` uuid, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_historical_daily

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `stay_date` date *, `day_of_week` smallint, `week_of_year` smallint, `month_of_year` smallint, `year_of_stay` smallint, `is_holiday` boolean, `is_school_holiday` boolean, `school_holiday_zone` text, `season` text, `day_type` text, `event_name` text, `event_category` text, `event_start_date` date, `event_end_date` date, `event_visitors` integer, `event_distance_km` numeric, `total_marketable_rooms` integer, `available_rooms` integer, `rooms_sold` integer, `complimentary_rooms` integer, `out_of_order_rooms` integer, `occupancy_pct` numeric, `reservations_count` integer, `guests_count` integer, `adr_net` numeric, `revpar` numeric, `accommodation_revenue` numeric, `total_revenue` numeric, `distribution_cost` numeric, `commission_pct` numeric, `net_adr` numeric, `otb_j90` integer, `otb_j60` integer, `otb_j30` integer, `otb_j14` integer, `otb_j7` integer, `otb_j3` integer, `otb_j1` integer, `pickup_j90_j60` integer, `pickup_j60_j30` integer, `pickup_j30_j14` integer, `pickup_j14_j7` integer, `pickup_j7_j3` integer, `pickup_j3_j1` integer, `pickup_j1_arrival` integer, `lead_time_days` numeric, `cancellations_count` integer, `cancellation_rate_pct` numeric, `direct_reservations` integer, `booking_reservations` integer, `expedia_reservations` integer, `gds_reservations` integer, `group_reservations` integer, `corporate_reservations` integer, `other_ota_reservations` integer, `public_bar` numeric, `compset_avg` numeric, `compset_min` numeric, `compset_max` numeric, `rate_position_index` numeric, `currency` character *, `source_status` text *, `source_name` text, `source_record_id` text, `import_batch_id` uuid, `raw_record` jsonb *, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_historical_demand_snapshots

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `observation_date` date *, `arrival_date` date *, `days_before_arrival` integer *, `rooms_booked_otb` integer, `rooms_available` integer, `projected_occupancy_pct` numeric, `booked_adr` numeric, `booked_revenue` numeric, `pickup_since_previous` integer, `cancellations_since_previous` integer, `public_rate` numeric, `compset_rate` numeric, `source_status` text *, `source_name` text, `import_batch_id` uuid, `created_at` timestamptz *.

## hotel_historical_import_logs

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `file_name` text *, `file_size_bytes` bigint, `records_count` integer *, `rejected_count` integer *, `date_start` date, `date_end` date, `import_status` text *, `warnings` jsonb *, `errors` jsonb *, `detected_columns` jsonb *, `imported_by` uuid, `imported_at` timestamptz *.

## hotel_inventory_overrides

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `room_type_id` uuid *, `stay_date` date *, `sellable_rooms` integer, `out_of_order_rooms` integer, `stop_sell` boolean *, `note` text, `version` integer *, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_inventory_snapshots

RLS active, 6 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `room_type_id` uuid, `stay_date` date *, `snapshot_at` timestamptz *, `source_system` text *, `source_status` text *, `total_rooms` integer, `sellable_rooms` integer, `rooms_sold` integer, `rooms_available` integer, `out_of_order_rooms` integer, `complimentary_rooms` integer, `occupancy_pct` numeric, `current_bar` numeric, `currency` character *, `min_stay` integer, `closed_to_arrival` boolean, `closed_to_departure` boolean, `raw_payload` jsonb *, `created_at` timestamptz *, `ingestion_job_id` uuid.

## hotel_market_demand_observations

RLS active, 5 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `ingestion_job_id` uuid, `stay_date` date *, `observed_at` timestamptz *, `source_system` text *, `demand_index` numeric, `demand_level` text, `market_occupancy_pct` numeric, `note` text, `raw_payload` jsonb *, `created_at` timestamptz *.

## hotel_meeting_actions

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `meeting_id` uuid *, `title` text *, `owner_user_id` uuid, `due_date` date, `status` text *, `progress_note` text, `completed_at` timestamptz, `created_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *, `version` integer *.

## hotel_meeting_addenda

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `meeting_id` uuid *, `body` text *, `created_by` uuid, `created_at` timestamptz *.

## hotel_meeting_decisions

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `meeting_id` uuid *, `title` text *, `detail` text, `owner_user_id` uuid, `due_date` date, `expected_impact` text, `created_by` uuid, `created_at` timestamptz *.

## hotel_meeting_events

RLS active, 1 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `meeting_id` uuid *, `entity` text *, `action` text *, `before_state` jsonb, `after_state` jsonb, `actor_user_id` uuid, `created_at` timestamptz *.

## hotel_meeting_snapshots

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `meeting_id` uuid *, `snapshot` jsonb *, `created_by` uuid, `created_at` timestamptz *.

## hotel_memberships

RLS active, 1 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `user_id` uuid *, `membership_role` text *, `created_at` timestamptz *.

## hotel_onboarding

RLS active, 3 politique(s).

`hotel_id` uuid *, `organization_id` uuid *, `current_step` text *, `not_applicable` jsonb *, `declared_sources` jsonb *, `version` integer *, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_own_channel_rate_observations

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `stay_date` date *, `channel` text *, `is_direct` boolean *, `observed_at` timestamptz *, `availability_status` text *, `rate_amount` numeric, `currency` character *, `los_nights` integer *, `guests_count` integer *, `conditions` text, `source_system` text *, `created_by` uuid *, `created_at` timestamptz *.

## hotel_parameters_profiles

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `currency` character *, `timezone` text *, `target_adr` numeric, `target_occupancy_pct` numeric, `target_revpar` numeric, `floor_rate` numeric, `ceiling_rate` numeric, `max_daily_rate_change_pct` numeric, `distribution_cost_pct` numeric, `compset_config` jsonb *, `room_type_config` jsonb *, `demand_thresholds` jsonb *, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_planning_audit_logs

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `batch_id` uuid *, `entity_type` text *, `room_type_id` uuid, `rate_plan_id` uuid, `stay_date` date *, `before_state` jsonb, `after_state` jsonb *, `origin` text *, `reason_text` text, `actor_user_id` uuid *, `created_at` timestamptz *.

## hotel_price_experiment_audit_logs

RLS active, 1 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `experiment_id` uuid *, `actor_user_id` uuid *, `action` text *, `reason_code` text *, `reason_text` text, `before_state` jsonb *, `after_state` jsonb *, `created_at` timestamptz *.

## hotel_price_experiment_observations

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `experiment_id` uuid *, `group_type` text *, `stay_date` date *, `room_type_id` uuid, `rate_plan_id` uuid, `channel` text *, `currency` character *, `assigned_price` numeric *, `exposure_count` integer *, `rooms_sold` integer *, `cancelled_rooms` integer *, `revenue_net` numeric, `source_status` text *, `source_name` text *, `observed_at` timestamptz *, `evidence` jsonb *, `created_at` timestamptz *.

## hotel_price_experiments

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `experiment_code` text *, `experiment_name` text *, `assignment_unit` text *, `experiment_status` text *, `start_date` date *, `end_date` date *, `hypothesis` text, `design` jsonb *, `created_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *, `randomization_method` text, `randomization_verified` boolean *, `randomization_evidence` jsonb, `randomization_verified_by` uuid, `randomization_verified_at` timestamptz, `completed_by` uuid, `completed_at` timestamptz.

## hotel_pricing_strategies

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `name` text *, `kind` text *, `params` jsonb *, `is_archived` boolean *, `change_reason` text, `version` integer *, `created_by` uuid, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_pricing_strategy_assignments

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `strategy_id` uuid *, `room_type_id` uuid, `date_from` date, `date_to` date, `weekdays` _int2, `priority` integer *, `is_active` boolean *, `change_reason` text, `version` integer *, `created_by` uuid, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_rate_bounds

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `room_type_id` uuid, `stay_from` date, `stay_to` date, `floor_amount` numeric, `ceiling_amount` numeric, `label` text *, `is_active` boolean *, `version` integer *, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_rate_calendar_entries

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `room_type_id` uuid *, `rate_plan_id` uuid *, `stay_date` date *, `rate_amount` numeric, `currency` character *, `min_stay` integer, `max_stay` integer, `closed_to_arrival` boolean *, `closed_to_departure` boolean *, `stop_sell` boolean *, `origin` text *, `source_recommendation_id` uuid, `version` integer *, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_rate_change_sets

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `kind` text *, `status` text *, `operation` jsonb *, `lines` jsonb *, `lines_hash` text, `summary` jsonb *, `config_fingerprint` text, `reason_text` text, `undo_of` uuid, `audit_batch_id` uuid, `created_by` uuid *, `created_at` timestamptz *, `expires_at` timestamptz *, `applied_by` uuid, `applied_at` timestamptz.

## hotel_rate_locks

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `room_type_id` uuid, `rate_plan_id` uuid, `stay_from` date *, `stay_to` date *, `weekdays` _int2 *, `reason` text *, `expires_on` date, `created_by` uuid *, `created_at` timestamptz *, `released_at` timestamptz, `released_by` uuid, `release_reason` text.

## hotel_rate_plan_observations

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `room_type_id` uuid *, `rate_plan_id` uuid *, `ingestion_job_id` uuid, `stay_date` date *, `snapshot_at` timestamptz *, `source_system` text *, `source_status` text *, `rate_amount` numeric, `currency` character *, `availability_status` text *, `raw_payload` jsonb *, `created_at` timestamptz *.

## hotel_rate_plan_rules

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `rate_plan_id` uuid *, `plan_nature` text *, `reference_rate_plan_id` uuid, `calculation_mode` text, `variation_value` numeric, `rounding_rule` text *, `floor_amount` numeric, `ceiling_amount` numeric, `relation_active` boolean *, `breakfast_included` boolean *, `cancellation_policy` text, `min_stay_default` integer, `version` integer *, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_rate_plan_settings

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `rate_plan_id` uuid *, `plan_type` text *, `valid_from` date, `valid_to` date, `min_lead_days` integer, `max_lead_days` integer, `max_stay_default` integer, `channels` _text *, `base_adults` smallint *, `single_adjust_mode` text *, `single_adjust_value` numeric, `extra_adult_amount` numeric, `extra_child_amount` numeric, `supplements` jsonb *, `version` integer *, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_rate_plans

RLS active, 5 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `room_type_id` uuid, `code` text *, `name` text *, `refundable` boolean, `meal_plan` text, `currency` character *, `is_public` boolean *, `is_active` boolean *, `created_at` timestamptz *.

## hotel_rate_publication_sets

Aucun canal connecté : « ready_simulation » = prêt à publier (simulation), jamais transmis. RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `status` text *, `stay_from` date *, `stay_to` date *, `lines` jsonb *, `lines_hash` text, `summary` jsonb *, `note` text, `created_by` uuid *, `created_at` timestamptz *, `cancelled_by` uuid, `cancelled_at` timestamptz.

## hotel_rate_tax_settings

RLS active, 3 politique(s).

`hotel_id` uuid *, `organization_id` uuid *, `prices_include_vat` boolean, `vat_pct` numeric, `tourist_tax_mode` text *, `tourist_tax_value` numeric, `tourist_tax_cap` numeric, `tourist_tax_children` boolean *, `version` integer *, `updated_by` uuid, `updated_at` timestamptz *.

## hotel_reservation_events

RLS active, 5 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `ingestion_job_id` uuid, `source_system` text *, `reservation_key` text *, `external_reservation_id` text *, `channel_reference` text, `status` text *, `booked_at` timestamptz, `source_updated_at` timestamptz, `cancelled_at` timestamptz, `arrival_date` date *, `departure_date` date *, `nights` integer, `rooms_count` integer *, `guests_count` integer, `room_type_id` uuid, `room_type_label` text, `rate_plan_id` uuid, `rate_plan_label` text, `channel` text, `segment` text, `room_revenue` numeric, `revenue_basis` text *, `currency` character *, `observed_at` timestamptz *, `raw_payload` jsonb *, `created_at` timestamptz *.

## hotel_reservation_snapshots

RLS active, 6 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `stay_date` date *, `snapshot_at` timestamptz *, `source_system` text *, `source_status` text *, `segment` text, `channel` text, `room_type_id` uuid, `rooms_otb` integer, `room_nights_otb` integer, `booked_revenue` numeric, `booked_adr` numeric, `cancellation_count` integer, `lead_time_days` numeric, `currency` character *, `created_at` timestamptz *, `pickup_window_hours` smallint, `period_start` timestamptz, `new_rooms_booked` integer, `cancelled_rooms` integer, `moved_in_rooms` integer *, `moved_out_rooms` integer *, `net_pickup_rooms` integer, `ingestion_job_id` uuid, `raw_payload` jsonb *.

## hotel_restriction_rules

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `label` text *, `date_from` date *, `date_to` date *, `weekdays` _int2, `room_type_id` uuid, `rate_plan_id` uuid, `channel` text, `min_stay_arrival` integer, `min_stay_through` integer, `max_stay` integer, `closed_to_arrival` boolean *, `closed_to_departure` boolean *, `stop_sell` boolean *, `status` text *, `storage` text, `origin` text *, `reason` text *, `review_date` date *, `evidence` jsonb *, `applied_cells` jsonb, `decided_by` uuid, `decided_at` timestamptz, `change_reason` text, `version` integer *, `created_by` uuid, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_revenue_meetings

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `cadence` text *, `meeting_date` date *, `title` text *, `participants` text, `notes` text, `status` text *, `created_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *, `closed_by` uuid, `closed_at` timestamptz, `closing_record` jsonb, `version` integer *.

## hotel_room_type_differentials

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `room_type_id` uuid *, `category_rank` smallint, `reference_room_type_id` uuid, `calculation_mode` text, `variation_value` numeric, `rounding_rule` text *, `is_active` boolean *, `updated_at` timestamptz *.

## hotel_room_types

RLS active, 5 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `code` text *, `name` text *, `capacity` integer, `rooms_count` integer, `is_active` boolean *, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotel_settings_audit_logs

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `actor_user_id` uuid *, `action_type` text *, `entity_type` text *, `entity_id` uuid, `before_state` jsonb, `after_state` jsonb, `reason_text` text, `created_at` timestamptz *.

## hotel_simulated_channel_rates

SIMULATION : canal fictif pour tester écriture, rapprochement et retour arrière. Rien n'est transmis. RLS active, 4 politique(s).

`hotel_id` uuid *, `organization_id` uuid *, `room_type_id` uuid *, `rate_plan_id` uuid *, `stay_date` date *, `simulation` boolean *, `rate_amount` numeric *, `last_run_id` uuid *, `updated_at` timestamptz *.

## hotel_yield_journal

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `entity_type` text *, `entity_id` uuid *, `entity_version` integer *, `before_state` jsonb, `after_state` jsonb *, `reason_text` text, `actor_user_id` uuid *, `created_at` timestamptz *.

## hotel_yield_settings

RLS active, 3 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `variable_cost_per_room` numeric, `commission_pct` numeric, `walk_cost` numeric, `elasticity_low` numeric, `elasticity_central` numeric, `elasticity_high` numeric, `overbooking_max_pct` numeric *, `overbooking_min_sample` integer *, `change_reason` text, `version` integer *, `created_by` uuid, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## hotels

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `name` text *, `group_name` text, `city` text *, `country` text *, `address` text, `lat` numeric, `lng` numeric, `stars` integer, `room_count` integer, `segment` text, `base_adr` numeric, `created_at` timestamptz *, `updated_at` timestamptz *, `timezone` text *, `currency` character *, `rate_floor` numeric, `rate_ceiling` numeric, `max_rate_change_pct` numeric, `main_radius_km` numeric *, `extended_radius_km` numeric *, `is_active` boolean *.

## ingestion_import_templates

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `name` text *, `dataset` text *, `source_system` text *, `header_signature` _text *, `column_mapping` jsonb *, `parse_options` jsonb *, `version` integer *, `created_by` uuid, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## integration_connections

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `provider` text *, `connection_name` text *, `connection_status` text *, `credential_secret_ref` text, `external_account_ref` text, `last_success_at` timestamptz, `last_error_at` timestamptz, `last_error_code` text, `settings` jsonb *, `created_at` timestamptz *, `updated_at` timestamptz *.

## lighthouse_extractions

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `file_name` text, `provider` text *, `extraction_type` text *, `observed_at` timestamptz *, `stay_start` date, `stay_end` date, `currency` character *, `occupancy_context` text, `los_nights` integer, `guests_count` integer, `source_status` text *, `records_count` integer *, `imported_by` uuid, `metadata` jsonb *, `created_at` timestamptz *.

## lighthouse_market_observations

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `extraction_id` uuid *, `ingestion_job_id` uuid, `stay_date` date *, `observed_at` timestamptz *, `source_system` text *, `source_channel` text *, `los_nights` smallint, `guests_count` smallint, `currency` character *, `hotel_lowest_rate` numeric, `hotel_availability_status` text, `market_median_rate` numeric, `demand_index` numeric, `demand_index_raw` numeric, `demand_index_scale` text *, `market_rank` smallint, `market_rank_total` smallint, `compset_average` numeric, `compset_min` numeric, `compset_max` numeric, `total_available_hotels` integer, `total_sold_out_hotels` integer, `source_hash` text, `file_name` text, `source_status` text *, `raw_payload` jsonb *, `created_at` timestamptz *, `demand_evolution_1d` numeric, `demand_evolution_3d` numeric, `demand_evolution_7d` numeric.

## lighthouse_rate_observations

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `extraction_id` uuid, `competitor_id` uuid, `stay_date` date *, `competitor_name` text *, `room_type` text, `rate_plan` text, `channel` text, `currency` character *, `rate_amount` numeric, `availability_status` text *, `observed_at` timestamptz *, `source_status` text *, `comparability` jsonb *, `created_at` timestamptz *, `los` smallint, `pos` smallint.

## organization_access_audit_logs

RLS active, 1 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid, `actor_user_id` uuid, `actor_email` text, `target_user_id` uuid, `target_email` text, `action` text *, `before_state` jsonb, `after_state` jsonb, `reason_text` text, `session_aal` text, `created_at` timestamptz *.

## organization_fx_rates

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `base_currency` character *, `quote_currency` character *, `rate` numeric *, `rate_date` date *, `source` text *, `created_by` uuid, `created_at` timestamptz *.

## organization_invitation_hotels

RLS active, 1 politique(s).

`invitation_id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `membership_role` text *.

## organization_invitations

RLS active, 1 politique(s).

`id` uuid *, `organization_id` uuid *, `email` text *, `org_role` text *, `token_hash` text *, `status` text *, `expires_at` timestamptz *, `created_by` uuid, `created_by_email` text, `accepted_by` uuid, `accepted_at` timestamptz, `revoked_at` timestamptz, `created_at` timestamptz *.

## organization_subscriptions

RLS active, 1 politique(s).

`organization_id` uuid *, `plan_code` text *, `status` text *, `trial_started_on` date, `trial_ends_on` date, `version` integer *, `updated_by` uuid, `created_at` timestamptz *, `updated_at` timestamptz *.

## organizations

RLS active, 1 politique(s).

`id` uuid *, `name` text *, `slug` text *, `created_at` timestamptz *.

## privacy_requests

RLS active, 1 politique(s).

`id` uuid *, `organization_id` uuid, `organization_name` text *, `kind` text *, `status` text *, `reason_text` text, `requested_by` uuid, `requested_by_email` text, `requested_at` timestamptz *, `not_before` timestamptz, `closed_by` uuid, `closed_at` timestamptz, `closing_note` text.

## revenue_forecast_runs

RLS active, 4 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `model_name` text *, `model_version` text *, `as_of` timestamptz *, `horizon_start` date *, `horizon_end` date *, `input_freshness` jsonb *, `parameters` jsonb *, `run_status` text *, `error_message` text, `created_by` uuid, `created_at` timestamptz *.

## rm_decision_audit_logs

RLS active, 2 politique(s).

`id` uuid *, `organization_id` uuid *, `hotel_id` uuid *, `rate_intelligence_id` uuid, `stay_date` date *, `action_type` text *, `previous_rate` numeric, `suggested_rate` numeric, `final_rate` numeric, `reason_code` text, `reason_text` text, `actor_user_id` uuid, `source_snapshot` jsonb *, `provider_result` jsonb, `created_at` timestamptz *.

## saas_features

RLS active, 1 politique(s).

`code` text *, `label` text *, `sort_order` integer *.

## saas_plan_features

RLS active, 1 politique(s).

`plan_code` text *, `feature_code` text *.

## saas_plans

RLS active, 1 politique(s).

`code` text *, `label` text *, `description` text *, `all_features` boolean *, `max_hotels` integer, `max_users` integer, `history_months` integer, `max_monthly_imports` integer, `is_default` boolean *, `is_proposal` boolean *, `sort_order` integer *, `is_active` boolean *.

## users

RLS active, 1 politique(s).

`id` uuid *, `organization_id` uuid, `email` text *, `full_name` text, `role` text *, `created_at` timestamptz *, `updated_at` timestamptz *, `deactivated_at` timestamptz.

## venues

RLS active, 4 politique(s).

`id` uuid *, `name` text *, `venue_type` text *, `city_id` uuid, `city` text *, `country_code` character *, `address` text, `postal_code` text, `latitude` numeric, `longitude` numeric, `capacity` integer, `official_website` text, `verification_status` text *, `created_at` timestamptz *, `updated_at` timestamptz *.
