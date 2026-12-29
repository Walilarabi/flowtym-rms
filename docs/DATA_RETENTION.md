# Conservation des données

Ce document décrit ce que fait l'application. Les durées contractuelles restent à fixer par FLOWTYM avec un conseil juridique : aucune n'est inventée ici.

## Règle générale

**Aucune donnée n'est effacée automatiquement.** Il n'existe ni purge planifiée, ni suppression à la fin d'un essai, ni effacement lors d'un changement d'offre. Archiver un hôtel ou désactiver un compte conserve tout. Le plafond « mois d'historique » d'une offre est un repère affiché, sans effet.

| Donnée | Contenu personnel | Conservation actuelle | Qui peut l'effacer |
|---|---|---|---|
| Comptes (`users`) | adresse, nom, rôle | jusqu'au traitement d'une demande | FLOWTYM, à la main |
| Invitations | adresse invitée ; empreinte du jeton, jamais le jeton | illimitée, y compris expirées | FLOWTYM, à la main |
| Journaux (accès, paramètres, décisions, planning, événements) | auteur, adresse de la personne concernée | illimitée, ajout seul | FLOWTYM, à la main, hors application |
| Réservations, historique, tarifs, inventaire | référence de réservation ; aucun champ prévu pour l'identité du client | illimitée | annulation d'un import par le gestionnaire (ses lignes seulement) ; sinon FLOWTYM |
| Demandes d'export et de suppression | adresse du demandeur, motif | illimitée ; survivent à l'organisation comme preuve | FLOWTYM, à la main |
| Fichier d'export | oui | aucune copie côté serveur : il est assemblé dans le navigateur | la personne qui l'a téléchargé |

Les noms de clients ne doivent pas être importés. Un champ libre (note, motif, nom de groupe) peut néanmoins en contenir : l'application ne le détecte pas.

## Suppression d'une organisation

1. Un administrateur exporte ses données, puis dépose la demande : session AAL2, motif, nom exact de l'organisation.
2. Délai de 30 jours. L'administrateur peut annuler. L'accès n'est pas coupé.
3. Après ce délai, une personne de FLOWTYM vérifie l'identité du demandeur, contrôle les sauvegardes, puis supprime à la main, hors application.
4. Elle clôture la demande avec une note d'au moins 10 caractères décrivant ce qui a été supprimé.

La clôture n'efface rien : elle atteste d'une action humaine. Les comptes Supabase Auth et les sauvegardes sont distincts de la base applicative et doivent être traités séparément.

## À décider par FLOWTYM

- durée de conservation des journaux après la fin du contrat ;
- durée de conservation des comptes désactivés et des invitations expirées ;
- durée de conservation des sauvegardes, et délai d'effacement annoncé au client ;
- mise en place d'une purge planifiée, une fois ces durées validées.
