# Groupes et déplacement

Question traitée : que rapporte un groupe une fois déduits les clients individuels qu'il empêche de loger ? L'analyse propose, une personne décide. Rien n'est envoyé au client ni au PMS.

Calcul : `supabase/functions/revenue-api/_shared/groupDisplacement.ts` (pur). Routes : [api/groups.md](api/groups.md). Écran : « Groupes & déplacement ».

## Calcul, nuit par nuit

| Grandeur | Définition |
|---|---|
| Demande centrale | P50 non contraint de la prévision, réservations déjà prises comprises |
| Demande haute (prudent) | Centrale + (P90 − P50). Si le P90 est bloqué à la capacité, l'écart retenu est au moins P50 − P10 |
| Places disponibles | Capacité − autres groupes confirmés hors PMS ; en cas prudent, aussi − les groupes en option |
| Chambres déplacées | min(demande, disponibles) − min(demande, disponibles − chambres du groupe) |
| Valeur d'une chambre déplacée | ADR prévu × (1 − distribution) − coût variable + marge annexe, jamais négative |
| Contribution du groupe | nuitées payantes × tarif × (1 − commission) − nuitées × coût variable + marges restauration et séminaire |
| Coût d'opportunité | Σ chambres déplacées × valeur |
| Tarif minimal | (coût d'opportunité + coûts variables − marges annexes) ÷ (nuitées payantes × (1 − commission)) |
| Seuil de rentabilité | Même formule sans coût d'opportunité |

Exemple : 80 nuitées à 95 €, commission 8 %, coût variable 14 €, restauration 3 000 € à 35 % : 7 600 − 608 − 1 120 + 1 050 = 6 922 €. Avec 4 029 € de coût d'opportunité, il reste 2 893 €.

## Proposition

1. Une nuit où le bloc dépasse les chambres libres : **refuser**, avec le maximum logeable.
2. Capacité, carnet, prévision ou prix prévu inconnu sur une nuit : **calcul impossible**, avec la raison.
3. Tarif au moins égal au minimum en demande haute : **accepter**.
4. Tarif inférieur au minimum central de plus de l'écart négociable (25 % par défaut, modifiable par dossier) : **refuser**.
5. Sinon : **renégocier**, avec un tarif cible arrondi à l'unité supérieure.

Une donnée non saisie n'est jamais remplacée par une moyenne. Elle est comptée à zéro et listée dans « Données manquantes ». La distribution des individuels vient du dossier, sinon du paramètre de l'hôtel, sinon du coût mesuré.

## Dossier, versions, décision

- Modifier la saisie crée une nouvelle version et annule la décision en vigueur. Changer le statut ne rend pas l'analyse caduque.
- Une décision se rattache à l'analyse de la version courante et exige un motif. « Confirmer » exige une décision « Accepter ».
- Deux personnes qui modifient le même dossier : la seconde reçoit un conflit (409), rien n'est écrasé.
- `hotel_group_analyses` et `hotel_group_events` sont en ajout seul.
- Un bloc marqué « déjà saisi dans le PMS » fait partie du carnet : il n'est ni analysé ni déduit une seconde fois.

## Limites

- Les individuels sont valorisés à l'ADR prévu. Les dernières chambres se vendent souvent plus cher : le coût réel peut être supérieur.
- Pas de taux de rendu du bloc (attrition), pas d'effet sur les nuits voisines du séjour.
- Par typologie, l'écran signale un dépassement, mais le déplacement se calcule à l'échelle de l'hôtel.
- La qualité du résultat est celle de la prévision de demande.
