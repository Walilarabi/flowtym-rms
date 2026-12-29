# API groupes

Préfixe `/hotels/{hotelId}/groups`. Lecture : tout membre de l'hôtel. Écriture : administrateur ou revenue manager. Hôtel hors périmètre : 404. Version périmée : 409. Méthode : [GROUPS_DISPLACEMENT.md](../GROUPS_DISPLACEMENT.md).

| Méthode | Chemin | Corps | Réponse |
|---|---|---|---|
| GET | (racine) | | `today, currency, roomTypes, canManage, requests[]` (échéances et dernière analyse comprises) |
| GET | `/{id}` | | `request, analysis, events[]` |
| POST | `/analyze` | dossier, `scenarioRates?` (8), `scenarioSizes?` en % (6) | simulation, rien n'est enregistré |
| POST | `/save` | dossier, `id?`, `version?`, `reason?` | `request` (201 à la création) |
| POST | `/{id}/analyze` | `version` | analyse enregistrée, `analysisId` |
| POST | `/{id}/decision` | `version, analysisId, decision, rate, reason` | `accept`, `negotiate` ou `decline` |
| POST | `/{id}/status` | `version, status, reason` | motif obligatoire pour clore ou rouvrir |

Dossier : `name, reference, arrival, departure, blocks[{date, room_type_id, rooms}], proposed_rate, free_room_nights, commission_pct, variable_cost_per_room, transient_distribution_pct, transient_ancillary_margin, meals_revenue, meals_margin_pct, meeting_revenue, meeting_margin_pct, max_negotiation_gap_pct, option_date, cutoff_date, release_date, deposit_terms, notes, in_pms`.

Une analyse contient `analysis` (nuits, cas central et prudent, proposition, raisons, données manquantes, hypothèses), `scenarios`, `alternatives` (± 14 jours), `typeWarnings` et `context` (sources, dates, modèle).

Erreur 422 `ALREADY_IN_PMS` : le bloc est déjà dans le carnet.
