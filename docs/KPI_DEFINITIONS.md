# Définitions des indicateurs du centre de commande

Texte affiché à l'écran, tenu dans `_shared/commandCenterKpis.ts` : un test échoue si ce document s'en écarte. Les formules de calcul restent celles de [KPI_DICTIONARY.md](KPI_DICTIONARY.md) (`_shared/kpi.ts`).

## Règles communes

- Période : réalisé des nuits passées, carnet des nuits à venir. « Ce soir » est une nuit à venir.
- Sommes puis ratios. Une seule nuit inconnue rend le total « Indisponible », avec le motif ; un total partiel n'est jamais présenté comme complet.
- Montants hors taxes, en devise de l'hôtel. Une base fiscale ou une devise différente rend le montant inconnu.
- Comparaisons : nuits connues des deux côtés seulement, retirées des deux sinon. Le nombre de nuits comparées est affiché quand il est incomplet.
- Occupation : écart en points, jamais en pourcentage.
- Nature affichée quand le chiffre n'est pas observé : Reconstitué, Prévision, Hypothèse.

## Comparaisons

| Choix | Votre chiffre | Référence |
|---|---|---|
| N-1, même date de réservation | position actuelle | carnet N-1 au même délai (364 jours avant) ; réalisé N-1 pour les nuits passées |
| N-1, même jour de semaine | atterrissage prévu de la période | résultat final des mêmes nuits, 364 jours avant |
| Budget | atterrissage prévu | budget des mois entiers de la période ; jamais réparti par nuit |
| Prévision | position actuelle | prévision centrale (P50) : l'écart est ce qu'il reste à vendre |

Un carnet en cours n'est jamais comparé à un résultat final : c'est pourquoi N-1 final et budget se lisent sur l'atterrissage.

Fourchette d'atterrissage : 80 %, même formule et même corrélation supposée entre nuits (0,5) que [BUDGET_FORECAST.md](BUDGET_FORECAST.md).

## Filtres

- Un filtre fait lire les chiffres dans les réservations de la source de référence, et non dans l'historique journalier.
- Typologie : la capacité est celle de la typologie, l'occupation reste calculable.
- Segment ou canal : pas de capacité propre, donc ni occupation, ni RevPAR, ni chambres restantes.
- Prévision, atterrissage et budget n'existent qu'à l'échelle de l'hôtel.
- N-1 filtré est reconstitué : une réservation compte si elle était faite, et pas encore annulée, 364 jours plus tôt. Accepté seulement si les séjours retrouvés dans l'export redonnent le réalisé importé à 3 % près. Les modifications de dates ou de prix intervenues depuis ne sont pas visibles.

## Canaux et commissions

- Canal direct : le nom contient, comme mot entier, direct, site officiel, site web, site internet, website, brand, walk-in, téléphone, comptoir ou réception. Sans commission saisie, son coût vaut 0.
- Autre canal : commission saisie dans le calendrier tarifaire (plans et réglages de prix), rapprochée par nom ou code. Une commission assise sur le TTC est ramenée au CA hors taxes avec la TVA réglée ; sans TVA, elle est inconnue.
- ADR net = (CA hébergement net − commission) / nuitées, uniquement si la commission de chaque canal concerné est connue.

## Position

### Occupation

- Définition : Part des chambres vendables déjà vendues sur la période : réalisé des nuits passées, carnet des nuits à venir.
- Formule : Nuitées vendues / nuitées vendables × 100
- Source : Historique importé (passé) et réservations du PMS (à venir)
- Indisponible si : Capacité ou carnet inconnus, nuit passée sans réalisé, carnet supérieur à la capacité, filtre par segment ou canal

### Nuitées vendues

- Définition : Chambres vendues, nuit par nuit. Une chambre réservée trois nuits compte trois nuitées. Options et annulations exclues.
- Formule : Somme des chambres vendues de chaque nuit
- Source : Historique importé et réservations du PMS
- Indisponible si : Aucune source PMS complète, ou une nuit passée sans réalisé

