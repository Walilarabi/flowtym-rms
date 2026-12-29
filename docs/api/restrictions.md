# API `restrictions`

Préfixe : `/hotels/{hotelId}/restrictions`. GET et POST seulement. Écriture : revenue manager ou administrateur. Aucune transmission à un PMS ou un canal.

| Route | Rôle |
|---|---|
| `GET /?from&to&roomTypeId&ratePlanId&channel` | par nuit : pression, chambres libres, restrictions en vigueur ; nuits isolées, suggestions simulées, propositions et restrictions acceptées, annulations tardives (92 nuits au plus) |
| `GET /overbooking?from&to` | taux mesuré, marge, conseil par nuit avec raison, protection par jour de semaine (62 nuits au plus) |
| `GET /history` | 100 dernières écritures |
| `POST /evaluate` | `{arrival, nights, roomTypeId?, ratePlanId?, channel?}` : `sellable`, `violations`, `alternatives` |
| `POST /simulate` | brouillon : effet sur les séjours comparables, sans écriture |
| `POST /save` | brouillon + `label`, `reason`, `reviewDate?`, `origin?`, `key?`, `id?`, `expectedVersion?`. La simulation est refaite et figée avec la proposition |
| `POST /decide` | `{id, action: accept, reject ou lift, expectedVersion, reason?}` ; réponse `sentExternally: false` |

Brouillon : `dateFrom`, `dateTo` (92 nuits au plus), `weekdays`, `roomTypeId`, `ratePlanId`, `channel`, `minStayArrival`, `minStayThrough` (2 à 60), `maxStay` (1 à 365), `closedToArrival`, `closedToDeparture`, `stopSell`.

Erreurs : 400, 403, 404, 409 `VERSION_CONFLICT`, 413, 422 (dont croisement avec une restriction acceptée, contradiction minimum / maximum), 503 `MIGRATION_REQUIRED`.

Le conflit de version est levé en `P0001` : avec PostgREST 13.0.7, une erreur `40001` levée par une fonction est rejouée sans fin et la requête ne répond jamais.
