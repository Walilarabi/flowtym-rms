# Accès et autorisations attendus

Rien de cette liste n'a été contourné. Ne jamais écrire un secret ici.

## Autorisations du propriétaire

| Sujet | Pourquoi | Bloque |
|---|---|---|
| Rétablir GitHub Actions (réglage du compte GitHub) | Les contrôles automatiques ne démarrent pas sur cette branche | Preuve indépendante des tests |
| Créer une préproduction Supabase, ou appliquer les migrations sur une base désignée | Rien n'a été vérifié hors du banc local | Tout le reste |
| Activer TOTP, couper l'inscription libre, activer le contrôle des mots de passe compromis | Les actions sensibles exigent un second facteur | Administration |
| Utiliser des données réelles d'un hôtel pilote, hors du dépôt | Calibrer moteur et prévision | Toute promesse de résultat |
| Planificateur de tâches | Prévisions et alertes quotidiennes | Usage quotidien |
| Service d'e-mails | Invitations, alertes | Mise en service client |
| Traitements IA payants | Formulation de l'assistant | Confort seulement |
| Prix, taxes et prestataire de paiement | Offres sans prix | Vente |
| Fusion dans `main`, production, Autopilot | Décisions séparées | Mise sur le marché |

## Accès de tiers

Comptes de test, certifications et accords par éditeur : `INTEGRATION_STATUS.md`. Le plus utile est le PMS de l'hôtel pilote. Pour les tarifs concurrents, il faut un contrat écrit autorisant l'affichage dans un produit vendu.

## Données attendues

- Séjours des 12 à 24 derniers mois avec date de réservation, d'annulation, canal, plan, montant.
- Inventaire par typologie, chambres hors service, budget mensuel, commissions par canal.
- Liste des réservations du PMS avec la référence du canal, en Excel ou CSV.

## Hygiène

- Restreindre et renouveler la clé Google Maps présente dans l'historique Git.
- Décider si ce dépôt doit rester public.
