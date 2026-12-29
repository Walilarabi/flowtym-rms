# Automatisation

Routes : `docs/api/automation.md`. Base : `20261229151000_automation.sql`.

**Aucun tarif ne sort de FLOWTYM.** Les exécutions portent sur une table de canal simulé, marquée comme telle en base.

## Modes

| Mode | Effet |
|---|---|
| Observation (défaut) | Calcul et explication. |
| Assistance | Un gestionnaire accepte en une fois des recommandations autorisées par une simulation de moins de 4 heures, avec les mêmes garde-fous. Cela enregistre des décisions RM, rien n'est publié. |
| Autopilote | Désactivé. Aucun code d'écriture vers un PMS ou un channel manager n'existe. |

L'activation de l'autopilote exige, dans la fonction SQL : rôle administrateur ou revenue manager, session aal2, texte exact `ACTIVER <nom de l'hôtel>` et quatre prérequis : canal en écriture, modèle validé, garde-fous complets, aucun arrêt en cours. Un refus pour prérequis manquant est inscrit au journal avec la liste.

- Canal en écriture : `flowtym_private.write_capable_providers()` renvoie une liste vide. Seule une migration peut l'étendre.
- Modèle validé : évaluation de moins de 90 jours, au moins 30 nuits, WAPE de 25 % au maximum, aucun contrôle anti-fuite en échec. **Critères proposés, à confirmer.**

## Garde-fous

`_shared/automationGuardrails.ts` applique 14 règles : arrêt d'urgence, données présentes, fraîcheur, cohérence, bornes, variation par opération, cumul sur 24 h, fréquence, confiance, période verrouillée, date sensible, délai, prix aberrant, volume. Une règle en échec ou une donnée absente bloque.

Le cumul sur 24 h compare le tarif proposé à chaque tarif en place durant la période. Les valeurs par défaut sont des hypothèses.

## Simulation

Contrôle, écriture sur le canal simulé, relecture, rapprochement. Au moindre écart, le lot entier est annulé. Deux incidents peuvent être reproduits. Le retour arrière ne rétablit un tarif que si le canal porte encore celui écrit par l'exécution ; sinon il signale un conflit.

## Arrêt d'urgence

Tout gestionnaire peut arrêter, sans second facteur. Toutes les propositions sont alors bloquées et le mode choisi est conservé. La reprise exige aal2 et un motif.

## Limites

- Les tables simulées sont écrites avec les droits du gestionnaire : elles prouvent le fonctionnement, pas un envoi réel.
- Un gestionnaire peut insérer une évaluation de modèle. Le prérequis de canal, lui, n'est pas falsifiable depuis l'application.
