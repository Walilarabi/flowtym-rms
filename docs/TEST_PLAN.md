# Plan de test

| Niveau | Commande | Couvre |
|---|---|---|
| Calculs et règles métier | `npm test` | Moteur, prévision, indicateurs, groupes, budgets, années bissextiles, changement d'heure, devises, taxes |
| Types | `npm run lint`, `deno check supabase/functions/revenue-api/index.ts` | Interface et API |
| Base et droits | `supabase/tests/local/run_sql_tests.sh` | Migrations dans l'ordre, RLS, isolement entre hôtels, MFA, journaux |
| Écrans | `node scripts/dev/harness/acceptance.mjs <desktop\|tablet\|mobile> <light\|dark> <dossier>` | 26 écrans : débordement, chargement, erreurs de console |
| Construction | `npm run build` | Livrable |

Banc : `scripts/dev/harness/README.md`. Cinq hôtels synthétiques : urbain, saisonnier, affaires, résidence, annexe de groupe.

Relancer la recette à deux navigateurs à la fois au plus : au-delà, les deux écrans les plus lourds dépassent le délai sur une petite machine.

## Règles

- Un test qui passe parce que rien ne se passe ne prouve rien. Le défaut de `pricing_v3_5` a échappé à un test de prudence ; tout garde-fou doit aussi avoir un test qui montre que le moteur bouge encore.
- Un critère de rejet se fixe avant l'essai.
- Jamais de donnée réelle dans le dépôt.

## Reste à faire

Charge avec 50 hôtels, essai de restauration, test d'intrusion, lecteur d'écran, préproduction, fournisseurs réels.
