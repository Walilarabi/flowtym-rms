# Rate shopper

Écran « Rate shopper ». Calculs : `_shared/compset.ts`. Routes : `docs/api/compset.md`. Tables : migration `20261229160000_compset.sql`.

## Origine des relevés

Seulement un import de fichier ou une saisie. Une API officielle pourra s'ajouter après accord. FLOWTYM ne collecte rien sur les sites concurrents et n'estime aucun prix. Chaque relevé garde sa source, sa date, son canal et ses conditions.

## Compset

- Groupe principal (un seul actif), secondaire ou personnalisé, avec un poids (plus de 0, 100 au plus) et des dates d'activité par concurrent.
- Sans groupe, l'écran prend tous les concurrents actifs, avec un poids de 1, et le signale.
- Chaque libellé de chambre d'un concurrent se rattache à une catégorie de l'hôtel : comparable, approchant ou non comparable. « Non comparable » exclut le relevé.

## Règles de calcul

| Élément | Règle |
|---|---|
| Relevé retenu | Le dernier par concurrent et par nuit, pour la durée, les personnes, le canal, le plan et la devise choisis |
| Fraîcheur | Âge maximal des paramètres de l'hôtel, sinon 72 h |
| Médiane, minimum, maximum | Tarifs frais et disponibles ; `calculateCompsetSummary`. Médiane affichée à partir du minimum de concurrents réglé, sinon 3 |
| Moyenne pondérée | Seul calcul qui utilise les poids ; la médiane et l'indice les ignorent |
| Indice de position | 100 × tarif de l'hôtel ÷ médiane |
| Aligné | Indice de 98 à 102 |
| Rang | 1 = tarif le plus élevé |
| Tarif de l'hôtel | Planning tarifaire, sinon dernier tarif importé du PMS ; plan de base réglé, sinon BAR ; supposé TTC |
| Variation | Écart avec le relevé précédent comparable ; seuil de 3 % modifiable |
| Parité | Canaux de l'hôtel, même nuit, durée et personnes ; tolérance de 1 % |

« Complet », « fermé » et « aucun relevé » sont trois états distincts. Un complet n'entre pas dans la médiane.

## Qualité

Le panneau donne, par concurrent, la couverture (nuits relevées ÷ nuits attendues), la fraîcheur et la comparabilité, avec le motif de chaque exclusion.

## Limites

- Période de 92 nuits au plus. La grille lit au moins les 21 derniers jours de relevés ; l'historique d'une nuit lit tout.
- La parité est indisponible sans relevé des tarifs de l'hôtel sur au moins deux canaux.
- Un relevé sans durée ou nombre de personnes indiqué est accepté et compté comme « non précisé ».

## Preuves

`src/domain/compset.test.ts` et `supabase/tests/modules/compset.sql`.
