---
name: rms-model-validation
description: Validate a FLOWTYM RMS model before calling it reliable (backtest, leakage, drift, calibration, status wording). Use before any claim of accuracy.
---
# Validation des modèles

1. Validation à origine glissante, chronologique. Jamais de tirage aléatoire de nuits.
2. Test anti-fuite obligatoire : modifier toutes les données postérieures à l'origine ne doit rien changer à la prévision.
3. Comparer au meilleur modèle de référence sur les MÊMES nuits et origines. Donner l'effectif. Sous 30 nuits évaluées par horizon : « non concluant ».
4. MAE et RMSE en chambres, WAPE en %, biais signé. WAPE indisponible si la somme des réalisés est nulle.
5. Un résultat sur hôtel SYNTHÉTIQUE prouve que le code fonctionne, jamais que le modèle est juste. L'écrire à côté du chiffre.
6. Vocabulaire : « modèle implémenté » (code et tests), « validé sur données synthétiques », « validé statistiquement » (données réelles d'un hôtel, protocole fixé avant, effectif suffisant).
7. Dérive : comparer l'erreur des prévisions émises des 30 derniers jours à celle du backtest ; alerte si le WAPE dépasse 1,5 fois la référence avec 20 nuits ou plus.
