# Prévision de demande, 1 à 365 jours

Version `demand_v1_backtested_ensemble`. Statut : **modèle implémenté, validé sur données synthétiques seulement**. Il n'est pas validé statistiquement.

Code : `_shared/demandForecast.ts` (entrée unique `forecastDemand`), `forecastModels.ts`, `forecastBacktest.ts`, `forecastDrift.ts`. Routes : `docs/api/forecasting.md`.

## Principe

Tout est calculé en part de capacité (chambres vendues / vendables), par nuit, sur des jours entiers sans fuseau. Poids, choix du modèle et fourchettes sont réappris à chaque appel sur l'historique fourni : mêmes entrées, mêmes sorties, aucun état caché.

Origine = aujourd'hui (date de l'hôtel). Seules les nuits antérieures à l'origine et les photos de carnet de nuits déjà réalisées servent à apprendre.

## Modèles

| Modèle | Rôle | Formule (t = nuit, o = origine, h = t − o) |
|---|---|---|
| N-1 même jour | référence | d(t − 364) ; 371 jours si h ≥ 364, sinon N-1 ne serait pas connu |
| Moyenne du même jour | référence | moyenne des 8 derniers mêmes jours de semaine (16 semaines au plus) |
| Carnet + remontée | référence | carnet(t) + moyenne[d(c) − carnet(c, h)] sur les nuits comparables c |
| Carnet × ratio | complexe | carnet(t) × Σd(c) / Σcarnet(c, h) ; ratio plafonné à 5 ; s'abstient si le carnet comparable est sous 5 % |
| Lissage saisonnier | complexe | profil annuel(t) × croissance × indice du jour de semaine |
| Combinaison pondérée | complexe | Σ poids × modèle, poids ∝ 1/EQM² mesurée sur le même délai |

- Nuits comparables c : 10 derniers mêmes jours réalisés, plus la même saison N-1 (± 3 semaines). Entre deux photos, la remontée est interpolée.
- Profil annuel : moyenne sur 21 jours centrée 364 jours avant (60 %) et 728 jours avant (40 %).
- Lissage : niveau α = 0,15 ; croissance annuelle α = 0,04 bornée à [0,5 ; 2] et amortie de moitié tous les 180 jours ; jour de semaine γ = 0,05. Constantes fixées a priori, non ajustées sur les hôtels synthétiques.

**Nuit complète.** La demande est censurée. Elle est estimée par l'espérance d'une loi normale au-dessus du plafond, E[X | X ≥ 1], de moyenne et d'écart type des nuits comparables antérieures, bornée à 1,5 fois la capacité. `unconstrained` peut dépasser la capacité ; P50 jamais. Un hôtel complet sur un seul type de chambre n'est pas détecté.

**Bornes.** Plancher : carnet attendu après annulations (`expectedRooms`, sinon carnet brut), pour P10, P50 et P90. Plafond : capacité vendable. Le backtest n'applique pas ce plancher, le carnet attendu passé n'étant pas historisé.

**Démarrage à froid.** Moins de 60 nuits : aucune prévision. De 60 à 369 : 90 jours au plus, sans saison annuelle. Toute nuit sans prévision porte un motif.

**ADR et recette.** Les chambres déjà vendues gardent leur prix moyen au carnet. Les autres prennent l'ADR de référence : mêmes jours N-1 (± 3 semaines) × évolution des 56 dernières nuits face à N-1, bornée à [0,8 ; 1,25]. Recette = somme des deux ; ADR = recette / P50.

## Backtest et choix

Délais séparés : 0-7, 8-30, 31-90, 91-180, 181-365 jours. Deux ans de nuits cibles au plus, jusqu'à 5 délais testés par tranche. Le carnet à l'origine vient de `hotel_historical_demand_snapshots` ; `loadDemandForecast` en lit 400 jours. Tous les modèles d'une tranche sont comparés sur les mêmes paires (origine, nuit).

À chaque origine, les poids, le modèle et la fourchette ne dépendent que des nuits déjà réalisées. La ligne **« conditions réelles »** mesure cette procédure complète : c'est le chiffre à retenir. L'erreur du modèle retenu est plus flatteuse, car il est choisi après coup sur les mêmes nuits.

Un modèle complexe n'est retenu que s'il réduit l'erreur d'au moins 1 % face à la meilleure référence. Sous 30 nuits distinctes : « non concluant », méthode de référence par défaut et fourchette marquée `samples`.

