# Recherche — documentation humaine d'un kit d'agents (état de l'art fin 2026)

**Statut :** sources primaires lues pour archify, pstack, `perfect-docs`, Temporal et Blume ; le reste
vient d'une recherche d'Orchestrator (Neon) du même jour, signalé comme tel.
**Date de consultation :** 2026-12-10.
**Périmètre :** la documentation lue par le mainteneur (souvent sur téléphone) ; les consignes pour
agents (`AGENTS.md`, briefs, skills) ne sont abordées que pour leur frontière avec elle.
**Suite :** amendement du 2026-12-10 de la [refonte de la doc](../specs/2026-12-09-refonte-doc-design.md).

## Résumé

| Question | Réponse |
| :--- | :--- |
| La doc actuelle est-elle lisible par un humain ? | Non : 3,5/10 (revue Neon du 2026-12-10). Elle est écrite par et pour des agents. |
| Que manque-t-il le plus, le fond ou la forme ? | Le fond, à environ 75 % : aucune page n'explique le kit. La section Comprendre est vide. |
| Que font les meilleures pages « comment ça marche » ? | Le problème, puis 3 à 6 concepts en prose simple, puis les étapes en clair, puis la Référence. |
| Quelle forme visuelle ? | Peu de schémas, construits étape par étape, décrits en données typées et vérifiées. |
| Quel outil de site ? | En dernier. Comparer Starlight à Blume avant de migrer. |

## Pourquoi la doc est devenue illisible

1. **Les skills suivies visent un lecteur agent.** `writing-for-agents`, `domain-modeling`, `to-spec`
   et `to-tickets` (Matt Pocock) optimisent la précision et une maison par fait pour un LLM.
   `ARCHITECTURE.md` est volontairement la carte que lisent les briefs.
2. **Seule la partie mécanisable de `perfect-docs` a été appliquée.** Liens, redirections et
   navigation sont vérifiés par `just check-docs` ; l'arc « le problème d'abord » de `learn.md` n'a
   jamais été écrit. ADR 0015 (une règle n'existe que si une machine la vérifie) et STD-027 (revue de
   doc bornée à la contradiction factuelle) laissent la clarté sans propriétaire.
3. **Sédimentation.** `ARCHITECTURE.md` §4 a été touché par une quinzaine de PR de features entre le
   2026-12-08 et le 2026-12-10 ; chaque agent y a greffé son paragraphe (« 7 bis », items de 14 lignes).
4. **Ordre de la spec.** La couche Learn était prévue après la migration Blume (#254), restée en triage.

## Fond

- **Patron des pages de référence.** « How Temporal works » (mis à jour le 2026-10-12) présente
  d'abord chaque pièce en prose, y compris ce qu'elle ne fait pas, puis 15 étapes numérotées
  expliquées en clair, avec une démo interactive à côté. Neon relève le même patron chez Claude Code,
  Restate, Inngest, LangGraph, Dagger et GitHub Actions (non relu ici).
- **`perfect-docs` (`learn.md`)** prescrit cet arc : le problème, le concept, le concept qui marche, ce
  qu'il débloque ; un graphe d'apprentissage sans mention anticipée ; le détail dans des apartés
  repliables. La skill est dans le dossier `in-progress` de `mattpocock/skills` (2026-11-30).
- **pstack `technical-writing`** : un document, un mode Diátaxis ; une idée par phrase ; la référence
  reste sèche, l'explication peut avoir un point de vue.
- **Double audience sans duplication.** Temporal sert chaque page en Markdown brut (suffixe `.md`) et
  publie un `llms.txt` : les agents lisent les mêmes faits, sans page dédiée. Selon Neon, une étude de
  l'ETH Zurich (arXiv 2602.11988, février 2026, non relue ici) trouve qu'un `AGENTS.md` verbeux coûte
  20 à 23 % d'inférence sans gain de réussite.

## Forme

- **Construire le schéma pièce par pièce.** pstack `teach` : au-delà de trois parties, une série de
  schémas où chacun redessine le précédent et ajoute une pièce. Un schéma complet unique est une
  référence, pas une explication. Lister des fonctions et des constantes, c'est de la référence.
- **Schéma = donnée vérifiée.** archify (`tt-a1i/archify`, v3.3.5 du 2026-12-06) : l'agent remplit un
  JSON typé, validé puis compilé de façon déterministe en HTML/SVG ; les extraits de dépôt sont
  épinglés à un commit. C'est le principe retenu pour #325 et #326.
- **Sur téléphone, sobriété.** Selon Neon : Mermaid devient illisible dès qu'un graphe s'élargit ; un
  D2 ou un SVG vertical de six boîtes au plus, et un seul schéma pas à pas, sont plus robustes que le
  scrollytelling.

## Outillage

- **Blume** (Hayden Bleasel, Astro) : `llms.txt`, recherche locale, islands, `blume validate` et
  `blume eval` (un agent répond à des questions avec la doc seule). Sorti mi-2026, déjà en v2.
- **Starlight** (Astro officiel) : même socle, mature, recherche hors ligne Pagefind (selon Neon).
- **docsify** (actuel) : sans build, mais rendu client, CDN externe et mobile sommaire.

Aucun outil ne rend lisible une prose saturée : la migration vient après l'écriture.

## Vérification

- **Mécanisable :** navigation et orphelines, liens et ancres, bornes d'un schéma comparées aux
  constantes du code, absence d'identifiants internes dans le corps d'une page Learn.
- **Non mécanisable :** que le problème parle au lecteur, que le modèle mental tienne, que la page se
  lise à 390 px. Revue humaine avec la grille `perfect-docs` et lecture sur un vrai téléphone.

## Recommandations (ordre de rentabilité)

1. Écrire les trois pages Comprendre sur docsify, sans identifiant interne (#255, #256, #257).
2. Ajouter deux guides pour les interventions sur téléphone (#327, #328).
3. Faire deux schémas pilotés par une table testée (#325, #326).
4. Comparer Starlight et Blume avant de migrer (#254).
5. Relire chaque PR de doc sur un vrai téléphone.

## Sources

- archify : <https://github.com/tt-a1i/archify>
- How Temporal works : <https://docs.temporal.io/encyclopedia/architecture/how-temporal-works>
- `perfect-docs` : `mattpocock/skills`, `skills/in-progress/perfect-docs/` (vendorisé dans
  `.agents/skills/perfect-docs/`)
- pstack : `cursor/plugins`, `harness/pstack/claude-code/skills/` (`teach`, `technical-writing`, `how`)
- Blume : <https://github.com/haydenbleasel/blume>
- Diátaxis : <https://diataxis.fr/>
- Starlight : <https://starlight.astro.build/>
- D2 `steps` : <https://d2lang.com/tour/steps>
- llms.txt : <https://llmstxt.org/>
- Evaluating AGENTS.md (cité par Neon) : <https://arxiv.org/abs/2602.11988>
