# API du centre de commande

Préfixe `/hotels/{id}/command-center/`. Lecture seule (`GET`), tout membre ayant accès à l'hôtel. Aucune table propre, aucun envoi vers l'extérieur. Définitions des indicateurs : [KPI_DEFINITIONS.md](../KPI_DEFINITIONS.md).

Code : `_modules/commandCenter.ts` (routes), `_modules/lib/commandData.ts` (lectures), `_shared/commandCenter.ts` (période, position, comparaisons), `commandCenterBook.ts` (réservations, répartition), `commandCenterActions.ts` (priorités), `commandCenterKpis.ts` (définitions).

## Paramètres communs à `overview` et `detail`

| Paramètre | Valeurs |
|---|---|
| `horizon` | `today`, `tomorrow`, `d7`, `d14`, `d30` (défaut), `d60`, `d90`, `month`, `quarter`, `year`, `custom` |
| `from`, `to` | obligatoires avec `custom` ; 366 nuits au plus, fin à 365 jours au plus |
| `roomTypeId`, `segment`, `channel` | filtres facultatifs, cumulables ; « Non renseigné » vise les réservations sans segment ou sans canal |

Mois, trimestre et année sont civils, nuits passées comprises. Les autres horizons partent d'aujourd'hui, dans le fuseau de l'hôtel.

Chaque indicateur a la forme `{ value, nature, asOf, reason, note }`. `value: null` porte toujours un `reason`. `nature` : `observed`, `computed`, `forecast` ou `hypothesis`.

## Routes

| Route | Contenu |
|---|---|
| `overview` | `position`, `landing`, `comparison`, `kpis`, `nights[]`, `unavailable[]`. Paramètres en plus : `compare` = `pace` (défaut), `last_year`, `budget`, `forecast` ; `stage=position` répond sans calculer la prévision (`landing: null`, `comparison.pending`) |
| `detail` | listes des filtres, remontée en CA à 1, 7 et 30 jours, revenu net, comportement, répartition par segment et par canal |
| `landing` | mois en cours et suivant : atterrissage, fourchette, budget, N-1, écarts. Mêmes lectures et mêmes fonctions que `budgets/landing` |
| `priorities` | huit actions au plus, classées ; `total` avant coupe ; `evaluatedAt` de la dernière évaluation des alertes |
| `freshness` | export PMS, historique, compset, budget : date, âge, état `fresh`, `stale` ou `missing`, écran où corriger. Seuils : ceux des alertes de l'hôtel |
| `nightly` | position nuit par nuit (`from`, `to`), utilisée par d'autres écrans |
| `forecast` | prévision nuit par nuit (`from`, `to`) |

Erreurs : `400` paramètre invalide, `404` typologie étrangère à l'hôtel, `413` lecture tronquée (jamais de total partiel), `500` lecture impossible.

## Chargement de l'écran

1. `overview?stage=position`, `overview` complet et `freshness` partent ensemble ; le premier donne la position sans attendre la prévision.
2. Dès le premier affichage : `priorities`, `landing`, `detail`, calendrier du mois (`overview` en `custom`).
3. Pour un compte qui peut gérer les alertes : `POST alerts/evaluate` avec `ifOlderThanMinutes: 15`, puis relecture des priorités.

L'horizon et la comparaison sont retenus dans le navigateur ; les filtres et les dates personnalisées ne le sont pas.

## Limites

- La remontée d'une nuit exige un export PMS observé à la date de comparaison, à 48 heures près.
- L'écart N-1 de la période compare les mêmes jours de semaine (364 jours) ; celui de « Fin de mois » compare le mois civil. Les deux chiffres diffèrent donc de quelques nuitées sur un même mois.
- L'ouverture d'un écran depuis une priorité n'y sélectionne pas la date : l'application ne transmet que l'onglet.
