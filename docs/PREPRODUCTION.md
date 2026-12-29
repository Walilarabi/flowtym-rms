# Préproduction

Aucune préproduction n'existe. Conditions pour l'ouvrir : voir `REQUIRED_ACCESS.md`.

1. Créer une base Supabase distincte de toute base contenant un hôtel réel.
2. Appliquer les migrations dans l'ordre (`DEPLOYMENT.md`), puis `scripts/security/live_security_check.sql` : résultat vide attendu.
3. Couper l'inscription libre, activer TOTP et la protection contre les mots de passe compromis.
4. Déployer `revenue-api` avec `verify_jwt` actif, puis l'interface avec l'adresse et la clé publique de cette base.
5. Créer deux organisations et cinq comptes, un par rôle. Charger les hôtels synthétiques.
6. Recette : aucun compte ne voit l'autre organisation ; MFA exigée pour les actions sensibles ; import, recommandation, décision, réunion, export, annulation d'import.
7. Restaurer une sauvegarde sur une base vide et noter la durée.

Critère de sortie : les sept points consignés dans `TEST_RESULTS.md`, sans exception.
