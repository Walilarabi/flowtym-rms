# API rate-plans

Préfixe : `/hotels/{hotelId}/rate-plans`. Lecture : tout membre de l'hôtel. Écriture : revenue manager ou administrateur.

| Méthode | Route | Corps ou réponse |
|---|---|---|
| GET | (racine) | `plans` (avec `rule`, `settings`), `taxes`, `commissions`, `differentials`, `samples` (tarif de départ de l'aperçu), `issues` sur 90 nuits |
| POST | `save` | `plan`, `rule`, `settings`, `reason?` → `id`. Versions attendues : `rule.version`, `settings.version` |
| POST | `pricing-settings` | `taxes` (avec `version`), `commissions[]`, `differentials[]`, `reason?` → `version` |

- `rule` : `planNature`, `referenceRatePlanId`, `calculationMode`, `variationValue`, `roundingRule`, `floorAmount`, `ceilingAmount`, `relationActive`.
- `settings` : `planType`, `validFrom`, `validTo`, `minLeadDays`, `maxLeadDays`, `channels`, `baseAdults`, `singleAdjustMode`, `singleAdjustValue`, `extraAdultAmount`, `extraChildAmount`, `supplements[{ name, amount, basis, vatPct }]`.
- `taxes.touristTaxMode` : `unknown`, `none`, `fixed`, `percent`. Une valeur nulle reste inconnue.

Enregistrer un plan ne modifie aucun tarif. Erreurs : 403 droits, 409 version modifiée, 422 cycle, plus de 5 niveaux, référence désactivée ou valeur invalide.