### Chambres restantes

- Définition : Nuitées encore vendables sur les nuits à venir, ce soir compris. Les chambres invendues des nuits passées n'y sont pas.
- Formule : Somme de max(0, chambres vendables − chambres au carnet)
- Source : Parc de l'hôtel moins chambres hors service, réservations du PMS
- Indisponible si : Aucune nuit à venir, capacité ou carnet inconnus, filtre par segment ou canal

### Prix moyen (ADR)

- Définition : Chiffre d'affaires hébergement hors taxes par nuitée vendue.
- Formule : CA hébergement net / nuitées vendues
- Source : Historique importé et réservations du PMS
- Indisponible si : Montant non exploitable (base fiscale ou devise) sur une réservation de la période

### RevPAR

- Définition : Chiffre d'affaires hébergement par chambre vendable. Réunit le remplissage et le prix.
- Formule : CA hébergement net / nuitées vendables
- Source : Historique importé et réservations du PMS
- Indisponible si : Mêmes conditions que l'occupation et l'ADR

### CA hébergement

- Définition : Chiffre d'affaires des chambres, hors taxes, hors petit-déjeuner et prestations.
- Formule : Somme du CA de chaque nuit ; un séjour est réparti également entre ses nuits
- Source : Historique importé et réservations du PMS
- Indisponible si : Mêmes conditions que l'ADR

## Rythme de vente

### Remontée 1 jour

- Définition : Nuitées nettes gagnées depuis hier sur les nuits à venir, annulations déduites.
- Formule : Carnet actuel − carnet d'il y a 1 jour
- Source : Deux exports PMS datés
- Indisponible si : Aucun export PMS observé à cette date (48 h de tolérance)

### Remontée 7 jours

- Définition : Nuitées nettes gagnées en 7 jours sur les nuits à venir, annulations déduites.
- Formule : Carnet actuel − carnet d'il y a 7 jours
- Source : Deux exports PMS datés
- Indisponible si : Aucun export PMS observé à cette date (48 h de tolérance)

### Remontée 30 jours

- Définition : Nuitées nettes gagnées en 30 jours sur les nuits à venir, annulations déduites.
- Formule : Carnet actuel − carnet d'il y a 30 jours
- Source : Deux exports PMS datés
- Indisponible si : Aucun export PMS observé à cette date (48 h de tolérance)

### Avance sur N-1

- Définition : Écart entre votre carnet et celui d'il y a 364 jours, au même délai avant l'arrivée. Nuits passées comparées au réalisé.
- Formule : Nuitées au carnet − nuitées N-1 au même délai, sur les nuits connues des deux côtés
- Source : Réservations du PMS et carnets historiques importés
- Indisponible si : Aucun carnet historique au même délai pour ces nuits

## Revenu net et total

### Coût de distribution

- Définition : Commissions et frais des canaux de vente rapportés au CA hébergement.
- Formule : Coût importé des nuits passées + CA réservé × taux de commission
- Source : Historique importé, commissions par canal, sinon taux général de l'hôtel
- Indisponible si : Ni coût importé, ni commissions complètes, ni taux général ; filtre actif sans commission du canal

### RevPAR net

- Définition : RevPAR après coût de distribution : ce que la chambre vendable rapporte réellement.
- Formule : (CA hébergement net − coût de distribution) / nuitées vendables
- Source : Position de la période et coût de distribution
- Indisponible si : RevPAR ou coût de distribution inconnus

### TRevPAR

- Définition : Chiffre d'affaires total de l'hôtel, annexes comprises, par chambre vendable.
- Formule : CA total net / nuitées vendables
- Source : Historique importé
- Indisponible si : Le CA annexe n'est connu que pour les nuits réalisées : indisponible dès qu'une nuit à venir est dans la période, ou sous filtre

### GOPPAR

