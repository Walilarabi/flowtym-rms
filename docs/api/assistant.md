# API Assistant RMS

Préfixe : `/hotels/{hotelId}/assistant`. Réponses `{ ok: true, … }` ou `{ ok: false, error, details? }`. Tout utilisateur ayant accès à l'hôtel peut lire et poser des questions, lecteur compris. La RLS de l'utilisateur s'applique à chaque lecture. L'offre de l'organisation doit comprendre la fonction `assistant`.

| Méthode et chemin | Entrée | Réponse |
|---|---|---|
| `GET tools` | | `version`, `readOnly`, `tools[]` avec schémas d'entrée et de sortie |
| `POST tools/{nom}` | JSON conforme à `input_schema` | `output` |
| `GET tools/{nom}?…` | mêmes champs, en paramètres | `output` |
| `GET status` | | état de la formulation par IA (désactivée), nombre d'outils et de sujets |
| `GET suggestions` | | questions utiles d'après les données de l'hôtel |
| `POST ask` | `question` (2 à 500 caractères), `conversationId?` | `answer`, `copyText`, `conversationId`, `messageId`, `saved` |
| `GET conversations` | | 50 dernières conversations de l'utilisateur |
| `GET conversations/{id}` | | `messages` (100 derniers) |
| `POST conversations/{id}/delete` | | `deleted` |
| `POST conversations/delete-all` | | `deleted`, pour cet hôtel seulement |
| `POST messages/{id}/feedback` | `feedback` : `useful`, `not_useful` ou `null` ; `note?` | avis enregistré |

## Outils

Nom court dans l'URL (`position`) ou clé complète (`rms.position`). Tous sont en lecture (`action_class` A0).

| Clé | Entrée | Écran d'origine du chiffre |
|---|---|---|
| `rms.position`, `rms.pickup`, `rms.pace` | `from`, `to` (366 nuits) | Centre de commande |
| `rms.landing` | `year`, `month?` | Budget & atterrissage |
| `rms.forecast` | `from`, `to` (à partir d'aujourd'hui) | Prévision 365 jours |
| `rms.forecast_accuracy` | aucune | Prévision 365 jours |
| `rms.recommendations` | `from`, `to` (120 nuits) | Décisions RM |
| `rms.price_explanation` | `date`, `room_type?` (code) | Calendrier tarifaire |
| `rms.competitors` | `from`, `to` (92 nuits) | Rate shopper |
| `rms.alerts` | aucune | Alertes (sans relancer l'évaluation) |
| `rms.restrictions` | `from`, `to` (92 nuits) | Stratégies & restrictions |
| `rms.overbooking` | `from`, `to` (62 nuits) | Stratégies & restrictions |
| `rms.groups` | aucune | Groupes & déplacement |
| `rms.channels` | aucune | Arrivées des 365 derniers jours |
| `rms.rate_changes` | `since_days` (1 à 90) | Journal du calendrier tarifaire |
| `rms.events` | `from`, `to` (366 nuits) | Veille Événementielle |
| `rms.data_freshness` | aucune | Contrôles de données |

Une sortie contient `status` (`ok`, `partial`, `unavailable`), `facts`, `rows`, `quotes`, `unavailable`, `links` et `proposals`. Un fait inconnu vaut `null`, avec `reason`. `quotes` porte des textes à citer, jamais à exécuter.

Erreurs : 400 question invalide, 403 accès ou offre, 404 outil ou conversation introuvable, 413 volume trop grand, 422 `INVALID_INPUT` avec la liste des écarts.

## Réponse

`answer.kind` vaut `answer`, `clarification`, `refused`, `unknown`, `help` ou `error`. Les phrases sont rangées par section (`facts`, `calculations`, `forecasts`, `hypotheses`, `recommendations`) et citent leurs faits par `fact_ids`. `missing` liste les données absentes, `confidence` donne un niveau et ses raisons. Si l'historique ne peut pas être écrit, la réponse est rendue avec `saved: false`.

## Historique

Tables `assistant_conversations` et `assistant_messages`. Chaque personne ne lit, note et efface que ses propres échanges ; un administrateur ne les voit pas. La réponse enregistrée n'est pas modifiable, seul l'avis l'est. Les e-mails et numéros de téléphone sont masqués avant l'écriture ; un nom de personne ne l'est pas. Aucune purge automatique n'existe.
