# Audit de reprise (29/12/2026)

## Point de départ

| Élément | Constat | Décision |
|---|---|---|
| `feat/flowtym-rms-next-generation` | Lignée la plus aboutie : authentification, RLS, moteur, imports, planning, tests | Base de `claude/flowtym-rms-complete` |
| `main` | Écrans issus de Google AI Studio, serveur sans authentification | Non repris ; les écrans utiles avaient déjà été reconstruits |
| `qa/rms-central-hotel-registry` | Verrouille les hôtels et tables connus à une date donnée | Non fusionnée : bloquerait les hôtels et tables ajoutés ensuite |
| PR #1 à #8, #15 | Étapes antérieures de la même lignée | Conservées telles quelles ; #15 reste NO GO |
| Issues #9 à #14 | Données et inventaire, import, moteur, paramètres, qualité | Traitées en partie ici, voir `PROJECT_STATUS.md` |

## Défauts trouvés dans l'existant et corrigés

| Défaut | Effet | Correction |
|---|---|---|
| Garde-fou du carnet attendu lisant des signaux incomplets | Aucune hausse ni baisse possible dès qu'il s'appliquait | `pricing_v3_8`, test P12 bis |
| Conseils tarifaires figés dans l'analyse du marché, les PDF et les vacances scolaires | Des pourcentages inventés passaient pour des conseils | Retirés |
| Bouton « Activer Yield Automatique » et onglet de collecte sans effet | Fonction annoncée mais inexistante | Retirés ou désactivés avec motif |
| Erreur 40001 rejouée sans fin par PostgREST | Un conflit de version ne répondait jamais | Code P0001, migration `20261229180000` |
| Réservations d'un autre hôtel acceptées par certaines clés étrangères | Mélange possible entre hôtels | Clés composées |
| Mode sombre illisible sur les écrans d'origine, en-tête masqué | Lecture impossible | Corrigé, captures dans `screenshots/` |

Audits antérieurs : `PRODUCT_AUDIT.md`, `SECURITY_AUDIT.md`, `RMS_INTEGRAL_CTO_AUDIT.md`.
