# Calendrier tarifaire

Écran « Calendrier tarifaire » (`src/modules/rateCalendar/`), API `rate-calendar` et `rate-plans`, migration `20261229130000_rate_calendar.sql`. L'ancien écran « Planning tarifaire » reste en service sur les mêmes tables.

**Aucun canal n'est connecté.** Rien n'est envoyé au PMS, au channel manager ni aux OTA. L'état le plus avancé est « prêt à publier (simulation) ».

## Vues
Jour, semaine, mois (par défaut), année. Couleur des cases : tarif, occupation, prévision, écart à la recommandation, écart au compset.

| Donnée | Définition |
|---|---|
| Tarif | Saisie Flowtym, sinon dernier tarif observé dans le PMS, sinon calcul du plan dérivé (affichage seul) |
| Recommandation, confiance | Dernière recommandation en attente du moteur |
| Occupation, prévision, variation 7 j | Hôtel entier ; prévision = médiane du modèle de demande |
| Compset | Médiane des derniers tarifs comparables, comparable seulement à la typologie de référence |

Une donnée absente s'affiche « — » avec son motif, jamais 0.

## Modifier un tarif
1. **Simuler** : le serveur calcule les lignes avant / après, les plans dérivés, les blocages et leur motif. Valable 30 minutes, 2 000 lignes au plus.
2. **Appliquer** : la base vérifie l'empreinte, les réglages et la version de chaque cellule. Un écart donne 409 et rien n'est écrit. Les lignes bloquées sont laissées de côté ; les autres s'écrivent en une transaction.
3. **Annuler** : un lot inverse est créé. Refusé si une cellule a changé depuis ou est verrouillée. L'historique n'est jamais effacé. Une décision sur une recommandation reste enregistrée après l'annulation du tarif.

Hypothèse de revenu : (demande finale prévue − carnet) × écart moyen du plan de référence, à volume inchangé. Omise si une donnée manque.

## Verrous et bornes
Contrôlés par un déclencheur sur `hotel_rate_calendar_entries`, donc aussi pour l'ancien planning et toute automatisation.
- Un verrou refuse toute modification, même manuelle et unitaire, jusqu'à sa levée motivée ou son expiration.
- Bornes par hôtel, période et typologie. La plus stricte gagne, bornes générales de l'hôtel comprises. Un tarif hors borne est bloqué, pas ramené à la borne. Une borne nouvelle ne modifie pas les tarifs existants.

## Plans tarifaires
- Dérivation : 5 niveaux au plus, cycles refusés en base. Ordre : variation, arrondi, puis plancher et plafond.
- Écarts de typologie : un niveau, appliqués seulement si l'option est cochée dans le lot.
- Restrictions : non propagées aux plans dérivés.
- Aperçu : BAR → écart de typologie → plan → occupation → suppléments → commission → TVA → net HT. La taxe de séjour est à part et n'entre jamais dans le net.
- TVA, taxe de séjour et commissions sont saisies par l'hôtel. Non saisies, le net HT est « non disponible ».
- Validité, délais de réservation, canaux et séjours par défaut sont enregistrés et contrôlés à la cohérence ; aucun moteur de réservation ne les applique.

## Préparation de publication
Photo des tarifs enregistrés dans Flowtym. Exclusion : hors borne, plan ou typologie inactif, hors validité. À vérifier : PMS non observé ou observé depuis plus de 72 h, recommandation en attente différente. Export CSV et Excel, avec neutralisation des formules.

## Limites
- Devise : deux décimales au plus (JPY : sans décimale).
- Occupation, variation et prévision ne sont pas détaillées par typologie, sauf les ventes de la typologie issues de la photo d'inventaire.
- Au-delà de 2 000 cellules, plans dérivés compris, découper la période.

## Tests
`src/domain/rateCalendar.test.ts`, `ratePlanPricing.test.ts`, `rateCalendarUi.test.ts` ; SQL : `supabase/tests/modules/rate_calendar.sql`.
