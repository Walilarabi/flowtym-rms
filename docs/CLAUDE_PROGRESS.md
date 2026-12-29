# Journal de progression : FLOWTYM RMS

Fichier de reprise. Le lire en premier, le mettre à jour après chaque étape.

- **Date** : 29/12/2026
- **Branche** : `claude/flowtym-rms-complete`, créée depuis `feat/flowtym-rms-next-generation` (9883243)
- **Dernier commit de code vérifié** : f2e14da ; la documentation suit
- **Objectif** : RMS complet pour indépendants, groupes, résidences et aparthôtels, selon le cahier des charges du 29/12/2026
- **Rien n'est appliqué à une base réelle, rien n'est déployé, rien n'est fusionné dans `main`.**

## Architecture

`ARCHITECTURE.md`. En une ligne : interface React, Edge Function `revenue-api` avec le jeton de l'utilisateur, PostgreSQL avec RLS.

## Fait

| Étape | Preuve |
|---|---|
| Audit de reprise | `AUDIT.md` |
| Banc d'essai, cinq hôtels synthétiques | `scripts/dev/harness/README.md` |
| 17 modules d'API et leurs écrans | `PROJECT_STATUS.md`, `api/` |
| 16 migrations additives | `DATABASE.md`, `DEPLOYMENT.md` |
| Tri des réservations douteuses dans toute la demande | `BOOKING_SCREENING.md` |
| Correction du garde-fou qui bloquait tout mouvement (`pricing_v3_8`) | fin de `RECOMMENDATION_ENGINE.md` |
| Recette des 26 écrans | `TEST_RESULTS.md`, `screenshots/` |

## En cours

Rien n'est à moitié écrit. La suite dépend des autorisations de `REQUIRED_ACCESS.md`.

## Reste à faire

Sans autorisation : vitesse du portefeuille au-delà de 5 hôtels, blocage des modules selon l'offre, retrait des écrans en double, prévision par segment et typologie, masquage des noms dans l'assistant.

Avec autorisation : voir `ROADMAP.md`.

## Tests

723 tests sur 723, 21 suites SQL, contrôle des types, construction : réussis. Détail et réserves : `TEST_RESULTS.md`.

## Anomalies et blocages

`KNOWN_ISSUES.md`, `INTEGRATION_STATUS.md`.

## Décisions techniques

- Les stratégies paramètrent `pricingEngine.ts` ; aucun moteur concurrent.
- `qa/rms-central-hotel-registry` n'est pas fusionnée : son verrou bloquerait les hôtels et tables ajoutés ensuite.
- L'indice de demande du marché se lit par rapport aux nuits voisines, pas dans l'absolu.
- Aucune baisse sous la médiane des concurrents par défaut.
- L'assistant répond par règles et en lecture seule. Pas d'orchestrateur d'IA concurrent de FLOWTYM AI.

## Prochaine action exacte

Obtenir la décision sur la préproduction, puis suivre `PREPRODUCTION.md` depuis le point 1. En attendant : mesurer le portefeuille avec 50 hôtels synthétiques et regrouper ses lectures.
