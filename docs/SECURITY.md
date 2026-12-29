# Sécurité

Modèle porté par le code et les migrations, vérifié sur une base PostgreSQL locale. L'état d'une base déployée se contrôle séparément. `SECURITY_AUDIT.md` garde l'audit antérieur.

## Modèle

**L'autorité est la base.** Chaque table exposée a la RLS ; l'API et l'écran ne font que des contrôles de confort. L'API appelle la base avec le jeton de l'utilisateur, sans clé `service_role`.

| Rôle | Portée | Écrit |
|---|---|---|
| `super_admin` | toutes les organisations | tout, plus organisations et offres. Jamais attribuable par l'application |
| `admin` | son organisation | tous ses hôtels, membres, invitations, confidentialité |
| `revenue_manager` | son organisation | tous ses hôtels, pas les membres |
| `gm`, `analyst` | hôtels rattachés | rien, sauf rattachement `revenue_manager` : gestion de **cet** hôtel |
| `integration` | hôtels rattachés | dépôts d'import seulement |

- `can_access_hotel` et `can_manage_hotel` (schéma `flowtym_private`, non exposé) portent toute la règle.
- `users`, `organizations`, `hotels` et `hotel_memberships` n'acceptent aucune écriture directe. Tout passe par des RPC à liste fermée de champs.
- Session AAL2 exigée par la base pour : rôles, accès, désactivation, invitations, archivage, offre, création d'organisation, export, demande et clôture de suppression.
- `users.deactivated_at` ferme toutes les politiques dès la requête suivante, même avec un jeton encore valide.
- Journal `organization_access_audit_logs` : ajout seul, écrit par les RPC dans la même transaction.
- Invitation : 256 bits aléatoires, empreinte SHA-256 seule conservée et non lisible, usage unique, liée à l'adresse confirmée du compte. Le jeton voyage dans le fragment de l'URL, retiré dès l'ouverture.

L'offre commerciale (`organization_has_feature`, plafonds) n'est **pas** une mesure de sécurité.

## Menaces et preuves

Contrôles exécutés par `supabase/tests/modules/admin_security.sql`. Tout échec arrête la suite.

| Attaque | Réponse | Preuve |
|---|---|---|
| RM d'un hôtel qui écrit sur un autre hôtel ou une autre organisation, ou y déplace une ligne | RLS, clé composite | A2 à A6 |
| Lecture seule qui écrit | RLS | A7 |
| Se donner un rôle ou un hôtel par écriture directe | droits retirés | B1 à B3 |
| Appeler les RPC d'administration sans être administrateur | refus en base | B4, B7 |
| Administrateur qui change ses propres droits | refusé | B5 |
| Créer un `super_admin` | rôle non attribuable | B6 |
| Action sensible avec un mot de passe volé seulement | AAL2 | B8 |
| Viser une autre organisation par identifiant (IDOR) | refus, aucune donnée | C1 à C5 |
| Deviner l'existence d'un membre ou d'un hôtel | même réponse que « inexistant » | C6 |
| Employé parti, session encore ouverte | coupure immédiate | D4, D6 |
| Écrasement concurrent d'un rôle | version attendue | D5 |
| Organisation sans administrateur | refus, verrou sur l'organisation | D8 |
| Invitation volée, devinée, rejouée, expirée, ou émise par un administrateur déchu | refus | D7, E3 à E9 |
| Champs interdits dans la fiche hôtel, `NaN`, bornes inversées | liste fermée | F1, F2 |
| Contourner son offre ou ses plafonds | tables non modifiables, contrôle en base | F7 à F11 |
| Suppression malveillante de l'organisation | nom exact, AAL2, 30 jours, exécution humaine | G1 à G5 |
| Aspiration par exports répétés | 10 par jour, journalisés | G6 |
| Effacer ses traces | journaux en ajout seul | G7 à G9 |
| `anon` lit ou exécute | aucun droit | H1 et suivants |
| Futur module : fonction `definer` ouverte à `anon`, `TRUNCATE` accordé, journal modifiable, clé qui permet de viser l'hôtel d'autrui | invariants de catalogue | H2 à H5 |

Mutations faites pour vérifier que les tests détectent : AAL2 désactivé (B8 échoue), écriture sur `users` rouverte (B1), contrôle du dernier administrateur retiré (D8), lecture des empreintes rouverte (E3). Deux administrateurs se rétrogradant au même instant : essai manuel, le second est refusé.

## Risques résiduels

- **Perte du second facteur** : aucun code de secours. FLOWTYM doit réinitialiser le facteur dans Supabase Auth, après vérification d'identité.
- **Actions sans AAL2** : décisions tarifaires, paramètres et création d'hôtel restent permises avec un mot de passe seul.
- **La MFA doit être activée** dans la configuration Supabase Auth ; sans elle, toute l'administration sensible reste bloquée (échec fermé).
- **Jeton de session en `localStorage`** : une faille XSS le livrerait. Une CSP stricte reste à poser.
- **Clés inter-hôtels `NOT VALID`** : elles contrôlent les nouvelles écritures, pas les anciennes lignes.
- **Invitation par lien** : FLOWTYM n'envoie rien ; le canal choisi par l'administrateur fait partie du risque. L'adresse liée au compte le limite.
- **Lien pour un compte existant** : l'administrateur peut apprendre qu'une adresse est déjà membre de **son** organisation, pas d'une autre.
- **Plafond d'exports** : 10 par jour et par organisation ; chaque export peut être complet.
- **Détenteur de la base** : le propriétaire PostgreSQL peut modifier les journaux. Pas de scellement externe.
- **Limite de débit générale** : aucune sur la lecture de l'API.
