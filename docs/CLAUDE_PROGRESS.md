# Journal de progression : FLOWTYM RMS

Fichier de reprise. Le lire en premier, le mettre à jour après chaque étape.

- **Date** : 29/12/2026
- **Branche** : `claude/flowtym-rms-complete`, créée depuis `feat/flowtym-rms-next-generation` (9883243)
- **Objectif** : RMS complet pour indépendants, groupes, résidences et aparthôtels, selon le cahier des charges du 29/12/2026
- **Rien n'est appliqué à la base réelle, rien n'est déployé, rien n'est fusionné.**

## Architecture en bref

React 19 + Vite → Edge Function `revenue-api` (jeton utilisateur, RLS) → PostgreSQL. Modules : `supabase/functions/revenue-api/_modules/` (routes), `_shared/` (calculs purs), `src/modules/` (écrans). Contrats : `docs/API_CONTRACTS.md`.

## Fait

| Étape | Preuve |
|---|---|
| Reprise de l'existant (branches, PR #1-#8 et #15, base réelle en lecture seule) | `docs/AUDIT.md` |
| Banc d'essai complet avec 5 profils d'hôtels synthétiques | `scripts/dev/harness/README.md` |
| Routage des modules, onglets chargés à la demande, menu groupé avec libellés | `_modules/registry.ts`, `src/modules/registry.tsx` |
| Fondation sécurité : MFA (`require_aal2`), périmètre par hôtel sur les tables du prototype, invariants RLS sur toute table | migration `20261229100000`, `supabase/tests/modules/00_invariants.sql` |
| 4 Skills Revenue Management créées, 9 Skills RMS récupérées | `.claude/skills/` |

## En cours

Développement en parallèle des modules : prévision, stratégies et restrictions, calendrier tarifaire et plans, groupes et budgets et portefeuille, alertes et réunions et automatisation, compset et connecteurs, assistant, administration.

## Prochaine action exacte

Intégrer les branches `wip/*` des modules dans `claude/flowtym-rms-complete`, lancer les suites complètes, puis le centre de commande et la recette visuelle.

## Décisions techniques

- Un module = un préfixe d'API + un fichier de route + un ou plusieurs fichiers de calcul purs + un écran. Aucun moteur concurrent : les stratégies paramètrent `pricingEngine.ts`.
- La branche `qa/rms-central-hotel-registry` n'est **pas** fusionnée : son verrou bloquerait les hôtels ajoutés ensuite et ignorerait les tables créées ensuite. Convergence à décider avec le registre central FLOWTYM.
- Les 24 Skills de `flowtym-ai` (PR #7) sont lisibles mais génériques ; ce dépôt étant public et l'autre privé, elles sont utilisées comme référence, pas recopiées.

## Bloqué ou en attente d'autorisation

Voir `docs/REQUIRED_ACCESS.md`.
