# Guide d'administration

Menu **Administration**. Les administrateurs voient tous les onglets ; les autres voient Hôtels et démarrage, Ma sécurité et Aide.

## Avant tout : la double authentification

Ma sécurité, « Activer », scanner le code, saisir les 6 chiffres. Elle est demandée à chaque connexion ensuite, et à la première action sensible d'une session non vérifiée. Enregistrez un second appareil : il n'y a pas de code de secours.

## Donner le bon accès

| Besoin | Rôle | Accès par hôtel |
|---|---|---|
| Gérer l'organisation | Administrateur | inutile |
| Gérer les tarifs de tous les hôtels | Revenue manager (groupe) | inutile |
| Gérer les tarifs de certains hôtels | Analyste ou Directeur | « Revenue manager de l'hôtel » |
| Consulter certains hôtels | Analyste ou Directeur | Directeur, Analyste ou Lecteur |

Le rattachement « Revenue manager de l'hôtel » donne un droit d'écriture. Contrôlez les rattachements existants avant la mise en service : ils étaient auparavant sans effet pour un directeur ou un analyste.

Vous ne pouvez pas modifier vos propres droits, ni retirer le dernier administrateur.

## Inviter

1. Onglet Invitations : adresse, rôle, hôtels, validité.
2. Copiez le lien (affiché une seule fois) et transmettez-le vous-même. **L'envoi d'e-mail n'est pas connecté.**
3. La personne doit avoir un compte Supabase Auth à cette adresse, confirmée. L'inscription n'est pas ouverte : FLOWTYM crée le compte.

Une invitation en attente occupe une place dans l'offre. Elle est révoquée si son auteur perd ses droits.

## Départ d'une personne

Membres, « Gérer », « Désactiver ». L'effet est immédiat. L'historique reste.

## Ajouter un hôtel

« Ajouter un hôtel », puis l'assistant : identité, capacité, typologies, plans, plancher et plafond, concurrents, sources, premier import. L'état de chaque étape vient des données enregistrées ; on peut quitter et reprendre. Seules les trois dernières étapes peuvent être écartées, avec un motif. Rechargez l'application pour voir le nouvel hôtel dans le sélecteur.

L'archivage masque l'hôtel et conserve ses données.

## Offre, journal, données

- **Offre** : prix à définir par FLOWTYM, facturation non connectée. Hôtels et membres sont plafonnés ; imports et historique sont des repères.
- **Journal** : 50 lignes par page, 1 050 au plus par recherche ; affinez par date ou par personne.
- **Export** : gardez l'onglet ouvert jusqu'à la fin. Voir `DATA_RETENTION.md` pour la suppression.

## Équipe FLOWTYM

Le rôle `super_admin` ne s'attribue pas dans l'application. Pour le premier, dans l'éditeur SQL du projet, avec validation d'une seconde personne :

```sql
begin;
update public.users set role = 'super_admin', organization_id = null, updated_at = now()
where id = '<identifiant du compte>' returning id, role;
commit;
```

Cette commande n'écrit pas au journal de l'application : notez-la ailleurs.

Nouveau client : créer l'organisation, puis son premier hôtel, puis inviter son administrateur. Sans hôtel, l'application n'ouvre pas encore ses écrans à un client.

Second facteur perdu : vérifier l'identité par un autre canal, supprimer le facteur dans Supabase Auth, demander un nouvel enrôlement.

Demande de suppression : voir `DATA_RETENTION.md`. L'application ne supprime rien.
