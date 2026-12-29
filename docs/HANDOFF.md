# Passation

1. Lire `CLAUDE_PROGRESS.md`, puis `PROJECT_STATUS.md` et `KNOWN_ISSUES.md`.
2. Lancer le banc : `scripts/dev/harness/README.md`.
3. Avant de changer un calcul, lire `RMS_ENGINE.md` et la Skill correspondante.
4. Après : `TEST_PLAN.md`, puis mettre à jour `CLAUDE_PROGRESS.md`.

À ne pas faire sans accord écrit du propriétaire : appliquer une migration à une base réelle, déployer, fusionner dans `main`, brancher un PMS réel, envoyer un tarif ou un e-mail, activer l'Autopilot, engager une dépense.

Ce dépôt est public : ni export client, ni chiffre d'un hôtel réel, ni secret, ni description de l'état d'une base en service.

Deux pièges déjà rencontrés : deux branches parallèles qui choisissent le même horodatage de migration, et un garde-fou qui passe ses tests parce qu'il empêche tout mouvement.
