# Retour arrière

Principes et procédure par couche : `ROLLBACK_PLAN.md`. Compléments pour les migrations du 29/12/2026.

- Elles ajoutent des tables, des fonctions et des politiques. L'ancienne interface continue de fonctionner sans elles. Revenir au code précédent suffit presque toujours.
- **`100000`** resserre les droits et exige un second facteur. Si un usage légitime est bloqué, écrire une migration corrective ; ne pas désactiver la RLS.
- **`110000`** retire la modification et la suppression sur `hotel_backtest_evaluations`. Volontaire : une preuve ne se réécrit pas.
- **`180000`** remplace des fonctions. Le retour consiste à rejouer leur version précédente.
- **`170000`** permet de désactiver un compte. Un compte fermé par erreur se rouvre dans l'administration.
- Une recommandation erronée n'a aucun effet sur les canaux : rien n'est envoyé.

Aucun retour arrière n'a été répété en conditions réelles. À faire en préproduction.
