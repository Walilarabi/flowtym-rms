# Système de design

Composants communs : `src/components/ui/primitives.tsx`. Styles et thème sombre : `src/index.css`. Captures : `screenshots/`.

- **Violet FLOWTYM** réservé à l'action principale et à la sélection. Vert, ambre et rouge portent un sens (favorable, à surveiller, défavorable) et sont toujours doublés d'un mot ou d'un signe.
- **Une page** = `PageHeader` (hôtel, titre, une phrase, actions) puis des `Panel`. Une seule action principale par page.
- **Chiffres** à chasse fixe (`tabular-nums`), unité visible, période écrite sous le titre.
- **Absence de donnée** : « — », « n. d. » ou une phrase qui dit pourquoi. Jamais un zéro.
- **Données synthétiques** : préfixe [SYNTHÉTIQUE] et bandeau. Une hypothèse est appelée hypothèse.
- **Tailles** vérifiées : 390, 820 et 1440 px. Un tableau large défile dans son cadre, jamais la page.
- **Thème sombre** : ajouter la variante `dark:` ; les anciens écrans dépendent de règles de repli dans `index.css`.
- **Accessibilité** visée : WCAG 2.2 AA. Libellés, clavier et contrastes ont été contrôlés pendant le développement ; aucun audit externe ni essai avec lecteur d'écran n'a été fait.
