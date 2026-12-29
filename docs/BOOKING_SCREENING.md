# Tri du carnet

Un carnet contient parfois des réservations que l'hôtelier sait fausses ou presque sûrement annulées. Le tri
décide lesquelles comptent dans la demande. Il est **réglé par hôtel** et éteint par défaut.

Statut : **modèle implémenté**, testé sur données synthétiques, rejoué sur un export réel. Non calibré, non déployé ;
migration `20261229200000_booking_screening.sql` non appliquée à la base réelle.

## Règles, par ordre de priorité

1. **Décision manuelle** : écarter, compter, ou revenir à l'automatique. Motif obligatoire, auteur et date au journal.
2. **Ligne fictive** : type de chambre du PMS désigné comme fictif (réglage `fictitiousRoomTypes`).
3. **Règle de séjour** : canaux, durée minimale, conditions du tarif. Conditions inconnues : la règle « remboursable » ne s'applique pas.
4. **Absente du PMS** : réservation du canal absente du dernier export PMS. Ne juge que la période couverte par cet export et les
   réservations prises avant lui, délai de saisie déduit. Sans référence du canal dans l'export PMS, la règle ne s'applique pas et le dit.
5. **Profil massivement annulé** : `unreliableBookingFilter`, appris sur les arrivées récentes.

Un motif trouvé au canal vaut pour la même réservation au PMS (référence du canal), et inversement. Ni nom, ni nationalité, ni langue ne sont lus.

## Garanties

- **Écarter n'est pas annuler.** La ligne reste, avec le statut `screened` : ni active, ni annulée. Elle sort de l'occupation, de la
  remontée, des taux d'annulation, de la prévision et des prix.
- **La chambre n'est jamais libérée.** `NightPosition.heldRooms` porte les chambres tenues par des réservations écartées. Restrictions,
  surréservation, groupes et alerte de surcapacité les ajoutent. Une ligne fictive n'occupe aucune vraie chambre.
- **Une arrivée proche est toujours signalée.** Un séjour commencé et non annulé compte.
- **Active au PMS mais annulée au canal** : listée comme chambre à vérifier, jamais écartée d'office.
- Réglages illisibles : le calcul s'arrête avec une erreur, il ne revient pas en silence à « aucun tri ».

## Code

| Rôle | Fichier |
|---|---|
| Tri pur | `_shared/bookingScreening.ts` |
| Lecture triée, seule entrée des calculs de demande | `loadDemandWindow` dans `_shared/demandWindow.ts` |
| Lecture brute (rapprochement, propositions de restriction) | `loadReservationWindow` dans `_shared/reservationWindow.ts` |
| Routes | `_modules/bookingScreening.ts`, contrat `docs/api/booking-screening.md` |
| Écran | `src/components/reports/BookingScreeningPanel.tsx`, page Rapports |

Tout nouveau calcul de demande appelle `loadDemandWindow`. Tout calcul de chambres libres utilise `rooms + heldRooms`.

## Réglage proposé pour le Folkestone Opéra (exemple, non enregistré)

```json
{ "enabled": true, "fictitiousRoomTypes": ["FICT"], "absentFromPms": true, "pmsEntryDelayHours": 24, "autoProfiles": true, "arrivingSoonDays": 7,
  "stayRules": [{ "label": "Séjours de 3 nuits et plus, remboursables, via intermédiaires", "minNights": 3, "conditions": "refundable",
    "channels": ["Agoda", "Didatravel", "Miki Travel Ltd", "Hotel Trader", "InfiniteHotel", "SunHotels Webbeds Group", "TBO.com", "Traveltino (part of VECI & Logitravel Group)", "Welcomebeds", "G2 TRAVEL"] }] }
```

La consigne de l'exploitant porte sur 7 nuits et plus. Le seuil de 3 nuits est une proposition, modifiable à l'écran : ces réservations
sont passées à des séjours de 3 à 6 nuits, que la règle à 7 nuits laisse passer.

## Mesures sur l'export réel (agrégats)

- Rejeu octobre-décembre et prévision consignée : `docs/EXPECTED_ON_THE_BOOKS.md` §7.4 et §7.5. **Critère de ± 15 % non tenu.**
- Planning Topsys du 11/12, arrivées du 12 au 28/12, même jour de lecture, 131 nuitées réalisées dans D-EDGE :

| Carnet lu | Nuitées | Écart |
|---|---:|---:|
| Brut D-EDGE | 2 063 | +1 475 % |
| Règle 3 nuits et plus seule | | +316 % |
| Présentes en vraie chambre Topsys | | +92 % |
| Tri complet | 203 | +55 % |
| Tri complet puis carnet attendu v2 | 158 | +20 % |

  Une seule date de lecture et 17 nuits : **non concluant**. Rapprochement fait sur la chambre, les dates et le nom, en local.

## Ce qui manque

- L'export Topsys doit être une **liste de réservations** (Excel ou CSV) avec la référence du canal et le type de chambre. Le planning PDF ne s'importe
  pas : sans cette liste, les règles « ligne fictive » et « absente du PMS » restent sans effet dans l'application.
- Deux rapprochements PMS/canal ambigus ne sont pas devinés : seule la référence du canal relie deux lignes.
