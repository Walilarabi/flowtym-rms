# Architecture

Vue d'ensemble de décembre 2026. Le détail du socle est dans `RMS_ARCHITECTURE.md`, les routes dans `API_CONTRACTS.md` et `api/`.

```
Navigateur (React 19, Vite)
  → Supabase Auth (jeton de l'utilisateur, second facteur pour les actions sensibles)
  → Edge Function revenue-api
       _modules/   une route par module, contrôle des droits et des entrées
       _shared/    calculs purs, sans accès réseau, testés seuls
  → PostgreSQL (RLS sur toutes les tables, fonctions SECURITY INVOKER, journaux en ajout seul)
```

## Règles

- **Un module** = un préfixe d'API, un fichier de route, des calculs purs, un écran. Registres : `_modules/registry.ts` et `src/modules/registry.tsx`.
- **Un seul moteur de prix** (`_shared/pricingEngine.ts`). Une stratégie le paramètre, elle ne le remplace pas. Un modèle de langage ne produit jamais un prix.
- **Une seule définition par indicateur** (`_shared/kpi.ts`).
- **Demande** : tout calcul passe par `loadDemandWindow`, qui écarte les réservations douteuses si l'hôtel l'a demandé. `loadReservationWindow` sert au rapprochement. Chambres libres = capacité − chambres vendues − chambres tenues.
- **Cinq natures de données séparées** : source importée, valeur calculée, recommandation, décision humaine, tarif publié. Aucune n'écrase l'autre.
- **Aucun secret côté navigateur.** Les requêtes portent le jeton de l'utilisateur, la base applique ses droits.

## Ce qui n'existe pas encore

File de tâches planifiées, envoi d'e-mails, canal d'écriture vers un PMS, liaison active avec FLOWTYM AI.