- Définition : Résultat brut d'exploitation par chambre vendable.
- Formule : (CA total − coûts d'exploitation) / nuitées vendables
- Source : Aucune : FLOWTYM n'importe pas les coûts d'exploitation
- Indisponible si : Toujours, tant que les coûts d'exploitation ne sont pas importés

### Part du direct

- Définition : Part des nuitées vendues sans intermédiaire, d'après le nom du canal dans l'export.
- Formule : Nuitées des canaux directs / nuitées dont le canal est connu × 100
- Source : Réservations du PMS
- Indisponible si : Plus de 5 % des nuitées sans canal, ou filtre par canal actif

## Comportement des réservations

### Délai de réservation

- Définition : Nombre moyen de jours entre la réservation et l'arrivée, pour les séjours de la période.
- Formule : Somme (délai × nuitées) / nuitées
- Source : Réservations du PMS
- Indisponible si : Une réservation active sans date de réservation

### Durée de séjour

- Définition : Nombre moyen de nuits par séjour touchant la période. Le séjour entier est compté.
- Formule : Nuitées des séjours / nombre de séjours
- Source : Réservations du PMS
- Indisponible si : Aucun séjour sur la période

### Taux d'annulation

- Définition : Part des nuitées réservées pour la période qui ont été annulées à ce jour.
- Formule : Nuitées annulées / nuitées réservées avant annulation × 100
- Source : Réservations du PMS
- Indisponible si : Aucune réservation sur la période

### Taux de no-show

- Définition : Part des nuitées attendues et non présentées sur les 90 dernières nuits, quel que soit l'horizon choisi.
- Formule : Nuitées no-show / (nuitées séjournées + no-show) × 100
- Source : Réservations du PMS
- Indisponible si : L'export PMS ne contient aucun statut no-show

## Atterrissage

### Atterrissage du mois

- Définition : CA hébergement attendu à la fin du mois en cours. Même calcul que l'écran Budget & atterrissage.
- Formule : Réalisé des nuits passées + prévision centrale (P50) des nuits à venir
- Source : Historique importé, réservations du PMS et prévision FLOWTYM
- Indisponible si : Une nuit passée sans réalisé, ou une nuit à venir sans prévision

### Écart au budget

- Définition : Atterrissage du mois moins le budget du mois.
- Formule : CA d'atterrissage − CA budgété
- Source : Budget approuvé, sinon objectifs importés
- Indisponible si : Aucun budget pour le mois, ou atterrissage incomplet

### Écart à N-1

- Définition : Atterrissage du mois moins le réalisé du même mois de l'année précédente.
- Formule : CA d'atterrissage − CA réalisé du même mois N-1
- Source : Historique importé
- Indisponible si : Mois N-1 incomplet, ou atterrissage incomplet

## À traiter aujourd'hui

Échelle unique de 0 à 100, celle des alertes : ampleur 50, proximité 30, solidité de la donnée 20. Ordre : score, puis première nuit, puis identifiant. Huit lignes au plus, trois par règle.

| Origine | Condition |
|---|---|
| Alertes | ouvertes ou prises en compte ; en pause et résolues exclues |
| Demande forte, tarif bas | prévision ≥ 80 %, chambres libres, tarif < 95 % de la médiane concurrente |
| Demande faible, tarif élevé | nuit à 45 jours ou moins, prévision < 55 %, tarif > 105 % de la médiane |
| Recommandations | sans décision à l'approche de l'arrivée ou de la fin de validité (seuil des alertes) |
| Groupes | option à lever sous 7 jours, ou dépassée (score 60 au moins) |

Moins de trois concurrents comparables : la médiane est remplacée par celle des tarifs de l'hôtel pour le même type de jour (semaine, ou vendredi et samedi). Une nuit déjà couverte par une alerte de même sens n'est pas répétée. Les occasions sont plafonnées à 74, sous « critique ». Ces seuils sont des hypothèses de départ, non calées sur un hôtel réel.
