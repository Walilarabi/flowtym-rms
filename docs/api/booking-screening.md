# API tri du carnet

Préfixe `/hotels/{id}/booking-screening`. Conventions : `docs/API_CONTRACTS.md`. Règles : `docs/BOOKING_SCREENING.md`.

| Route | Droit | Corps | Réponse |
|---|---|---|---|
| GET `` | accès à l'hôtel | | `settings`, `version`, `summary`, `excluded[]`, `arrivingSoon[]`, `cancelledInChannel[]`, `counted[]`, `unavailable[]`, `migrationApplied` |
| GET `history` | accès à l'hôtel | | `decisions[]`, 200 plus récentes |
| POST `settings` | revenue manager | `settings`, `version` | `version` ; 409 `VERSION_CONFLICT` |
| POST `decisions` | revenue manager | `decisions[]` (1 à 200) : `sourceSystem`, `reservationId`, `decision` (`exclude`, `keep`, `auto`), `reason` | `saved` |

`GET performance-summary` renvoie aussi un bloc `screening` : nombre et nuitées écartées de la source affichée.
Aucun nom de client n'est renvoyé. Aucune route n'écrit au PMS ni au channel manager. Migration absente : 503 `MIGRATION_REQUIRED` en écriture, aucun tri en lecture.
