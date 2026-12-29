# Budget, atterrissage et reprévision

Calcul : `supabase/functions/revenue-api/_shared/budgetForecast.ts` (pur). Routes : [api/budgets.md](api/budgets.md). Écran : « Budget & atterrissage ».

## Atterrissage

Mois = réalisé des nuits passées + prévision P50 des nuits à venir. La prévision contient le carnet ; l'écran sépare « Carnet » et « À venir » (prévision − carnet). Un mois dont une nuit manque est affiché partiel : son occupation et son RevPAR sont vides, et ses scénarios ne sont pas calculés.

Le CA à venir est celui de la prévision commune. La version actuelle valorise toutes les chambres au prix prévu, sans reprendre le CA déjà réservé. « À venir » peut donc être négatif juste avant l'arrivée.

## Versions

- Numéro 0 : budget initial. Numéro n : reprévision n. Un seul brouillon par exercice.
- Approuver exige 12 mois et le respect de la capacité, puis verrouille définitivement (déclencheurs en base, pas seulement l'écran). Une correction passe par une reprévision.
- Approuver le budget initial alimente `hotel_budget_targets` (source `flowtym_budget`), lu par le Flowboard.
- Sans budget approuvé, la référence « Budget » est constituée des objectifs importés.
- Génération : atterrissage de l'année précédente, de l'exercice, ou budget en vigueur, multiplié par vos croissances de nuitées et d'ADR. Les nuitées sont ramenées au nombre de jours du mois (29 février compris), puis plafonnées à la capacité. Les croissances sont des hypothèses, conservées avec la version.
- Import CSV ou Excel : mois, puis deux valeurs parmi nuitées (ou occupation), ADR et CA. Une ligne douteuse fait refuser tout le fichier, avec son numéro. À l'export, un texte qui commence par `= + - @` est neutralisé.

## Écarts

- Effet volume = (nuitées − référence) × ADR de référence. Effet prix = le reste. Leur somme est exactement l'écart de CA.
- Effet volume = capacité (jours, chambres disponibles) + occupation.
- L'écart annuel est la somme des écarts mensuels, sur les seuls mois qui ont une référence. Le nombre de mois est affiché.
- N-1 et N-2 : même mois calendaire. Le portefeuille compare, lui, aux mêmes jours de semaine (364 jours).
- « Même date de réservation » : carnet N-1 au même nombre de jours avant l'arrivée, sur les nuits où cette photo existe.

## Scénarios

La somme des P10 de chaque nuit n'est pas le P10 du total : elle supposerait que toutes les nuits tournent mal ensemble. Avec e l'écart d'une nuit à sa médiane et ρ la corrélation entre nuits :

écart du total = √( (1 − ρ) · Σe² + ρ · (Σe)² )

ρ = 1 redonne la somme des P10, ρ = 0 suppose des nuits indépendantes. **ρ = 0,5 est une hypothèse par défaut, pas une mesure** ; elle se change à l'écran. Seules les nuitées varient, le prix prévu est tenu pour acquis : l'incertitude sur le CA est donc sous-estimée.

Scénario personnalisé : choc d'occupation en points et de prix en %, entre deux dates. Jamais sous le carnet, jamais au-dessus de la capacité ; le prix ne change que pour les chambres encore à vendre.

## Limites

- Budget par segment : saisi, importé et totalisé, mais pas comparé au réalisé par segment.
- La génération ne corrige ni les jours de semaine, ni les fériés, ni les événements déplacés.
- L'approbation demande un rôle administrateur ou revenue manager, sans second facteur.