**Fourchette P10-P90.** Quantiles 10 % et 90 % des erreurs passées du modèle, élargis quand les fourchettes déjà vérifiées ont couvert moins de 80 % des nuits. La couverture affichée est mesurée sur des nuits postérieures à l'apprentissage.

Métriques : MAE et RMSE en chambres ; WAPE = Σ|écart| / Σréalisé ; biais signé (positif = trop haut).

## Résultats sur les 5 hôtels synthétiques

Mesurés le 29/12/2026, 1 095 nuits d'historique, graine 42. **Ces chiffres prouvent que le code fonctionne, pas que la prévision est juste** : le générateur est régulier d'une année à l'autre, ce qui avantage les modèles saisonniers.

| Hôtel | Délai | Modèle retenu | WAPE % | Meilleure référence % | WAPE conditions réelles % | Biais % | MAE / RMSE | Couverture % | WAPE recette % | Nuits / paires |
|---|---|---|---|---|---|---|---|---|---|---|
| urbain | 0-7 | Carnet × ratio | 3,2 | 3,4 (Carnet + remontée) | 3,3 | 0,3 | 1,1 / 1,5 | 78,4 | 4,9 | 365 / 1088 |
| urbain | 8-30 | Combinaison | 8,4 | 8,9 (Carnet + remontée) | 8,5 | 1,4 | 3,0 / 3,8 | 81,2 | 9,4 | 351 / 1032 |
| urbain | 31-90 | Combinaison | 11,2 | 11,8 (Carnet + remontée) | 12,0 | 0,8 | 4,2 / 5,3 | 78,8 | 12,6 | 323 / 913 |
| urbain | 91-180 | Lissage saisonnier | 11,3 | 14,9 (Moyenne du même jour) | 12,2 | -0,9 | 4,2 / 5,2 | 78,1 | 12,6 | 615 / 1755 |
| urbain | 181-365 | Lissage saisonnier | 11,9 | 13,7 (Moyenne du même jour) | 14,1 | -2,6 | 4,8 / 6,0 | 74,8 | 14,6 | 520 / 2165 |
| saisonnier | 0-7 | Carnet × ratio | 1,8 | 1,9 (Carnet + remontée) | 1,8 | 0,1 | 0,6 / 0,9 | 80,4 | 4,3 | 365 / 1088 |
| saisonnier | 8-30 | Carnet × ratio | 7,1 | 7,5 (Carnet + remontée) | 7,4 | 0,5 | 2,5 / 3,4 | 77,1 | 8,5 | 351 / 1032 |
| saisonnier | 31-90 | Lissage saisonnier | 12,6 | 15,7 (N-1) | 16,3 | -10,4 | 5,9 / 7,6 | 81,1 | 15,5 | 323 / 913 |
| saisonnier | 91-180 | Lissage saisonnier | 13,4 | 16,0 (N-1) | 14,0 | -4,1 | 4,7 / 6,0 | 81,2 | 13,6 | 615 / 1755 |
| saisonnier | 181-365 | Lissage saisonnier | 13,9 | 16,9 (N-1) | 15,8 | -4,5 | 5,0 / 6,4 | 73,5 | 15,5 | 520 / 2165 |
| affaires | 0-7 | Carnet + remontée | 3,3 | 3,3 (Carnet + remontée) | 3,3 | 0,3 | 2,0 / 2,9 | 81,2 | 5,2 | 365 / 1088 |
| affaires | 8-30 | Combinaison | 8,8 | 11,3 (N-1) | 9,5 | -1,4 | 5,9 / 7,5 | 74,3 | 10,6 | 351 / 1032 |
| affaires | 31-90 | Lissage saisonnier | 9,3 | 11,5 (N-1) | 10,9 | -4,6 | 6,7 / 8,5 | 75,9 | 11,8 | 323 / 913 |
| affaires | 91-180 | Lissage saisonnier | 9,0 | 12,2 (N-1) | 9,9 | -1,8 | 6,0 / 7,9 | 80,5 | 10,5 | 615 / 1755 |
| affaires | 181-365 | Lissage saisonnier | 8,9 | 11,9 (N-1) | 10,7 | -3,1 | 6,6 / 8,5 | 76,2 | 11,5 | 520 / 2165 |
| residence | 0-7 | Carnet + remontée | 0,9 | 0,9 (Carnet + remontée) | 0,9 | -0,0 | 0,5 / 0,7 | 79,9 | 3,8 | 365 / 1088 |
| residence | 8-30 | Combinaison | 5,5 | 5,8 (Carnet + remontée) | 5,6 | -0,2 | 2,9 / 3,8 | 78,5 | 7,3 | 351 / 1032 |
| residence | 31-90 | Combinaison | 9,7 | 11,6 (N-1) | 10,5 | -5,2 | 5,5 / 7,1 | 69,9 | 11,6 | 323 / 913 |
| residence | 91-180 | Lissage saisonnier | 11,3 | 13,0 (N-1) | 12,2 | -2,7 | 6,2 / 7,9 | 77,6 | 13,1 | 615 / 1755 |
| residence | 181-365 | Lissage saisonnier | 11,2 | 12,5 (N-1) | 12,4 | -3,6 | 6,2 / 7,9 | 61,0 | 13,1 | 520 / 2165 |
| groupe_annexe | 0-7 | Carnet × ratio | 5,2 | 5,5 (Carnet + remontée) | 5,3 | -0,3 | 1,2 / 1,7 | 79,6 | 6,3 | 365 / 1088 |
| groupe_annexe | 8-30 | Combinaison | 11,9 | 12,5 (Carnet + remontée) | 12,1 | -0,9 | 2,9 / 3,6 | 79,4 | 13,2 | 351 / 1032 |
| groupe_annexe | 31-90 | Lissage saisonnier | 14,6 | 16,1 (Carnet + remontée) | 16,1 | -5,5 | 3,9 / 4,8 | 79,6 | 17,1 | 323 / 788 |
| groupe_annexe | 91-180 | Lissage saisonnier | 14,9 | 18,5 (Moyenne du même jour) | 16,2 | -0,7 | 3,8 / 4,7 | 79,6 | 16,9 | 615 / 1755 |
| groupe_annexe | 181-365 | Lissage saisonnier | 14,9 | 17,5 (Moyenne du même jour) | 17,1 | -3,0 | 4,0 / 4,9 | 70,8 | 17,9 | 520 / 2165 |

