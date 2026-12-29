# Résultats des tests (29/12/2026)

Mesurés sur le banc local, données synthétiques. Historique antérieur : `TEST_REPORT.md`.

| Contrôle | Résultat |
|---|---|
| `npm test` | 723 réussis sur 723 |
| `npm run lint` | Aucune erreur |
| `deno check` | Aucune erreur |
| `npm run build` | Réussi |
| Migrations et tests SQL | 21 suites réussies, aucune erreur |
| Écrans, thème clair | 26 écrans × 3 tailles (1440, 820, 390 px), tous réussis après correction d'un débordement de 62 px sur tablette |
| Écrans, thème sombre | 26 écrans × 2 tailles (1440, 390 px), tous réussis. Tablette sombre non passée |
| Parcours | Question à l'assistant, ouverture d'un groupe et d'une réunion, validation d'un tarif jusqu'à la base : réussis |

Sous dix navigateurs simultanés sur la même machine, « Centre de commande » et « Portefeuille » dépassent 20 s : signe d'une charge serveur à réduire avant plusieurs clients.

**Contrôles GitHub : non exécutés** sur cette branche, le service refuse de les démarrer (voir `REQUIRED_ACCESS.md`). Tous les résultats ci-dessus viennent du poste de développement ; `npm audit` et la version corrigée de SheetJS n'y ont pas été vérifiés.

## Prévision, rejeu sur cinq hôtels synthétiques

| Horizon | Écart moyen pondéré (WAPE) |
|---|---|
| 0 à 7 jours | 0,9 à 5,3 % |
| 8 à 30 jours | 5,6 à 12,1 % |
| 31 à 90 jours | 10,5 à 16,3 % |
| 91 à 180 jours | 9,9 à 16,2 % |
| 181 à 365 jours | 10,7 à 17,1 % |

Trois cas sur 25 font moins bien que la référence simple. La fourchette P10-P90 contient le réel dans 70 à 81 % des cas jusqu'à 180 jours, 61 à 76 % au-delà, pour 80 % visés. **Ces chiffres décrivent des hôtels fabriqués : ils ne prédisent pas la précision sur un hôtel réel.**

## Vitesse

Centre de commande et portefeuille de 5 hôtels : environ 4 s chacun. Extrapolation à 50 hôtels : environ 35 s, non mesurée et non acceptable en l'état.
