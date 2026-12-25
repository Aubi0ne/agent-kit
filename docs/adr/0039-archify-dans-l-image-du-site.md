# archify pour les schémas du site, isolé dans l'image Docker

**Date :** 2026-12-24
**Statut :** accepted
**Amende :** l'ADR 0034 (site Astro + Starlight), qui laissait les schémas archify de `#325` et
`#326` comme chantiers futurs sans acter leur dépendance.

Les schémas de la documentation (les 3 couches `#325`, la boucle d'un ticket `#326`) sont des
sources versionnées `*.architecture.json`, validées puis exportées en SVG clair et sombre au build
du site (`archify validate`, puis `archify export-svg --theme both` avant `astro build`). La
dépendance est épinglée à **`archify@3.3.5`** et ne vit que dans l'image de build Docker du site
(`Dockerfile`), avec `ARCHIFY_UPDATE_CHECK_DISABLED=1` pour couper la vérification de mise à jour
pendant le build. Le script de prebuild `site/scripts/archify.mjs` refuse un schéma invalide ou un
export incomplet ; les SVG générés restent hors dépôt (`site/public/archify/` ignoré).

`just check-docs` reste hors réseau, sans npm et sans archify : il ne lance ni validation ni export
archify. Le cœur du Kit garde son absence de `package.json` ; l'outil reste une dépendance du build
Docker du site, jamais du runtime nginx ni des contrôles de doc de la Cage.

Considered Options :
- **Ajouter archify aux dépendances npm de `site/` et le lancer depuis `just check-docs`** :
  écarté. `just check-docs` doit rester hors réseau dans la Cage et ne pas installer d'outil de
  rendu ; la validation du build appartient au build Docker, comme `astro build`.
- **Committer les SVG exportés à la place d'archify** : écarté. Les thèmes clair et sombre et la
  lisibilité à 390 px doivent être régénérés depuis une source unique versionnée, avec un rendu
  déterministe (deux builds produisent le même SHA).
- **Vérifier les mises à jour d'archify au build** : écarté. Le build doit être reproductible hors
  ligne ; la version est épinglée et la montée se fait par un changement explicite du `Dockerfile`.

Consequences : le build Docker du site a besoin du réseau pour installer `archify@3.3.5` en plus de
`npm ci`, mais l'image finale nginx reste statique et légère. Une montée d'archify se fait dans le
`Dockerfile` avec réexport des schémas ; la dépendance est tracée ici pour `#325` et `#326`.