Lecture : les modèles complexes battent la meilleure référence dans la plupart des tranches après coup. En conditions réelles, l'écart se réduit et s'inverse dans 3 tranches sur 25 : urbain 31-90 (12,0 contre 11,8), urbain 181-365 (14,1 contre 13,7) et saisonnier 31-90 (16,3 contre 15,7). La couverture est proche de 80 % à court terme et trop faible à long terme (61 % au pire, résidence) : les fourchettes à plus de 180 jours sont trop étroites. La recette est évaluée sans le prix des chambres déjà vendues.

**Temps de calcul** (Deno, poste partagé) : 20 à 50 ms pour l'apprentissage complet et 366 nuits, y compris avec 91 délais de photo par nuit. Appel API complet sur le banc, lectures comprises : 1,0 à 2,3 s.

## Dérive

Prévisions émises des 30 derniers jours face au réalisé, par délai, version en service seulement. Dérive si WAPE > 1,5 × WAPE « conditions réelles » du dernier backtest enregistré, avec 20 nuits au moins ; sinon « effectif insuffisant ». Une période réellement différente (fêtes, travaux) peut aussi déclencher l'alerte : elle demande un examen, pas une correction automatique.

## Limites

- Événements, vacances et jours fériés mobiles (Pâques, Ascension) ignorés : le décalage de 364 jours ne les réaligne pas.
- Pas d'effet du prix de l'hôtel ni de la concurrence ; pas de segment ni de type de chambre.
- Photos de carnet au-delà de 90 jours absentes en général : le carnet n'y sert que de plancher.
- La photo J-0 a une heure inconnue : elle n'est pas utilisée. Le jour même, la remontée est celle de J-1.
- Plusieurs paires portent sur la même nuit : l'effectif réel est le nombre de nuits, pas de paires.
- Les bornes P10 et P90 de plusieurs nuits ne s'additionnent pas ; aucune fourchette mensuelle n'est donnée.

## Pour une validation statistique

1. Données réelles d'un hôtel : 2 ans de réalisé au moins et photos de carnet quotidiennes sur 12 mois.
2. Protocole écrit avant mesure : délais, métrique, seuil de gain, période.
3. Prévisions émises chaque jour puis comparées au réalisé, sans recalcul : 30 nuits au moins par délai, une année entière pour 181-365.
4. Gain face à la meilleure référence avec intervalle de confiance par blocs de semaines ; couverture entre 75 et 85 %.
