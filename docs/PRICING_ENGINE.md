# Stratégies tarifaires et effet estimé

Complète `RECOMMENDATION_ENGINE.md` (signaux, score, garde-fous de l'hôtel). Routes : `api/strategies.md`.
Code : `_shared/pricingStrategy.ts` (stratégies), `_shared/priceImpact.ts` (effet), `_shared/pricingEngine.ts` (moteur unique).

## 1. Une stratégie n'est pas un second moteur

`generateRoomTypeRecommendations(entrée, configuration, plan de stratégies | null)`.

- Sans stratégie sur la cellule : même calcul, même résultat, version `pricing_v3_8_room_type`.
- Avec stratégie : version `pricing_v3_8_strategy`, et la preuve contient `strategy` (identifiant, version, raison du choix, prix étudiés).

Ordre, par nuit et typologie :

1. Garde-fous : le plancher le plus haut, le plafond le plus bas et la variation la plus petite entre hôtel et stratégie. Une stratégie ne peut donc que resserrer.
2. Signaux et score du moteur, inchangés. L'amplitude de la stratégie multiplie les mouvements paramétrés, dans la limite de variation.
3. Objectif : seulement si le moteur dispose de données suffisantes. Un maintien imposé par les données n'est jamais déplacé.
4. Arrondi, revérifié à l'intérieur des bornes.
5. Hiérarchie entre typologies, en dernier.

Tarif actuel hors des bornes de la stratégie : cellule ignorée, raison `current_rate_outside_strategy_bounds`.

## 2. Modèles

| Modèle | Objectif | Particularité |
|---|---|---|
| Revenu maximal | hébergement + dépenses annexes mesurées | identique au RevPAR si les dépenses annexes sont inconnues |
| RevPAR | revenu hébergement | capacité fixe : équivaut au revenu de la nuit |
| Revenu net | hébergement moins commission | commission en % uniforme : donne le **même prix** que RevPAR ; diffère dans les montants affichés |
| Occupation | chambres vendues | tarif minimal obligatoire |
| Rentabilité | revenu net moins coût variable | refusé sans coût variable saisi |
| Prudent | suit le moteur | amplitude × 0,5, variation 5 % au plus |
| Équilibré | suit le moteur | mêmes prix que le moteur seul, avec suivi de version |
| Dynamique | suit le moteur | amplitude × 1,5, dans la limite de l'hôtel |
| Personnalisé | au choix | tous les réglages |

## 3. Choix du prix

Échelle de prix autour de la proposition du moteur (± 10 % par pas de 2,5 % par défaut). Les prix hors bornes ou contraires au sens demandé par le moteur sont exclus ; pas de baisse sous un marché déjà plus cher.

- **Sans regret** (défaut) : un prix qui fait moins bien que le moteur dans **un seul** des trois scénarios de sensibilité est écarté. Parmi les autres, le meilleur scénario central gagne ; à égalité, le plus proche du moteur (pour l'occupation, d'abord le meilleur revenu).
- **Scénario central** : seul le scénario central compte.

Conséquence à connaître : avec l'hypothèse −0,6 / −1,2 / −2, une baisse perd du revenu si la clientèle est peu sensible, une hausse en perd si elle est très sensible. Les objectifs de revenu ne s'écartent donc du moteur que sur les nuits où la demande dépasse les chambres restantes. Une sensibilité mesurée, plus étroite, permet davantage d'écarts.

Demande restante inférieure à 0,5 chambre pour la typologie : aucun écart au moteur, faute de gain estimable. C'est la seule exception à la règle « plus de demande ne baisse jamais le prix ».

## 4. Effet estimé (hypothèse, jamais une mesure)

    demande(prix) = demande restante × (prix / tarif actuel) ^ élasticité
    chambres      = min(chambres vendables, demande)
    revenu        = chambres × prix ; net = revenu × (1 − commission)
    contribution  = net − chambres × coût variable

Sorties : central, et bornes prises sur les 9 combinaisons demande (basse, centrale, haute) × élasticité.

- Élasticité : règle de calibration `price_elasticity` active, sinon hypothèse saisie, sinon −0,6 / −1,2 / −2 (non mesuré).
- Commission : saisie, sinon mesurée sur 12 mois, sinon paramètres de l'hôtel, sinon inconnue.
- Une valeur inconnue rend l'indicateur indisponible ; elle ne vaut jamais 0.

## 5. Affectations

Portée : hôtel, dates, jours, typologie. En cas de croisement : priorité la plus haute, puis la plus précise (typologie, dates, jours), puis la période la plus courte, puis la plus récente. Deux affectations que seule la date de création départage sont signalées.

## 6. Limites

- La demande restante d'une typologie est répartie au prorata des chambres libres : il n'existe pas de prévision par typologie.
- Pas de report entre typologies, nuits ou plans tarifaires ; pas de réaction des concurrents.
- Les bornes d'une période additionnent tous les cas défavorables, puis tous les favorables : elles sont plus larges que l'incertitude réelle.
- « Prudent jamais plus agressif que dynamique » est vérifié avant la garde de hiérarchie des typologies, qui peut maintenir l'un et pas l'autre.
- Validé sur données synthétiques uniquement.
