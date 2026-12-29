# API budget

Préfixe `/hotels/{hotelId}/budgets`. Lecture : tout membre de l'hôtel. Écriture : administrateur ou revenue manager. Méthode : [BUDGET_FORECAST.md](../BUDGET_FORECAST.md).

| Méthode | Chemin | Paramètres ou corps | Réponse |
|---|---|---|---|
| GET | `/landing` | `year` ou `view=rolling` ; `rho, occupancyPoints, adrPct, shockFrom, shockTo` | `months[]`, `total`, `references`, `scenario`, `meta` |
| GET | `/versions` | `year` | `versions[]` avec `lines`, `events[]`, `canManage` |
| POST | `/generate` | `year, source, roomsPct, adrPct` | proposition non enregistrée ; `source` = `last_year`, `landing` ou `budget` |
| POST | `/versions/save` | `id?, version?, year, label, bySegment, assumptions, lines[], reason?` | brouillon |
| POST | `/versions/{id}/approve` | `version, reason?` | verrouillage définitif |
| POST | `/versions/{id}/discard` | `version, reason?` | brouillon écarté, conservé au journal |

Ligne : `{month: "AAAA-MM-01", segment, rooms_sold, room_revenue}` ; `segment` vaut `total` dans un budget global. Une version périmée renvoie 409. Une valeur inconnue vaut `null`, avec sa raison dans `missing` ou `meta.unavailable`.
