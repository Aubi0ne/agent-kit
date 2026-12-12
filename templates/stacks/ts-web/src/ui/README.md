# Composants partagés (`src/ui/`)

Composants réutilisables entre écrans, à côté de `src/modules/` : un fichier racine par
composant est son entrée publique, son CSS compagnon porte le même nom. Avant de créer un
composant, cherche ici son nom puis son rôle — `DR-4` bloque un composant réinventé alors
qu'un composant existant couvre le besoin. Les styles passent par les tokens de
`docs/design/tokens.css` ; `src/ui/` ne dépend pas de `src/app/` (données et callbacks en
props).

| Nom         | Rôle                                                                                                         |
| :---------- | :----------------------------------------------------------------------------------------------------------- |
| `TextField` | Champ texte avec libellé visible et persistant lié au champ (`UI-12`) ; valeur et saisie remontées en props. |
