# API `compset`

Préfixe : `/hotels/{hotelId}/compset/`. Lecture : accès à l'hôtel. Écriture : revenue manager ou administrateur. Un hôtel d'une autre organisation répond « introuvable ».

## Lectures

| Route | Paramètres | Réponse |
|---|---|---|
| `GET analysis` | `from`, `days` (1 à 92, défaut 30), `groupId`, `roomTypeId`, `los`, `guests`, `channel`, `plan`, `changePct` (défaut 3) | `group`, `members`, `criteria`, `days[]`, `changes[]`, `positioning[]` (30, 60, 90), `quality`, `sources`, `unavailable[]` |
| `GET history` | `date`, mêmes critères | `series` par concurrent, `own[]` |
| `GET parity` | `from`, `to` (92 nuits au plus), `los`, `guests` | `nights[]`, `tolerancePct`, `unavailable[]` |
| `GET settings` | — | `groups`, `competitors` avec correspondances et libellés relevés, `roomTypes`, `channels`, `defaults`, `unmatchedNames`, `audit` |

`channel=all` ou `plan=all` retire le critère. Une valeur inconnue vaut `null` ; son motif est dans `unavailable` ou dans la nuit.

## Écritures

| Route | Corps |
|---|---|
| `POST groups` | `{id?, version?, name, kind: primary\|secondary\|custom, description?, isActive?, members: [{competitorId, weight, activeFrom, activeTo}]}` |
| `POST competitors` | `{name, stars?, roomCount?, distanceMeters?}` |
| `POST mappings` | `{competitorId, expectedUpdatedAt, mappings: [{label, roomTypeId, quality: comparable\|approximate\|not_comparable}]}` |
| `POST own-rates` | `{observedAt?, rows: [{stayDate, channel, direct, status: available\|sold_out\|closed, rate?, los?, guests?, conditions?}]}` (1 à 100) |

`id` et `version` vont ensemble : sans eux, le groupe est créé. Les relevés concurrents saisis passent par la saisie manuelle existante (`ingest_normalized_rows`) et restent annulables.

## Erreurs

| Statut | Cas |
|---|---|
| 400 | Période, paramètre ou corps invalide |
| 403 | Droits insuffisants |
| 404 | Groupe ou catégorie introuvable |
| 409 | `VERSION_CONFLICT`, nom en double, second groupe principal actif, relevé en double |
| 413 | Plus de 60 000 relevés : réduire la période |
| 422 | Valeur refusée |
