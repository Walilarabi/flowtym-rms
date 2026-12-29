# État des intégrations

Au 29/12/2026. Aucun PMS, channel manager ou rate shopper n'est connecté par API. Aucun environnement de test d'éditeur n'a été utilisé. Source de cette page : `_shared/connectivity/providers.ts`, affiché dans « Connecteurs PMS / CM ».

| Fournisseur | État | Lectures testées en simulation | Envois testés en simulation | Ce qu'il faut obtenir |
|---|---|---|---|---|
| FLOWTYM PMS | Validé localement | réservations, inventaire, tarifs, restrictions, catégories, plans tarifaires, historique | tarifs, restrictions | Publication par le PMS de l'API décrite au contrat 1.0 ; Jeton de service par hôtel |
| Mews | Partiel | réservations | — | Compte de test Mews ; Certification et inscription au Marketplace ; Autorisation de l'hôtel (AccessToken) |
| Cloudbeds | Partiel | réservations, tarifs, restrictions | — | Compte partenaire activé par Cloudbeds ; Certification ; Autorisation de l'hôtel ; Confirmation de la base HT ou TTC des montants |
| Apaleo | Partiel | réservations | — | Compte développeur Apaleo ; Confirmation du modèle de réservation sur l'environnement de test ; Autorisation de l'hôtel (OAuth 2) |
| Oracle OPERA Cloud (OHIP) | À développer | — | — | Compte OHIP et application enregistrée ; Environnement de test payant ; OPERA Cloud Foundation chez l'hôtel |
| SiteMinder | À développer | — | — | Accord d'intégration SiteMinder ; Hôtel pilote ; Tests et certification |
| D-EDGE | Bloqué | — | — | Accord de partenariat ; Environnement de test, puis certification ; Pilote de 3 à 5 hôtels, environ deux semaines |
| RoomRaccoon | Bloqué | — | — | Adhésion au programme partenaire ; Certification ; Hôtel pilote |
| Beds24 | À développer | — | — | Compte Beds24 de l'hôtel et code d'invitation ; Compte dédié aux essais : pas d'environnement de test |
| Amenitiz | À développer | — | — | Offre Advanced chez l'hôtel ; Identifiants créés par le propriétaire du compte |
| Topsys | Bloqué | — | — | Contact éditeur ; Documentation et accord d'accès |
| Lighthouse | Bloqué | — | — | Accord écrit de Lighthouse ; Abonnement API de l'hôtel |

## Sens des états

- **Validé localement** : tous les flux prévus s'exécutent contre des réponses synthétiques conformes au contrat. Jamais branché à un système réel.
- **Prêt à connecter** : code testé dans l'environnement de l'éditeur. Aucun fournisseur n'en est là.
- **Partiel** : une partie des flux est écrite et testée sur réponses synthétiques.
- **Bloqué** : documentation privée, introuvable, ou accord préalable obligatoire.
- **À développer** : accès possible selon la documentation publique, aucun code écrit.

## Moyens utilisables sans API

| Moyen | Données | État |
|---|---|---|
| Import Excel, CSV, JSON | réservations, performance, tarifs concurrents, demande, budget | Aperçu, correspondance, contrôle, dédoublonnage, historique, annulation |
| Saisie manuelle | mêmes données, relevés concurrents, tarifs de l'hôtel par canal | Opérationnel sur le banc local |
| Export Excel et CSV | réservations, performance, tarifs et restrictions, relevés concurrents | 50 000 lignes par fichier ; textes ressemblant à une formule neutralisés |

## Limites de l'import

- Fichier de 25 Mo et 100 000 lignes au plus ; classeur de 250 Mo décompressé au plus, d'après la taille annoncée dans le fichier.
- L'écriture se fait par lots de 1 000 lignes. Si un lot échoue, les lots déjà écrits sont annulés automatiquement. Si le navigateur se ferme pendant l'import, le job reste ouvert et s'annule depuis l'historique.
- Un texte neutralisé à l'export garde son apostrophe s'il est réimporté.
