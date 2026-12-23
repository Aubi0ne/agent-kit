---
globs:
  - harness/glance.ts
  - harness/core.ts
  - .t3/workflows/dispatch.ts
  - .t3/workflows/lib/t3-cli.ts
  - tests/core.test.ts
  - tests/fixtures/glance/observed.json
  - justfile
---

# Glance : snapshot, `just status` et page HTML en lecture seule

## Ce que ça fait

À chaque tick, `dispatch` projette l'état observé (runs, questions, PR, pause, file par projet) en
un snapshot JSON écrit atomiquement dans `status.json` de l'état local du Home. Le snapshot ordonne
l'action humaine d'abord (questions, PR avec raisons, runs en pause/échoués, `ready-for-human`,
`agent:failed`), puis les runs mourants (étape sans activité > 2 h), l'état du dispatch (pause,
raison, âge, fraîcheur du dernier tick) et la file par projet (WIP utilisé/max, prêts débloqués vs
bloqués). `just status` l'affiche en texte (`--json` rend le snapshot tel quel) et une page HTML
statique d'un seul fichier, sans framework, le sert au téléphone ; si le snapshot est absent ou
date de plus de 5 min, un bandeau le dit au lieu de prétendre un état frais. Le matin, un digest
`Priority: low` part au plus une fois s'il reste une action humaine ou des runs actifs, rien sinon.

## Pilotage et pièges

- `just status` lit le snapshot local (`~/.local/state/home-repo/status.json`) : un snapshot absent
  ou périmé s'affiche avec son bandeau, jamais comme un état frais.
- `just status-page <fichier>` régénère la page HTML statique ; un timer indépendant de T3
  l'appelle au plus toutes les 5 min, puis Traefik la sert en `tailscale-only` sur son
  sous-domaine dédié. `GLANCE_T3_URL` (ou `--t3-url`) règle la base des liens profonds vers T3.
- La vue est strictement en lecture seule : liens profonds vers PR GitHub et runs T3 seulement,
  aucune mutation, aucun nouvel état éditable. Le snapshot n'est qu'une projection de l'état du
  dispatch et de la forge.
- Le digest matinal utilise le journal `notify.json` (`digest:morning:<AAAA-MM-JJ>`, heure locale du
  serveur) : une seule notification par matin, fenêtre [07:00, 10:00).

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Projection pure ordonnée (action humaine, runs mourants, dispatch, file), bandeau absent/périmé, page HTML 1 fichier avec liens profonds, digest matinal conditionnel et journal d'envoi | `just check-core` | tests `glance : …` et `status : …` verts dans `tests/core.test.ts` |
| Chaque tick `dispatch` écrit `status.json` atomiquement, `generatedAt` avance entre deux ticks | `just check-core` | `dispatch : chaque tick écrit status.json atomiquement avec generatedAt qui avance (AC-2)` |
| `just status` texte et `--json` sur snapshot frais, vieilli puis absent | `just check-core` | `status : CLI texte, --json, bandeau absent/périmé et recette just (AC-3)` |
| Version `dispatch@19` alignée et TypeScript des adapters valide | `just check-workflows` | `ok .t3/workflows/dispatch.ts (dispatch)` |
| Cartes et navigation indexées | `just check-docs` | `docs-index : OK` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

- Dashboard éditable, base d'état nouvelle, mutation depuis la vue : liens profonds seulement.
- Grafana/Prometheus, push de progression continue, export OTLP.
- Dead man's switch externe (aucun service tiers) : la fraîcheur du snapshot est le seul signal de
  panne couvert ici.
- Installation du timer systemd et route Traefik de la page : infra du Home, après merge (AC-4).

## Risques connus

- Le snapshot ne vaut que ce que le dernier tick a lu : si `dispatch` s'arrête, `just status` et la
  page le signalent par le bandeau de fraîcheur (au-delà de 5 min), sans autre alerte externe.
- Les runs échoués/arrêtés restent en action humaine 24 h, même si l'humain a déjà traité le sujet
  hors du store T3 ; le snapshot ne réécrit jamais l'état T3.
- La file par projet n'est alimentée que par les ports de tickets qui savent la lire (`files`,
  `github`, `recipe`) ; illisible, elle s'affiche « prêts non lus » plutôt que zéro.
- Le digest matinal suit l'heure locale du serveur et sa fenêtre [07:00, 10:00) : un tick absent
  pendant cette fenêtre ne produit aucun digest ce jour-là.
