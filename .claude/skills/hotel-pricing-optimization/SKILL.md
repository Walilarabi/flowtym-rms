---
name: hotel-pricing-optimization
description: Change FLOWTYM RMS price recommendations, strategies, guardrails or impact estimates. Use for any code that proposes a rate.
---
# Optimisation tarifaire hôtelière

1. Un seul moteur : `_shared/pricingEngine.ts`. Une stratégie est un jeu de paramètres et un objectif, jamais un second moteur.
2. Déterministe : mêmes entrées, même prix, même version. Aucun modèle de langage ne produit ni ne modifie un prix ; il peut seulement reformuler les motifs calculés.
3. Ordre des contraintes : données critiques présentes et fraîches → verrou humain → plancher/plafond → variation maximale par opération et cumulée sur 24 h → ordre des catégories → cohérence des plans dérivés → arrondi. Revérifier plancher et plafond APRÈS l'arrondi.
4. HOLD est une réponse valable. Ne pas baisser un prix déjà sous le marché pour cause de faible carnet lointain.
5. Impact estimé = hypothèse d'élasticité affichée + fourchette. Sans élasticité mesurée sur l'hôtel, dire « hypothèse » et ne jamais annoncer un gain causal.
6. Revenu net = revenu hébergement − commissions − coûts variables connus. Coût inconnu : indicateur indisponible, pas zéro.
7. Une recommandation porte : prix actuel, prix proposé, écart, facteurs et poids, données et leur date, confiance, contraintes appliquées, date, version du moteur. Recommandation ≠ décision ≠ tarif publié.
8. Tests de propriété : monotonie (plus de demande ne baisse pas le prix), bornes toujours respectées, idempotence.
