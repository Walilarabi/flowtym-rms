# État du projet (29/12/2026)

**Aucun module n'est commercialisable aujourd'hui.** Tout a été vérifié sur un banc local avec des hôtels synthétiques. Rien n'est déployé, aucune migration de décembre n'est appliquée à une base partagée, aucun PMS n'est branché.

Sens des états : *Validé localement* = fonctionne sur le banc, avec tests. *Partiel* = une partie manque. *Prêt à connecter* = testé dans l'environnement du fournisseur (aucun cas). *Bloqué* = dépend d'un tiers.

| Module | État | Ce qui manque avant de le vendre |
|---|---|---|
| Accès, rôles par hôtel, MFA, audit | Validé localement | TOTP à activer dans Supabase, contrôle en préproduction, test d'intrusion externe |
| Centre de commande | Validé localement | GOPPAR indisponible (pas de coûts complets) ; ADR net si commissions saisies |
| Calendrier tarifaire et plans tarifaires | Validé localement | Envoi au PMS |
| Prévision 1 à 365 jours | Validé localement, **non validé statistiquement** | Rejeu sur 12 à 24 mois réels |
| Moteur de prix et stratégies | Validé localement, **non calibré** | Calibration, puis essai contrôlé sur un hôtel pilote |
| Restrictions et surréservation | Validé localement | Coûts de délogement de l'hôtel ; application par un moteur de réservation |
| Groupes et déplacement | Validé localement | Contrôle sur des dossiers réels |
| Budget, atterrissage, portefeuille | Validé localement | Budget par segment non comparé ; vitesse au-delà de 5 hôtels non mesurée |
| Rate shopper | Validé localement pour les relevés importés ou saisis | Contrat avec un fournisseur de tarifs |
| Alertes et Revenue Meeting | Validé localement | Planificateur, envoi par e-mail |
| Automatisation | Validé localement en observation et assistance ; Autopilot refusé par le serveur | Canal d'écriture certifié, autorisation explicite |
| Assistant | Partiel | Réponses par règles ; FLOWTYM AI non relié, formulation par IA désactivée |
| Connecteurs PMS / CM | Partiel ou bloqué selon l'éditeur | Voir `INTEGRATION_STATUS.md` |
| Import et export | Validé localement | Autres formats réels à éprouver |
| Tri des réservations douteuses | Partiel | Biais encore de +46 % à J-7 pour un critère fixé à ±15 % ; éteint par défaut |
| Administration SaaS | Partiel | Prix, facturation, e-mails d'invitation ; les offres ne bloquent pas encore l'accès aux modules |

Preuves : `TEST_RESULTS.md`. Limites détaillées : `KNOWN_ISSUES.md`.
