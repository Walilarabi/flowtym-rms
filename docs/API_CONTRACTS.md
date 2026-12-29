# Contrats d'API des modules

Base : `POST|GET {SUPABASE_URL}/functions/v1/revenue-api`. Authentification : jeton utilisateur Supabase. Toute lecture et écriture passe par le client de l'utilisateur, donc par la RLS.

## Règles communes

1. Routes : `/hotels/{id}/{module}/…` (un hôtel) et `/org/{module}/…` (organisation). Un module, un préfixe, un fichier dans `supabase/functions/revenue-api/_modules/`. L'API d'intégration `/v1/…` reste décrite dans `API_REFERENCE.md`.
2. Réponse : `{ "ok": true, … }` ou `{ "ok": false, "error": "phrase lisible", "details": { "code": "…" } }`. Codes : 400 entrée invalide, 403 rôle ou MFA (`MFA_REQUIRED`), 404, 409 conflit de version, 413 période trop grande, 422 règle métier, 503 `MIGRATION_REQUIRED`.
3. Donnée absente = `null` + un motif (`unavailable: [{ field, reason }]`). Jamais 0, jamais une valeur d'exemple.
4. Chaque bloc de chiffres porte `source`, `asOf` (fraîcheur) et la nature : `observed`, `computed`, `forecast`, `hypothesis`, `recommendation`, `decision`, `published`.
5. Écriture : idempotente ou protégée par `version` attendue ; journal d'audit dans la même transaction (RPC `security invoker` quand plusieurs tables changent).
6. Dates civiles dans le fuseau de l'hôtel (`hotelToday`). Montants en unité monétaire de l'hôtel, hors taxes sauf mention.
7. Lectures de volume : `readAllPages` (PostgREST tronque à 1 000 lignes sans le dire) avec plafond explicite et 413 au-delà.
8. Les calculs vivent dans `_shared/*.ts`, purs et testés sans base ; le module ne fait que lire, appeler, écrire.

## Modules

Chaque section est tenue par le module concerné (fichier `docs/api/<module>.md`).
