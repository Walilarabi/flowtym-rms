# API portefeuille

Préfixe `/org/portfolio`. La RLS décide des hôtels visibles : un hôtel hors périmètre est absent de la réponse et compté dans `notFound`.

| Méthode | Chemin | Paramètres ou corps | Réponse |
|---|---|---|---|
| GET | `/hotels` | | `hotels[], rates[], canManageRates, maxHotelsPerCall, asOf` |
| GET | `/summary` | `period` = `month`, `next_month`, `next30` ou `next90` ; `ids` séparés par des virgules | un résumé par hôtel |
| POST | `/fx-rates` | `base, quote, rate, date, source` | taux ajouté (jamais modifié) |

Résumé : `current` (réalisé + carnet), `landing`, `lastYear` (364 jours), `budget` (mois entiers seulement), chacun `{rooms, revenue, capacity}` ; `pickup7`, `freshness`, `alerts[]`, `ms`. Une composante inconnue vaut `null`.

## Consolidation

Fonction pure `consolidate` (`_shared/portfolio.ts`), exécutée dans le navigateur : sommes, puis ratios. Un hôtel sans donnée complète est exclu du bloc concerné et nommé. Les écarts ne portent que sur les hôtels qui ont les deux termes.

Une devise sans taux saisi interdit le total unique : les totaux sont donnés par devise. Le taux retenu est le dernier daté au plus tard d'aujourd'hui, direct ou inversé, jamais croisé par une troisième devise. Aucun taux n'est récupéré automatiquement.

## Performance

`maxHotelsPerCall` vaut 2 (au-delà : 413), pour rester loin de la limite de calcul d'une fonction Edge. L'écran lance deux appels en parallèle et affiche chaque hôtel dès qu'il est prêt. Mesure sur base locale synthétique, 5 hôtels : 3,1 à 3,6 s. Extrapolation linéaire à 50 hôtels, non mesurée : environ 35 s, avec affichage progressif.
