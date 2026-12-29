# Règles métier : restrictions, surréservation, protection

Code : `_shared/stayRestrictions.ts`, `_shared/overbooking.ts`. Routes : `api/restrictions.md`. Rien n'est transmis à un PMS ni à un canal.

## 1. Restrictions

| Restriction | Lue sur | Effet |
|---|---|---|
| Durée minimale à l'arrivée | date d'arrivée | refuse un séjour plus court qui commence ce jour-là |
| Durée minimale, tout séjour | chaque nuit du séjour | refuse aussi le séjour court qui traverse la nuit |
| Durée maximale | date d'arrivée | refuse un séjour plus long |
| Arrivée fermée | date d'arrivée | aucun effet sur les séjours en cours |
| Départ fermé | date de départ | le jour du départ, pas la dernière nuit |
| Vente fermée | chaque nuit | refuse tout séjour qui contient la nuit |

Portée : dates, jours, typologie, plan, canal ; vide = tous. Toutes les règles applicables se cumulent, la plus stricte l'emporte.

**Vie d'une restriction** : proposée, puis acceptée ou rejetée ; acceptée, puis levée. Le contenu est figé après décision. Le journal est inaltérable.

**Enregistrement** : à l'acceptation, elle s'écrit dans le calendrier tarifaire (`hotel_rate_calendar_entries`). Une règle par canal ou « tout séjour » n'y est pas représentable : elle reste une règle du module, que le calendrier et le planning n'affichent pas. Deux restrictions acceptées au calendrier ne peuvent pas se croiser sur les mêmes cases. À la levée, une case reprend sa valeur d'avant seulement si elle porte encore celle de la restriction.

## 2. Pression et suggestions

Demande prévue non contrainte / capacité : compression ≥ 95 %, tendue ≥ 85 %, creuse < 60 %. Ce sont des seuils de départ, non calibrés.

- Une ou deux nuits en compression, encore à vendre, voisines d'une nuit plus creuse : durée minimale couvrant cette voisine.
- Restriction acceptée sans nuit tendue sur sa période : levée suggérée.
- Nuit creuse portant une restriction, ou nuit libre qu'aucun séjour ne peut acheter : à revoir.
- Annulations tardives : analyse de `restrictionAdvisor.ts`, inchangée.
- Réexamen : au tiers du délai restant, entre 1 et 14 jours.

## 3. Simulation d'une restriction

Séjours de l'an passé, même jour de semaine (décalage de 364 jours, ± 3 semaines), en moyenne par semaine. Moins de 30 séjours : non concluant.

- Borne basse : aucun séjour refusé n'est remplacé. Borne haute : la demande prévue au-delà de la capacité reprend les nuits libérées, au même prix.
- L'allongement d'un séjour refusé n'est pas mesuré.
- Le plan tarifaire des réservations n'est pas lu : l'effet d'une règle limitée à un plan est majoré, et l'écran le dit.

## 4. Surréservation

Population : chambres encore réservées la veille de l'arrivée, sur 12 mois. Perdues : absences et annulations de la veille ou du jour.

On ajoute une chambre tant que la marge attendue dépasse le coût de délogement attendu (loi binomiale sur la capacité et les chambres ajoutées). Le taux utilisé est la **borne basse de Wilson à 95 %**.

Résultat : 0, avec la raison, si le coût de délogement, le coût variable, la commission ou le prix moyen manque ; si l'effectif est inférieur au minimum (200) ; si la demande prévue ne remplit pas l'hôtel ; ou si le plafond (5 % de la capacité par défaut) fait moins d'une chambre. Les départs perdus sont supposés indépendants : un groupe qui annule en bloc sort de cette hypothèse. Le calcul porte sur tout l'hôtel, pas par typologie.

## 5. Protection de chambres

Règle de Littlewood à deux classes, par jour de semaine : ventes des 7 derniers jours contre ventes plus anciennes, 26 semaines, 12 nuits au moins. On garde des chambres seulement si les ventes tardives rapportent plus, net de commission. L'alerte apparaît à plus de 7 jours de l'arrivée quand les chambres restantes atteignent le seuil ; elle propose de fermer le plan à prix réduit.
