# Intégration IA et modules FLOWTYM

Statuts : « Actif » (code présent et utilisé), « Prêt à connecter » (code présent côté RMS, liaison non faite), « À développer » (rien n'existe côté RMS).

## Partage des rôles

FLOWTYM AI orchestre. Le RMS expose des outils et reste la seule source des chiffres de revenue management. Le RMS n'a ni agent, ni planificateur d'agents, ni appel à un modèle de langage pour l'assistant.

| Élément | Où | Statut |
|---|---|---|
| Catalogue d'outils en lecture | `assistant/tools` | Prêt à connecter |
| Exécution d'un outil | `assistant/tools/{nom}` | Prêt à connecter |
| Réponses par règles, sans IA | écran Assistant RMS | Actif |
| Contrôle des chiffres d'un texte généré | `_shared/assistantGrounding.ts` | Prêt à connecter |
| Formulation par un modèle de langage | interface `PhrasingProvider` | Désactivée : service payant non autorisé |
| Jeton délégué au nom d'un utilisateur | entre FLOWTYM AI et le RMS | À développer |
| Enregistrement des outils dans FLOWTYM AI | côté FLOWTYM AI | À développer |

## Contrat des outils

- Clé `rms.nom`, version du catalogue, classe `A0` (lecture).
- Schémas limités à : `type`, `required`, `properties`, `additionalProperties`, `enum`, `items`, `minimum`, `maximum`, `minLength`, `maxLength`, `minItems`, `maxItems`. Un champ qui peut être nul n'a pas de `type` ; il porte `x-nullable`.
- Chaque fait donne valeur brute, écriture affichée, unité, nature, source, fraîcheur, période et écran. Une valeur inconnue est nulle, avec son motif.
- `proposals` renvoie vers un écran et porte toujours `requires_human_approval: true`. Aucun outil n'écrit, ne publie ni n'envoie.
- Un changement incompatible augmente la version majeure (`TOOLS_VERSION`).

L'appel exige le jeton de l'utilisateur, pour que la RLS s'applique. Une clé de service contournerait l'isolation entre hôtels : elle ne doit pas servir à appeler ces outils. Tant que la délégation n'existe pas, la liaison ne doit pas être ouverte.

## Contrat de formulation

1. FLOWTYM AI choisit et appelle les outils avec le jeton délégué.
2. Il rend `statements[]` : `text`, `fact_ids`, `quote_ids?`. Aucun texte libre en dehors.
3. `verifyGenerated` contrôle chaque phrase : montants, pourcentages, points, quantités et dates doivent venir des faits qu'elle cite, dans la bonne unité. Les nombres en lettres sont lus. Les chiffres non latins et les caractères invisibles sont refusés.
4. Une seule phrase refusée rejette toute la réponse. La réponse par règles reste affichée.

Limites du contrôle : il vérifie les chiffres, pas le sens. « Gain de 10 € » passe si le fait vaut -10 € et que le signe n'est pas écrit. « Une chambre » en lettres n'est pas contrôlé. Un fait mal interprété n'est pas détecté.

## Textes venus des données

Les noms de concurrents, titres d'événements, noms de dossiers et de canaux sont des données. `untrusted` retire liens et caractères de contrôle, borne la longueur et masque un texte qui ressemble à une consigne. Ce filtre connaît des tournures françaises et anglaises, il n'est pas complet. La protection principale est que l'assistant par règles n'exécute aucun texte.

## Contrats avec les autres modules

| Module | Donnée | Sens | Responsable de la donnée | Statut |
|---|---|---|---|---|
| PMS FLOWTYM | Réservations, annulations, inventaire, réalisé | PMS vers RMS | PMS | Prêt à connecter côté RMS (adaptateur et schéma `docs/api/flowtym-pms-1.0.schema.json`, essais simulés) ; le PMS ne publie pas encore ce contrat |
| PMS FLOWTYM | Tarifs et restrictions décidés | RMS vers PMS | RMS, après validation humaine | À développer ; le RMS ne fait que des simulations |
| RH | Occupation et arrivées prévues par jour, pour les plannings | RMS vers RH | RMS | À développer ; `rms.forecast` donne l'occupation, pas les arrivées |
| GR (relation client) | Volumes d'arrivées, sans identité | RMS vers GR | PMS pour le client, RMS pour la prévision | À développer |
| HK (étages) | Chambres hors service | HK vers RMS | HK | À développer ; saisie dans l'inventaire aujourd'hui |
| HK (étages) | Occupation prévue par nuit | RMS vers HK | RMS | À développer ; `rms.forecast` est réutilisable |
| Académie | Cas d'exercice sur données synthétiques | RMS vers Académie | RMS | À développer ; jamais de données d'un hôtel réel |
| Conformité | Journal des décisions et politiques de conservation | RMS vers Conformité | RMS | À développer |
| Growth | Nuits creuses à soutenir | RMS vers Growth | RMS | À développer ; `rms.forecast` est réutilisable |
| Growth | Campagnes en cours et leurs dates | Growth vers RMS | Growth | À développer |

Règles communes : données minimales, aucune donnée personnelle depuis le RMS, un identifiant d'hôtel vérifié par la RLS, horodatage et source sur chaque chiffre, aucune écriture sans validation humaine.
