# Moteur RMS : de la donnée à la décision

| Étape | Code | Document |
|---|---|---|
| Carnet de réservations et tri des douteuses | `_modules/lib/demandWindow.ts`, `_shared/bookingScreening.ts` | `BOOKING_SCREENING.md`, `EXPECTED_ON_THE_BOOKS.md` |
| Indicateurs | `_shared/kpi.ts` | `KPI_DEFINITIONS.md` |
| Prévision | `_shared/demandForecast.ts` | `FORECASTING.md` |
| Prix conseillé | `_shared/pricingEngine.ts` | `RECOMMENDATION_ENGINE.md`, `PRICING_ENGINE.md` |
| Restrictions et groupes | modules `restrictions`, `groups` | `BUSINESS_RULES.md`, `GROUPS_DISPLACEMENT.md` |
| Décision, audit | `record_rm_decision` | `SECURITY.md` |
| Alertes, réunion, automatisation | modules du même nom | `ALERTS_MEETINGS.md`, `AUTOMATION.md` |

Versions actuelles : `pricing_v3_8_room_type`, et `pricing_v3_8_strategy` quand une stratégie est active. La version est écrite dans chaque recommandation.

Le moteur se tait quand il ne sait pas : moins de deux familles de sources indépendantes, couverture trop faible ou carnet contradictoire donnent un maintien motivé, jamais un prix par défaut.
