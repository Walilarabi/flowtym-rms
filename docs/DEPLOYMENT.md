# Déploiement

**Aucun déploiement sans autorisation explicite du propriétaire.** Procédure complète : `DEPLOYMENT_GUIDE.md`. Cette page ajoute les migrations du 29/12/2026 et l'ordre.

## Ordre

1. Sauvegarde vérifiée.
2. Migrations du socle et des 11 et 12/12 (`DEPLOYMENT_GUIDE.md` §3).
3. Migrations du 29/12, dans l'ordre des horodatages :
   `100000` sécurité, `110000` prévision, `120000` stratégies, `130000` calendrier, `140000` groupes, `141000` budgets, `150000` alertes et réunions, `151000` automatisation, `160000` concurrence, `161000` connecteurs, `170000` et `171000` administration, `180000` correctifs, `190000` fenêtre de réservations, `200000` assistant, `210000` tri du carnet.
4. Contrôle de sécurité en lecture seule.
5. Edge Function `revenue-api`. Version attendue du moteur : `pricing_v3_8_room_type`.
6. Interface.

Les migrations passent avant l'Edge Function, qui lit leurs tables. Après `100000`, les actions sensibles exigent un second facteur : activer TOTP avant, sinon l'administration reste bloquée.

Fusionner dans `main` ou déployer une production sont deux décisions distinctes.
