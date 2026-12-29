---
globs:
  - site/src/archify/**
  - site/src/components/TicketLoop.astro
  - site/src/components/MarkdownContent.astro
  - site/scripts/archify.mjs
  - Dockerfile
---

# Learn : island de la boucle d'un ticket et schémas archify au build

## Ce que ça fait

La page « La boucle d'un ticket » reçoit un island en six étapes (ticket prêt, boucle du gate,
verify, review, PR prête ou brouillon, borne atteinte et branche sauvée), navigable avec
Précédent / Suivant, les flèches du clavier et des points d'étape ; chaque étape surligne les
états concernés du SVG archify. Sans JavaScript, le SVG statique et la prose des six étapes
restent lisibles.

Les étapes et leurs bornes viennent de la table typée `site/src/archify/ticket-loop.ts` ; un test
compare ses bornes aux constantes du code (`MAX_GATE_FIXES`, `MAX_VERIFY_SENDS`,
`MAX_REVIEW_ROUNDS`) et refuse une source `*.lifecycle.json` qui divergerait de la table, donc
jamais éditée à la main. Le build Docker du site valide puis exporte les SVG avec archify 3.3.5
(`ARCHIFY_UPDATE_CHECK_DISABLED=1`, hors réseau, sans Chrome), sans que `just check-docs` ni
`harness/` ne dépendent d'archify (ADR 0041, avec l'ADR 0039 pour le build Docker).

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Table typée, bornes comparées aux constantes du code, source archify générée et canary de désynchronisation | `./site/tests/archify-ticket-loop.test.mjs` | vert sur « la table typée de la boucle pilote les bornes et la source archify… (#326) » |
| Island : six étapes, contrôles clavier, points d'étape, surlignage SVG et secours statique sans script | `./site/tests/archify-ticket-loop.test.mjs` | vert sur « l'island de la boucle expose six étapes… (#326) » |
| Build Docker : archify épinglé, validate puis export-svg `--theme both`, jamais dans `just check-docs` | `./site/tests/archify-ticket-loop.test.mjs` | vert sur « le build Docker valide et exporte les sources archify… (#326) » |
| ADR archify au build du site pour les deux schémas Learn | `./site/tests/archify-ticket-loop.test.mjs` | vert sur « un ADR acte archify au build du site… (#326) » |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

La prose de la page (#256), le player Story, la vidéo et le SVG animé d'archify. Le schéma
archify des trois couches (#325) est livré par l'ADR 0039.

## Risques connus

L'export réel des SVG archify n'est exécuté que dans l'image Docker du site (réseau d'installation
npm au build, archify épinglé à 3.3.5) ; `just check-docs` valide la source, la table et le
câblage, pas le rendu navigateur. Les captures des six étapes à 390 px et en desktop, clair et
sombre, restent la preuve visuelle attendue. Le secours statique ne remplace pas l'export
archify en production, il garde seulement la page lisible sans JavaScript ou hors build.
