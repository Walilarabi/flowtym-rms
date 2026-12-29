# Connecteurs PMS et channel managers

Documentation officielle consultée le 29/12/2026. Code : `supabase/functions/revenue-api/_shared/connectivity/`. Routes : `docs/api/connectors.md`. État par fournisseur : `docs/INTEGRATION_STATUS.md`.

## Ce que fait le module, et ce qu'il ne fait pas

- Il lit et prépare des échanges avec un client HTTP injecté. Le seul client branché répond avec des données synthétiques. Aucun appel réseau vers un fournisseur n'existe par défaut.
- Aucun connecteur n'a été essayé dans l'environnement de test d'un éditeur.
- Une simulation écrit seulement dans `connector_sync_jobs` (résultat du job). Elle n'écrit jamais dans les réservations, l'inventaire ou les tarifs de l'hôtel.
- Aucun mot de passe ni clé n'est demandé ni stocké. `integration_connections.credential_secret_ref` ne contient qu'une référence vers un coffre-fort.

## Architecture

| Fichier | Rôle |
|---|---|
| `connectorPorts.ts` | Ports de lecture (7 flux) et d'écriture (tarifs, restrictions), erreurs typées |
| `resilience.ts` | Classement des erreurs, attente exponentielle, `Retry-After`, budget d'appels |
| `syncEngine.ts` | Pagination, dédoublonnage, repère de reprise, rapprochement avec la lecture précédente |
| `writeTransport.ts` | Transport de simulation ; transport réel qui refuse sans autorisation |
| `providers.ts` | Catalogue, états et sources |
| `adapters/` | FLOWTYM PMS, Mews, Cloudbeds, Apaleo et réponses synthétiques |

## Règles d'exécution

| Sujet | Règle |
|---|---|
| Idempotence | Clé unique par hôtel. Même clé et même demande : même job. Même clé et demande différente : `IDEMPOTENCY_KEY_REUSED`. La clé d'un envoi vient du contenu et des versions des lignes du planning. |
| Réservation des jobs | `claim_connector_jobs` : `for update skip locked`, bail de 60 s, 5 jobs par passage. Un bail expiré est repris. |
| Nouvel essai | 3 essais. Attente de base de 15 s, doublée à chaque essai, avec part aléatoire. `Retry-After` l'emporte. |
| Échec définitif | Débit limité, panne et réseau : après 3 essais. Toute autre erreur (accès refusé, réponse hors contrat) : immédiatement. Relance manuelle possible. |
| Disjoncteur | 3 pannes de suite chez un fournisseur : pause de 120 s, puis un seul essai. |
| Lecture incrémentale | Réservations seulement, après une première lecture complète réussie. |
| Rapprochement | Nouvelles, modifiées, annulées, inchangées. Les absentes sont signalées seulement après une lecture complète et ne sont pas supprimées. |
| Écriture réelle | `AuthorisedWriteTransport` répond `WRITE_NOT_AUTHORISED`. Un tarif hors des bornes de l'hôtel est refusé avant préparation. |

Les jobs sont traités quand un utilisateur les lance. Il n'y a pas de planificateur.

## Contrat FLOWTYM PMS 1.0

Schéma : `docs/api/flowtym-pms-1.0.schema.json`, produit par `flowtymContractDocument()` ; un test échoue si le fichier diffère du code. Ce contrat est proposé par le RMS. Le PMS ne le publie pas encore. Un champ inconnu ou manquant écarte la ligne et l'explique ; rien n'est deviné. Aucune donnée personnelle n'est prévue.

## Mews (partiel)

- Vérifié : lecture des réservations (`reservations/getAll/2023-06-06`) et des lignes de commande, demandes POST avec `ClientToken`, `AccessToken` et `Client`, pagination `Limitation` (1 à 1 000, curseur opaque), intervalle de 3 mois au plus, 429 avec `Retry-After`.
- Écrit : réservations et CA hors taxes par séjour. Les catégories et plans tarifaires restent des identifiants Mews, sans libellé.
- Non écrit : tarifs, restrictions, `rates/updatePrice`, `restrictions/set` et `clear`, pourtant documentés.
- Sources : [réservations](https://docs.mews.com/connector-api/operations/reservations), [lignes de commande](https://docs.mews.com/connector-api/operations/orderitems), [parcours revenue management](https://docs.mews.com/connector-api/use-cases/revenue-management).

## Cloudbeds (partiel)

- Vérifié : `getReservationsWithRateDetails` et `getRatePlans` (v1.3, 100 lignes par page au plus). `patchRate` est asynchrone : 30 intervalles par appel, 2 500 demandes par 15 minutes, tarifs non dérivés seulement.
- Écrit : lecture des réservations, des tarifs et des restrictions.
- Non précisé par l'éditeur : si `detailedRoomRates` est hors taxes. Le montant est donc marqué « base inconnue ». L'en-tête exact de la clé API reste à confirmer.
- Sources : [réservations](https://developers.cloudbeds.com/reference/get_getreservationswithratedetails-2), [plans tarifaires](https://developers.cloudbeds.com/reference/get_getrateplans-2), [guide RMS](https://developers.cloudbeds.com/docs/revenue-management-system-rms).

## Apaleo (partiel)

- Vérifié : [limites de débit](https://apaleo.dev/guides/api/rate-limiting.md) (test : 5 par seconde et 200 par minute ; production : 3 500 par minute) et [authentification OAuth 2](https://apaleo.dev/guides/oauth-connection/client-credentials-grant.md).
- Non vérifié : le modèle de réservation, lu dans une source secondaire. À confirmer sur un compte de test.

## Fournisseurs sans code

| Fournisseur | Constat | Source |
|---|---|---|
| OPERA Cloud (OHIP) | Guide RMS officiel ; messages non vérifiés ; environnement de test payant | [FAQ OHIP](https://docs.oracle.com/en/industries/hospitality/integration-platform/ohipu/c_faqs.htm) |
| SiteMinder | Parcours RMS documenté ; pilote et certification obligatoires | [Portail](https://developer.siteminder.com/) |
| D-EDGE | API non publiques ; partenariat, environnement de test, certification, 3 à 5 hôtels pilotes | [Portail](https://developers.portal.d-edge.com/get-started) |
| RoomRaccoon | Aucune documentation d'API publique trouvée ; programme partenaire | [Partenaires](https://roomraccoon.com/partnerships/) |
| Beds24 | API V2 publique ; 100 crédits par 5 minutes ; pas d'environnement de test | [Wiki](https://wiki.beds24.com/index.php/API_V2.0) |
| Amenitiz | Lecture seule, offre Advanced ; messages non vérifiés | [Aide](https://support.amenitiz.com/en/articles/805686) |
| Topsys | Aucune documentation officielle trouvée | — |
| Lighthouse | 20 demandes par service, abonnement et jour ; accord écrit pour un affichage commercial | [API](https://api.mylighthouse.com/) |

## Brancher un fournisseur réel

1. Obtenir le compte de test et l'accord écrit.
2. Rejouer les tests de contrat sur des réponses réelles anonymisées. Ne pas les committer.
3. Écrire un client HTTP limité au domaine du fournisseur, avec le secret lu dans le coffre-fort.
4. Diriger les lectures vers `ingest_normalized_rows`, avec un job par lecture.
5. Écriture : attendre la certification, l'accord de l'hôtel, la validation humaine et la relecture après envoi.

## Preuves

`src/domain/connectors.test.ts` (contrat, essais, idempotence, disjoncteur, écriture refusée) et `supabase/tests/modules/connectors.sql` (isolation, file, échec définitif, disjoncteur).
