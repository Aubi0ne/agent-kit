# archify au build du site

**Date :** 2026-12-25
**Statut :** accepted
**Complète :** l'[ADR 0039](0039-archify-dans-l-image-du-site.md) (même dépendance archify dans
l'image Docker du site, avec la source lifecycle générée depuis la table typée et l'island de la
boucle).

Les schémas Learn des deux pages qui portent une structure ou un processus — les couches (`#325`) et
la boucle d'un ticket (`#326`) — sont écrits en JSON archify versionné (`*.architecture.json`, `*.lifecycle.json`) et
rendus en SVG au build de l'image du site. Le build lance `archify validate` puis
`archify export-svg --theme both` (Node seul, hors réseau, sans Chrome, sortie déterministe) ;
l'outillage vit côté site (`site/`, `Dockerfile`), jamais dans `just check-docs` ni dans `harness/`.
La version d'archify est épinglée dans le `Dockerfile` (`archify@3.3.5`) et
`ARCHIFY_UPDATE_CHECK_DISABLED=1` coupe sa vérification de mise à jour.

La dépendance est à sens unique : le site consomme archify au build ; le cœur du Kit, `harness/`,
les workflows et `just check-docs` ne connaissent pas archify. Les libellés de bornes du JSON de la
boucle sont générés depuis la table typée du site, elle-même comparée aux constantes du code par
`just check-docs` ; le JSON versionné n'est jamais édité à la main.

Considered Options :
- **Rendre les schémas à la main ou dans le Markdown** : écarté, le schéma mentirait dès qu'une
  borne change et ne serait pas validé comme donnée.
- **Dans `just check-docs`** : écarté, le contrôle doit rester hors réseau et sans dépendance npm
  dans la Cage ; archify n'a sa place que dans l'image de build du site.
- **Dans `harness/`** : écarté, cela créerait une dépendance du cœur vers un moteur ou l'outillage
  du site (INV-01).

Consequences : le build Docker du site a besoin du paquet npm épinglé à l'installation de l'image ;
le rendu SVG et donc la page Learn restent hors du réseau au moment du build. La source
`*.lifecycle.json` et le JSON généré sont relus en revue : un changement de borne passe par la
table et le test des constantes.
