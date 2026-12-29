---
name: hotel-demand-forecasting
description: Build or change the FLOWTYM RMS demand forecast (occupancy, room nights, revenue, 1-365 days). Use for any forecasting model, baseline, interval or drift work.
---
# Prévision de la demande hôtelière

1. Grain : nuit de séjour × instantané « à la date de ». Une prévision n'utilise que ce qui était connu à l'origine (`observed_at`, `booked_at` <= origine). Toute jointure sur l'état actuel est une fuite.
2. Références obligatoires avant tout modèle : même nuit de semaine N-1 décalée de 364 jours, moyenne mobile du même jour de semaine, carnet + remontée moyenne (pickup additif). Un modèle qui ne bat pas la meilleure référence sur l'horizon concerné n'est pas retenu sur cet horizon.
3. Horizons séparés : 0-7, 8-30, 31-90, 91-180, 181-365. Le meilleur modèle change avec le délai ; mélanger les horizons cache l'erreur utile.
4. Bornes : jamais sous le carnet attendu, jamais au-dessus de la capacité vendable. Une nuit complète est une demande CENSURÉE, pas une demande égale à la capacité.
5. Intervalles : quantiles empiriques des erreurs de backtest par horizon. Vérifier la couverture réelle (un intervalle à 80 % doit contenir environ 80 % des réalisés).
6. Démarrage à froid : moins de 60 nuits d'historique = pas de prévision chiffrée, on le dit. De 60 à 370 : pas de saisonnalité annuelle.
7. Conserver chaque prévision émise (origine, version, entrées). La dérive se mesure sur ces prévisions émises, jamais recalculées.
8. Métriques : MAE, RMSE, WAPE, biais signé, par horizon. Voir `rms-model-validation`.
