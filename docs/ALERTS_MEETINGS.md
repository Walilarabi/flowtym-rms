# Alertes et Revenue Meeting

Routes : `docs/api/alerts.md`, `docs/api/meetings.md`. Base : `20261229150000_alerts_meetings.sql`.

## Alertes

- 17 règles déterministes (`_shared/alertDetectors.ts`), sans IA. Les nuits viennent de `loadNightlyPosition`, la prévision de `loadDemandForecast`.
- Score sur 100 : ampleur de l'écart (50), proximité de la date (30), solidité de la donnée (20). Certaines règles ont un minimum ou un plafond ; il apparaît alors comme une ligne du score. Priorités : critique, haute, moyenne, information.
- Une règle sans données suffisantes est listée « non vérifiée » avec sa raison. Elle n'ouvre ni ne ferme aucune alerte.
- Clé stable par situation : une nouvelle évaluation met à jour l'alerte au lieu d'en créer une autre. Elle est résolue automatiquement quand la situation disparaît.
- Alerte résolue à la main : elle reste fermée tant que la situation dure, sauf si elle s'aggrave. Si la situation disparaît puis revient, l'alerte revient.
- Désactiver une règle referme ses alertes à l'évaluation suivante.
- Statuts : à traiter, prise en compte, en pause (60 jours au plus), résolue (note obligatoire). L'historique est écrit par la base et n'est pas modifiable.
- **Seuils par défaut : hypothèses de départ**, non calées sur des hôtels réels. Ils se règlent par hôtel.
- Évaluation à l'ouverture de l'écran (si la dernière a plus de 15 minutes) ou sur demande, par un gestionnaire. **Aucun planificateur n'est branché.** `POST alerts/evaluate` est la route qu'il appellerait, avec une session de gestionnaire.
- E-mail et Slack : non connectés, rien n'est envoyé.
- Limites : la surcapacité est contrôlée au niveau de l'hôtel, pas par typologie. L'écart de parité exige un relevé en ligne des propres tarifs de l'hôtel.

## Revenue Meeting

- Rythmes : quotidien, hebdomadaire, mensuel. Une réunion par rythme, date et hôtel.
- La préparation fige positions par période, pickup 1 et 7 jours, écart à N-1, alertes, recommandations, budget, événements validés et actions en cours. Chaque recalcul ajoute une photo ; la dernière est affichée.
- N-1 : réalisé pour les nuits passées, carnet à la même avance pour les nuits à venir, sur les seules nuits comparables (nombre affiché). Un total incomplet vaut « n. d. ».
- Impact attendu d'une décision : hypothèse saisie par l'équipe, jamais mesurée par FLOWTYM.
- Clôture irréversible. Chiffres, notes et décisions deviennent immuables en base ; une correction passe par un addendum daté. Le statut des actions reste modifiable et celui de la clôture est conservé.
- Compte rendu PDF produit dans le navigateur.
- Limite : la photo est calculée par l'API puis transmise à la base avec les droits du gestionnaire. Un gestionnaire appelant directement la base pourrait donc y écrire d'autres chiffres avant la clôture.
