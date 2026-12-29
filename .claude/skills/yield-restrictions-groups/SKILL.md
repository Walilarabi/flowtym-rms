---
name: yield-restrictions-groups
description: Work on FLOWTYM RMS stay restrictions (MinLOS, MaxLOS, CTA, CTD, stop sell), overbooking, compression nights and group displacement analysis.
---
# Restrictions, compression et groupes

1. CTA/CTD/MinLOS à l'arrivée portent sur la DATE D'ARRIVÉE ; MinLOS sur séjour, stop sell sur chaque NUIT traversée. Tester chaque séjour (arrivée, durée) complet, jamais une nuit isolée.
2. Toute restriction se simule avant d'être proposée : demandes refusées, nuits d'épaule gagnées ou perdues, revenu net. Une restriction qui crée une nuit orpheline invendable est signalée.
3. Lever une restriction quand la compression disparaît : une proposition a une date de réexamen.
4. Surréservation contrôlée : seulement si le taux de no-show et d'annulation tardive est mesuré (effectif suffisant) et avec le coût de délogement saisi. Sinon, zéro.
5. Déplacement de groupe : demande non contrainte prévue − capacité restante après groupe, nuit par nuit. Coût = contribution nette des clients individuels déplacés, pas leur chiffre d'affaires. Tarif minimal = (déplacement + coûts variables + commissions) / nuitées du groupe.
6. Hypothèse prudente et hypothèse centrale toujours affichées ; la décision reste humaine.
