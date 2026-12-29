# Limites connues

## Ce qui peut faire prendre une mauvaise décision

- **Le moteur n'est pas calibré.** Poids, seuils, élasticité et corrélation entre nuits (0,5) sont des hypothèses. Aucun gain de chiffre d'affaires ne peut être annoncé.
- **La prévision** ignore les événements, l'effet des prix, les segments et les typologies. Elle n'a été rejouée que sur des hôtels synthétiques.
- **Tri des réservations douteuses** : biais de +46 % à J-7 pour ±15 % fixés avant l'essai. Il peut freiner un prix, il ne doit pas en justifier un. Éteint par défaut.
- **Baisse près de l'arrivée** : le moteur la propose quand le carnet est en retard. Aucune mesure ne dit qu'elle remplit.
- **Assistant** : le contrôle porte sur les chiffres cités, pas sur le sens de la phrase. Le filtre d'injection est incomplet et les noms de personnes ne sont pas masqués.
- **Opportunités du centre de commande** : seuils choisis, pas mesurés.
- **Portefeuille** : le « mois N-1 » est calendaire, alors que le sélecteur compare le même jour de semaine.

## Ce qui n'est pas branché

- Aucun PMS, channel manager ni rate shopper. Aucun essai chez un éditeur.
- Aucun planificateur : prévisions, alertes et réunions se lancent à la demande.
- Aucun e-mail, Slack, paiement ni prix d'abonnement. L'offre souscrite ne bloque pas encore l'accès à un module.
- FLOWTYM AI : il manque un jeton délégué par utilisateur. Ne jamais le remplacer par une clé de service.
- Règles par canal, délai et validité : enregistrées, mais appliquées par aucun moteur de réservation.
- GOPPAR indisponible ; TRevPAR limité aux périodes entièrement réalisées ; ADR net selon les commissions saisies.

## Technique

- Portefeuille estimé à 35 s pour 50 hôtels ; centre de commande et portefeuille au-delà de 20 s avec dix sessions simultanées sur le banc. Occupation du calendrier mensuel : 1,5 s. Lot de 2 000 cellules au plus.
- Certaines tables de simulation restent modifiables directement par un responsable, dans son hôtel.
- `src/types/supabaseDatabase.ts` est à régénérer après application des migrations.
- « Flowboard », « Pricing Intelligent » et « Demande & événements » font double emploi.
- MFA testée sur un serveur d'authentification simulé.
- Aucune purge de l'historique de l'assistant.
