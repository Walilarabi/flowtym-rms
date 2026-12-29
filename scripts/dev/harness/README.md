# Banc d'essai local

Application complète sur un poste, sans aucun projet Supabase : PostgreSQL, PostgREST, Edge Function (Deno), passerelle d'authentification et interface. Données **synthétiques** : cinq hôtels (urbain, saisonnier, affaires, résidence, annexe de groupe) et un hôtel d'une autre organisation pour vérifier l'isolation.

Prérequis : PostgreSQL 16 local avec un rôle superutilisateur (`PGUSER`/`PGPASSWORD`, par défaut `rmsdev`), PostgREST 13 (`POSTGREST=/chemin`), Deno 2 (`DENO=/chemin`), `npm install`.

```bash
scripts/dev/harness/up.sh 0          # interface http://127.0.0.1:3200, API http://127.0.0.1:5400
KEEP_DB=1 scripts/dev/harness/up.sh 0   # redémarre sans recréer la base
scripts/dev/harness/api.sh 0 rm GET /hotels
MFA=1 scripts/dev/harness/api.sh 0 admin POST /hotels/<id>/... '{}'
scripts/dev/harness/down.sh 0
```

L'argument est un décalage de ports et de base (`flowtym_dev_<n>`) : plusieurs bancs tournent côte à côte. Comptes : `rm`, `admin`, `gm`, `lecteur`, `super`, `rm-b` `@synthetique.test`, tout mot de passe ; le mot de passe `mfa` simule une session à double authentification. Hôtels : `00000000-0000-4000-8000-000000000100` à `…104`, autre organisation `…150`.

Second facteur simulé : l'enrôlement et la vérification suivent les chemins de Supabase Auth, le seul code accepté est `123456`, et les facteurs sont oubliés au redémarrage de la passerelle.

Limites : la passerelle imite Supabase Auth (pas de limite de débit, pas d'e-mail, pas de vraie MFA) ; elle ne remplace pas une recette sur un projet Supabase de préproduction.
