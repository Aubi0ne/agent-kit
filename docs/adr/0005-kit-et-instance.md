# Kit et instance dans un même dépôt

Le Home Repo est un kit générique (socle, profils, harness, skills, standards) ; tout ce qui est
propre à une personne, une équipe ou une entreprise vit dans `INSTANCE.md` (règles, table des
projets) et `.agents/vendored-skills.local.json`. Une instance s'adopte par `just adopt <url>`
(l'origine devient `upstream`) et suit le kit par `just kit-update` ; `.gitattributes` fusionne
`INSTANCE.md` en `merge=ours`. Écarté : un dépôt kit séparé des instances, qui doublerait la
maintenance pour un seul fichier propre. Pourquoi : adopter le kit au travail sans hériter des projets
personnels, et suivre ses évolutions sans conflit.
