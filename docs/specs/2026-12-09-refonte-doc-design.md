# Refonte de la documentation : navigation, Guides, Blume et Learn

**Statut :** validé le 2026-12-09 ; amendé le 2026-12-10 (voir § Amendement du 2026-12-10)
**Portée :** Kit (`docs/`, `scripts/` de la doc, `site/`, `justfile` recette `check-docs`, `tests/docs-*`)
**Décisions liées :** ADR 0015 (une règle n'existe que si une machine la vérifie), STD-027 (doc bornée à la contradiction factuelle), INV-01 (`harness/` sans moteur), #198 (carte, index, sédiment), #200 (site docsify, décision remplacée par l'ADR de T5), #239 (blocs de code supprimés au build)

---

## Amendement du 2026-12-10

Validé par le mainteneur après la recherche [doc humaine, état de l'art](../research/doc-humaine-sota.md)
(revue et recherche d'Orchestrator (Neon), même jour). Le manque est de fond avant d'être de forme ou
d'outil : la section Comprendre est vide et la Référence est écrite pour des agents.

- **Learn avant l'outil.** Les trois pages Learn s'écrivent maintenant, en Markdown sur docsify, sans
  attendre la migration (#255, #256, #257 ne dépendent plus de #254).
- **Prose et schémas séparés.** Chaque page Learn est d'abord une prose complète ; ses schémas
  (#325, #326) arrivent ensuite avec l'outillage du site et restent bloqués par #254.
- **Règles d'écriture Learn.** Arc « le problème d'abord » de `perfect-docs` ; aucun identifiant interne
  dans le corps (`core.*`, `STD-*`, `INV-*`, numéro d'ADR) ; une idée par phrase ; détail en
  `<details>` ; lisible à 390 px.
- **Deux guides de plus** pour les interventions sur téléphone (#327, #328).
- **Outil de site.** #254 compare d'abord Blume et Starlight ; l'ADR nomme l'outil retenu.
- **Visuel.** archify remplace D2 (amendement de #255 et #256 du même jour) ; Mermaid reste hors du site.

## Problème

1. **La doc est « en bordel » vue du site.** La preview Blume publie les 58 pages de `docs/` en vrac dans la barre latérale : 62 % des lignes sont des archives (specs, spikes, research), les 25 ADR s'y empilent, et rien ne dit par où commencer. docsify filtre via `docs/README.md`, Blume non.
2. **Pas de parcours.** Audit `perfect-docs` : un quick start existe, mais ni **Learn** (comprendre les concepts dans l'ordre) ni **Guides** (une tâche par page). Les réponses aux vraies questions (reprendre un run échoué, lever le guard, changer de modèle) sont noyées dans `docs/agents/runs.md` et `models.md`, qui mélangent les modes Diátaxis.
3. **Peu de visuel.** Un seul schéma, en ASCII, dans `ARCHITECTURE.md` §4. Mermaid a été essayé en spike : lisible seulement en TD, rendu générique ; on vise mieux (schéma construit étape par étape, façon pstack `teach`).
4. **La navigation n'est pas vérifiée de bout en bout.** `check-docs-index.mjs` ne contrôle que `docs/agents/` et `docs/features/` : `docs/tickets/` a pu rester sédiment sans alerte.

## Solution

Une navigation **explicite à source unique**, livrée d'abord sur docsify, puis portée telle quelle sur Blume ; des Guides en texte tout de suite ; des pages Learn après la migration, avec leurs schémas directement dans la technologie finale.

- **Lecteurs.** Le site sert l'**humain** (souvent sur téléphone). Les agents lisent le Markdown du dépôt via `AGENTS.md` et les briefs. **Aucun chemin lu par le code ne bouge** (`docs/README.md`, `docs/ARCHITECTURE.md`, `docs/adr/README.md`, `docs/features/`, `docs/agents/*.md`).
- **Cinq sections**, dans cet ordre : **Démarrer** → **Comprendre** (Learn) → **Guides** → **Référence** → **Décisions**.
- **Source unique.** Un manifeste de navigation versionné (`nav.json`, sous `docs/`, créé par #250) déclare sections, libellés courts, sous-groupes et dossiers d'archives. Il génère `docs/README.md` (même mécanique que `just adr-index`) et, après la migration, la barre latérale explicite de Blume. Barre latérale dérivée de l'arborescence écartée : elle imposerait de déplacer des fichiers lus par le code, des préfixes `01-`, et publierait tout `docs/`. Avis concordant d'Orchestrator (Neon), 2026-12-09.
- **Zéro orpheline, pas de quota.** Chaque `.md` publié appartient à une des trois classes du manifeste : **barre latérale**, **sous-index** (les ADR via `docs/adr/README.md`) ou **archives** (`specs/`, `spikes/`, `research/`). Hors classe = échec de `just check-docs`. Aucun plafond chiffré d'entrées : une machine ne juge pas qu'une entrée est de trop.
- **Archives.** Publiées et joignables par URL, hors barre latérale, trouvables par la recherche mais classées sous la doc vivante et exclues de `llms.txt`.
- **ADR.** Une seule entrée dans la barre latérale : l'index généré.
- **Blume** remplace docsify (ADR dédié, porte à sens unique : dépendances npm, build Docker, Node ≥ 22.19). Le dépôt garde son arborescence : le build copie les sources dans un dossier de staging et adapte (`README` → `index`, liens réécrits, frontmatter des archives).
- **Visuel.** Islands Blume alimentés par une table d'étapes typée et vérifiée pour les processus (la boucle d'un ticket), schémas archify pour la structure (les couches) et la boucle. Mermaid reste réservé aux corps de PR ; LikeC4 est reporté.

## User Stories

1. En tant que mainteneur sur téléphone, je veux une barre latérale d'une vingtaine d'entrées en cinq sections, pour savoir par où commencer sans faire défiler 58 pages.
2. En tant que mainteneur, je veux que Démarrer contienne le quick start et le README du Kit, pour lancer un ticket jusqu'à la PR sans rien lire d'autre.
3. En tant que mainteneur, je veux lire les couches Kit / Home / Projet dans une page Learn avec un schéma, pour comprendre ce qui dépend de quoi.
4. En tant que mainteneur, je veux voir la boucle d'un ticket construite étape par étape (implement + gate, verify, review, PR ou échec), pour comprendre où et combien de fois un run se corrige.
5. En tant que mainteneur, je veux une page Learn sur les garde-fous et les preuves (guard, check, verify, risk, gate PR), pour savoir ce que « terminé » veut dire.
6. En tant que mainteneur, je veux un guide « reprendre un run échoué », pour repartir d'une branche sauvée et d'un label `agent:failed` sans fouiller `runs.md`.
7. En tant que mainteneur, je veux un guide « lever le guard sur une PR de harnais », pour appliquer la levée déléguée sans me tromper de conditions.
8. En tant que mainteneur, je veux un guide « changer le modèle d'un rôle », pour modifier `models.json`, régénérer la table et vérifier sans relire toute la référence.
9. En tant que mainteneur, je veux que chaque guide renvoie aux faits de la Référence au lieu de les recopier, pour qu'un fait n'ait qu'une maison.
10. En tant que mainteneur, je veux que `ARCHITECTURE.md` reste la carte de référence, pour que les agents et les briefs continuent de la lire au même chemin.
11. En tant que mainteneur, je veux que `features/`, `ops/`, `GLOSSARY.md` et `standards/` soient rangés en Référence, pour garder cinq sections de premier niveau.
12. En tant que mainteneur, je veux qu'`AGENTS.md` et les skills restent hors du site, avec un lien GitHub, parce que ce sont des consignes d'agent et non de la doc.
13. En tant que mainteneur, je veux une seule entrée « Décisions » qui ouvre l'index des ADR, pour ne pas noyer la navigation sous 25 pages.
14. En tant que mainteneur, je veux retrouver une spec ou un spike par la recherche ou par un lien, sans qu'ils encombrent la barre latérale.
15. En tant que mainteneur, je veux que les archives passent sous la doc vivante dans la recherche, pour que la réponse actuelle sorte en premier.
16. En tant qu'agent lisant `llms.txt`, je veux n'y trouver que la doc vivante, pour ne pas prendre une spec livrée pour une consigne.
17. En tant qu'agent, je veux que `docs/README.md` reste lisible tel quel sur GitHub, pour naviguer sans le site.
18. En tant que mainteneur, je veux qu'ajouter une page sans la classer fasse échouer `just check-docs`, pour qu'aucune page ne devienne orpheline.
19. En tant que mainteneur, je veux qu'un `docs/README.md` modifié à la main ou désynchronisé du manifeste fasse échouer `just check-docs`, pour garder une seule source.
20. En tant que mainteneur, je veux que la navigation soit refondue sur docsify avant Blume, pour en profiter sans attendre la migration.
21. En tant que mainteneur, je veux que les anciennes URL docsify redirigent après la migration, pour que les liens partagés marchent encore.
22. En tant que mainteneur, je veux que les blocs de code et les liens soient vérifiés au build Blume, pour ne pas republier un site amputé (#239).
23. En tant que mainteneur, je veux que les bornes affichées par le schéma de la boucle (3 corrections de gate, 1 de verify, 3 tours de review) soient vérifiées contre les constantes du code, pour que le schéma ne mente pas quand une borne change.
24. En tant que mainteneur, je veux relire la prose des Guides et des pages Learn en PR avec la grille `perfect-docs`, parce qu'aucune machine ne juge l'ordre de lecture ni la clarté.

## Décisions d'implémentation

### Navigation (T1)

- Le manifeste est un JSON (le Kit n'a pas de `package.json`, les scripts de doc sont du Node sans dépendance). Il porte, pour chaque section : son titre, ses entrées (chemin, libellé court, sous-groupe facultatif) ; et à part : les sous-index et les dossiers d'archives.
- Une entrée peut être un lien externe (GitHub) : c'est le cas d'`AGENTS.md` et des skills.
- `docs/README.md` devient un fichier **généré** depuis le manifeste par une recette dédiée, avec un mode `--check` branché dans `check-docs`. Il garde une courte intro générée et reste un Markdown navigable.
- Le générateur de sidebar docsify lit toujours `docs/README.md` : aucun changement de docsify n'est nécessaire pour livrer T1.
- `check-docs-index.mjs` passe du contrôle de deux dossiers à la règle des trois classes sur tous les `.md` publiés, y compris ceux hors `docs/` que le manifeste référence.
- Placement : Démarrer = quick start + README du Kit ; Comprendre = pages Learn (vide jusqu'à T6) ; Guides = guides ; Référence = `ARCHITECTURE.md`, sous-groupes « Contrats agents » (`docs/agents/`), « Features », « Ops », plus `GLOSSARY.md` et `standards/CODING_STANDARDS.md` ; Décisions = index des ADR.
- Nouveaux dossiers sous `docs/` : `guides/` et `learn/`.

### Guides (T2-T4)

- Une tâche par page, forme `perfect-docs` `guides.md` : le problème, les étapes, le résultat vérifiable. Aucun fait recopié : chaque fait (labels, conditions de levée, champs de `models.json`) est lié à sa maison en Référence.
- Si une page de Référence contient du pas-à-pas qui migre vers un guide, il en sort dans le même changement (une maison par fait).

### Blume (T5)

- Un ADR « Blume remplace docsify » remplace la décision prise dans #200. Il pose l'outil, la chaîne de build du site et ses dépendances isolées dans `site/` (son propre `package.json` et lockfile), le build Docker et Node ≥ 22.19 ; le cœur du Kit reste sans `package.json`.
- Staging au build : copie des sources publiées, `README` → `index`, réécriture des liens sortant du périmètre publié vers GitHub, frontmatter injecté sur les archives (`ai.exclude: true`, `search.boost` < 1, valeur de départ 0,3).
- Barre latérale Blume explicite (`navigation.sidebar`) générée depuis le manifeste ; jamais `sidebar.hidden` sur les archives (il les retirerait de la recherche).
- Liens « Edit on GitHub » et date de dernière modification issue de git désactivés tant que le staging pointe des chemins non suivis.
- Vérification au build par `blume validate --strict` (liens, ancres, sidebar) ; contrat d'URL conservé (`site/urls.txt` + redirections, check n° 5 de `perfect-docs`), redirections des anciennes URL docsify.
- `check-docs` reste hors réseau dans la Cage : les contrôles du manifeste et des orphelins ne dépendent pas de Blume ; le build Blume tourne dans l'image Docker.

### Learn (T6-T8)

- Ordre du graphe d'apprentissage : les 3 couches → la boucle d'un ticket → garde-fous et preuves. Chaque concept a sa maison avant sa première mention.
- Prose d'abord, sur docsify, selon les règles d'écriture de l'amendement du 2026-12-10 ; schémas ensuite.
- Les couches : schéma archify (remplace D2), source versionnée, rendu au build du site (#325).
- La boucle : six étapes en texte dans la page (#256), puis island construit étape par étape (prototype validé en session : 6 étapes, deux dispositions horizontale et verticale sous 520 px, couleurs du thème). Les étapes et leurs bornes viennent d'une table typée ; un test compare ses bornes aux constantes du code (`MAX_GATE_FIXES`, `MAX_VERIFY_SENDS`, `MAX_REVIEW_ROUNDS`). La table vit côté site ou adapter, jamais dans `harness/` si cela y ajoutait une dépendance (INV-01).
- `ARCHITECTURE.md` n'est pas découpé : les pages Learn enseignent et renvoient à la carte.

## Stratégie de tests et vérification

- Le plus haut point d'ancrage : **`just check-docs`**. Les nouveaux contrôles s'y branchent, avec leurs tests dans `tests/docs-*.test.mjs` sur des arbres de fixtures temporaires (art antérieur : `tests/docs-index.test.mjs`, `tests/adr-index.test.mjs`, `tests/docs-site.test.mjs`).
- Un bon test observe la sortie (erreurs listées, fichier généré) d'un arbre de fixtures, jamais les fonctions internes. Canaries rouge→vert : page non classée, `docs/README.md` désynchronisé, entrée du manifeste vers un fichier absent.
- T5 : build Docker vert, `blume validate --strict` vert, preuve `/verify` = captures du site (desktop et 390 px) montrant la barre latérale en cinq sections, une archive trouvée par la recherche, une ancienne URL redirigée, un bloc de code rendu. Vérifier le contenu des pages, pas seulement le code HTTP.
- T7 : test de la table d'étapes contre les constantes ; capture de l'island à chaque étape.
- Prose (T2-T4, T6-T8) : revue humaine en PR avec la grille `perfect-docs` (`style.md`) ; aucun critère machine ne la remplace.

## Découpage

Tickets atomiques, sans issue chapeau (`docs/agents/specs.md`) :

| # | Ticket | Bloqué par | Label |
| :--- | :--- | :--- | :--- |
| #250 | Manifeste de navigation, `docs/README.md` généré, contrôle de synchro et des orphelins, cinq sections | #198, #249 (cette spec) | `ready-for-agent` |
| #251 | Guide : reprendre un run échoué | #250 | `ready-for-agent` |
| #252 | Guide : lever le guard sur une PR de harnais | #250 | `ready-for-agent` |
| #253 | Guide : changer le modèle d'un rôle | #250 | `ready-for-agent` |
| #254 | Comparatif Blume / Starlight, ADR et migration du site | #250, #239 | `needs-triage` |
| #255 | Learn : les 3 couches (prose) | — | `needs-triage` |
| #256 | Learn : la boucle d'un ticket (prose, 6 étapes) | #255 | `needs-triage` |
| #257 | Learn : garde-fous et preuves | #256 | `needs-triage` |
| #325 | Learn : schéma archify des 3 couches | #254, #255 | `needs-triage` |
| #326 | Learn : island archify de la boucle | #254, #256 | `needs-triage` |
| #327 | Guide : débloquer un run depuis son téléphone | — | `needs-triage` |
| #328 | Guide : relire une PR brouillon « À regarder » | — | `needs-triage` |

## Hors périmètre

- Déplacer ou renommer un fichier lu par le code, les briefs ou `AGENTS.md`.
- Réécrire les specs, spikes et research (archives datées).
- Supprimer `docs/tickets/` : c'est #198 (AC-5).
- Les guides au-delà des trois retenus (mise à jour d'un skill vendorisé, ajout d'une carte feature) : tickets ultérieurs si le besoin se répète.
- LikeC4 et tout schéma d'architecture « as code » au-delà d'archify.
- Mermaid dans le site.
- MCP et mode serveur de Blume : le site reste statique.

## Notes

- Grilling mené le 2026-12-09 (Q1-Q18), avis d'Orchestrator (Neon) intégrés : sidebar explicite, sens de génération manifeste → index, frontmatter des archives, `blume validate --strict`.
- 2026-12-10 : amendement (Learn avant l'outil, prose et schémas séparés, comparatif Starlight), voir en tête.
- Preview de comparaison (spike, purgée après 72 h) : Blume 2.2.7 retenu pour le rendu, la recherche, `llms.txt` et les islands ; coût connu : 757 paquets et Mermaid limité au MDX.
