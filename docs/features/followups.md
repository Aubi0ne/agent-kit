---
globs:
  - harness/followups.ts
  - harness/followup-state.ts
  - harness/pr-link.ts
  - harness/notify.ts
  - scripts/pr-link.mjs
  - .t3/workflows/after-merge.ts
  - .t3/workflows/dispatch.ts
  - .t3/workflows/ticket-to-pr.ts
  - .t3/workflows/lib/t3-cli.ts
---

# Tâches de suivi d'une PR : `rework`, `refresh` et `after-merge`

## Ce que ça fait

Le tick de `dispatch` relit l'état de la forge avant de démarrer un nouveau ticket. Trois tâches
courtes et idempotentes suivent une PR déjà ouverte :

- `rework` : un check requis échoue sur la tête d'une PR `agent:pr-open`. Le run corrige seulement
  cet échec, repasse `just guard && just check` et `just verify` machine, puis pousse un commit
  normal. Clé `(PR, SHA de tête, check)`, un seul rework à la fois par PR. Au 3e échec du même
  check, aucun run : `ready-for-human` et commentaire nommant le check et les deux essais.
- `refresh` : la branche d'une PR `agent:pr-open` est en retard sur sa base et aucun check requis
  n'est rouge (un rework reste prioritaire). Refresh paresseux : au plus **un** candidat par tick
  et par Projet (ADR 0036). Le candidat est une PR en retard (`behindBy > 0`), sans conflit, sans
  check requis en échec, sans refresh/rework actif ; un brouillon n'est candidat que s'il porte le
  label humain `merge-next`. Priorité au label `merge-next` (plusieurs → plus ancien numéro), sinon
  la plus ancienne PR prête (non brouillon) ; un état illisible ne déclenche aucun refresh et les
  autres PR en retard attendent leur tour. Sans agent : le run fusionne mécaniquement la base
  courante dans la branche (`git merge --no-edit`, jamais de rebase) et pousse le commit de merge
  en fast-forward — la CI repart sur une tête à jour et le merge redevient possible sans geste
  manuel. Clé `(PR, SHA de tête, SHA de pointe de base)`, un seul refresh à la fois par PR ; quand
  la base avance, la clé change et un nouveau refresh redevient lançable.
- `after-merge` : la PR d'une issue `agent:pr-open` est mergée. Le run ferme l'issue si besoin,
  retire `agent:pr-open`, enrichit le journal du merge et notifie le prochain ticket prêt (ntfy via
  `NTFY_TOPIC_URL` ou `NTFY_URL` de `~/.t3/service.env`, sinon journal seul). Chaque ligne de
  `merges.jsonl` (append-only, hors dépôt) porte, en plus des champs existants, `project`, `title`,
  `url`, `mode` (`auto`|`human`), `risk`, `proofLevel` et les signaux booléens `visible` (règle de
  `cliff.toml`), `ui` (diff touchant `shots.uiPaths` du Projet) et `unproven` (`Non prouvé` non vide
  et non neutre). Le mode `auto` vient de la trace locale append-only laissée par la tâche
  `auto-merge` (`followups/auto-merge.jsonl`, via `recordAutoMergeTrace`), sinon `human` ; titre,
  risque, preuve ou corps absents/illisibles dégradent en `unknown`/`false` sans faire échouer la
  tâche. La notification ntfy reste en priorité 2 et porte `projet · titre · auto|humain · risque`
  avec un lien cliquable (`Click`) et la mention « mergé, prochain ticket prêt : #N » ; un échec
  d'envoi ntfy laisse le journal seul et ne bloque pas `after-merge`.
  Une escalade remplace `agent:pr-open` par `ready-for-human` : l'issue fermée par le merge humain
  reste suivie pour `after-merge` seulement, qui retire alors les deux labels. Un run qui n'a pas
  abouti (label encore là une heure après le merge) est rejoué une fois, uniquement si l'issue est
  fermée. Rejeu et rattrapage s'arrêtent à 14 jours ; un merge de plus de 24 h ne remplit que le
  journal. Sans agent ni code du Projet, la tâche tourne sur l'hôte même si `sandbox.required: true`.

`rework` ne rebase jamais, ne change jamais la base et ne force-pushe jamais ; un conflit est
commenté (branche à rebaser) puis escaladé. `refresh` ne résout jamais un conflit non plus : la
fusion est avortée, l'arbre reste propre, et le même commentaire de conflit escalade à un humain.
Aucune des trois tâches ne merge, n'active l'auto-merge ni ne ferme une PR. Un rework ou un refresh
en attente passe avant un nouveau `ticket-to-pr` dans le WIP.
Décisions : [ADR 0025](../adr/0025-un-run-n-attend-jamais-l-humain.md),
[ADR 0029](../adr/0029-refresh-mecanique-des-branches-en-retard.md),
[ADR 0036](../adr/0036-refresh-paresseux-candidat-unique.md),
[ADR 0038](../adr/0038-suivis-d-un-projet-sandboxe.md).

## Frontière PR interactive / boucle automatique

La boucle automatique ne suit que les issues qui portent `agent:pr-open` : une PR ouverte dans un
thread interactif (`gh pr create`) sur une branche `feat/*` ou `docs/*` reste invisible pour les
suivis. `agent:pr-open` est un **consentement explicite** : il arme `rework`, qui pousse des commits
sur la branche (en Cage si le Projet l'exige, sinon en `full-access` sur l'hôte). Il n'est jamais inféré d'un
`Closes #N` ni posé par le tick.

Le geste explicite est `just pr-link <pr>` (cœur pur dans `harness/pr-link.ts`, recette dans le
`justfile`, CLI `scripts/pr-link.mjs`) :

- il vérifie PR `OPEN`, même dépôt, `!isCrossRepository`, auteur `OWNER`/`MEMBER`/`COLLABORATOR` ;
- il résout l'issue depuis le corps (`Closes`/`Fixes`/`Resolves`) et le lien officiel
  `closingIssuesReferences`, jamais depuis les commentaires, et exige **une** issue ouverte du
  même dépôt (`--issue #N` pour forcer) ;
- il appelle `ticketPort.linkPr` (`+agent:pr-open`, `-agent:in-progress`, `-ready-for-agent`),
  idempotent : label déjà présent ou clé locale `linked:<PR>` déjà là → aucune écriture, aucun
  second commentaire ;
- il sort en code non nul avec un message explicite sur fork, PR fermée ou mergée, 0 ou plusieurs
  issues, issue fermée ou auteur hors allowlist.

La clé `linked:<PR>` vit dans `handled` de `followups/<projet>.json` (même format que les autres
suivis). Elle empêche de re-poser `agent:pr-open` après un retrait humain ou une escalade
`ready-for-human` : le geste humain n'est jamais combattu. **Détachement** : retirer
`agent:pr-open` de l'issue ; pour réarmer le suivi, reposer le label à la main ou retirer la clé
`linked:<PR>` puis relancer `just pr-link <pr>`.

Un échec de `link-ticket` dans `ticket-to-pr` (après un retry court) n'échoue pas le run
(`ticketLinked: false`) : une alerte best-effort part sur ntfy et dans le journal local
`~/.local/state/home-repo/followups/links.jsonl` (même schéma que `merges.jsonl`), avec l'URL de la
PR et `just pr-link <pr>`.

Le tick de `dispatch` **signale sans jamais modifier** toute PR ouverte qui ferme une issue sans
label `agent:*` : alerte ntfy dédoublonnée par `(PR, tête, date)` (`updatedAt` de la PR), qui
rappelle `just pr-link <pr>`. Une PR déjà rattachée (`linked:<PR>`) n'est pas signalée. Aucun
rattachement automatique : le tick ne pose ni ne retire de label.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Check rouge → un rework par clé, deux ticks sur le même état n'en lancent qu'un ; 3e échec → `ready-for-human` sans run ; merge → un `after-merge` ; conflit → commentaire sans rebase | `just check-core` | `followups : …` verts dans `tests/core.test.ts` |
| Worktree sur la branche de la PR, push normal : un non-fast-forward échoue, aucun force | `just check-core` | `rework : worktree sur la branche de la PR, push normal sans force` |
| Retard sur la base sans check rouge → un refresh par clé (PR, tête, base), check rouge prioritaire, run actif ou place manquante → attente ; retard lu par compare, en best-effort | `just check-core` | `followups : PR en retard…`, `followups : check rouge prioritaire…`, `followups : refresh bloqué…`, `followups : lecture de la forge, retard…` |
| Refresh paresseux : N PR en retard → un seul refresh par tick et par Projet ; `merge-next` prioritaire, plus ancienne prête par défaut, brouillon seulement labelé ; conflit, check rouge, run actif ou état illisible → PR écartée, la suivante éligible prend la place ; aucun check requis → liste vide lisible ; suivante après merge ; lecture `isDraft`/labels, clé et arguments inchangés | `just check-core` | `followups : refresh paresseux — N PR en retard…`, `followups : refresh paresseux — merge-next prioritaire…`, `followups : refresh paresseux — état illisible…`, `followups : lecture de la forge — isDraft/labels lus…`, `followups : tick sur faux gh/t3 — un seul refresh…` |
| Fusion mécanique : base fusionnée puis branche à jour ; conflit avorté, arbre propre, tête inchangée ; échec sans conflit distinct ; aucun `ci-setup` payé pour rien | `just check-core` | `refresh : mergeBase fusionne la base à jour…`, `refresh : mergeBase en conflit avorte…`, `refresh : mergeBase sans identité git rend une erreur distincte du conflit`, `refresh : createBranchWorktree sans setup ne lance pas ci-setup` |
| Un rework ou un refresh en attente passe avant un nouveau ticket | `just check-core` | `followups : un rework en attente passe avant un nouveau ticket`, `followups : un refresh en attente passe avant un nouveau ticket et consomme la place` |
| `pr-link` : résolution PR → issue (corps + lien officiel, jamais commentaires), refus fork / PR fermée ou mergée / 0 ou N issues / issue fermée / auteur hors allowlist | `just check-core` | `pr-link : résolution pure PR → issue…`, `pr-link : refus explicites gh injecté…` |
| `pr-link` idempotent : deux exécutions → un seul edit, un seul commentaire ; clé `linked:<PR>` respecte retrait humain et escalade `ready-for-human` | `just check-core` | `pr-link : gh injecté, lien idempotent…`, `tickets github : linkPr est idempotent quand agent:pr-open est déjà présent…` |
| Échec `link-ticket` : run abouti `ticketLinked: false`, retry court, alerte ntfy + journal `links.jsonl` nommant URL et `just pr-link <pr>` | `just check-core` | `followups : alerte d'échec link-ticket…`, `workflow ticket-to-pr : le générateur…` (cas `linkFails`) |
| Tick : PR ouverte fermant une issue sans `agent:*` → alerte seule dédoublonnée par `(PR, tête, date)`, aucune mutation | `just check-core` | `pr-link : lecture des PR ouvertes non rattachées…`, `notify : PR ouverte fermant une issue sans label agent:*…` |
| `after-merge` enrichi : forge factice → journal `project`/`title`/`url`/`mode`/`risk`/`proofLevel`/`visible`/`ui`/`unproven` en append-only ; champs absents → `unknown`/`false` ; mode `auto` depuis la trace `auto-merge`, sinon `human` | `just check-core` | `followups : after-merge enrichit le journal depuis une forge factice, append-only`, `followups : signaux à tester — visibilité cliff.toml, diff UI et Non prouvé non vide`, `followups : mode auto reconnu depuis la trace auto-merge, human par défaut et champs absents dégradés` |
| Notification ntfy d'après-merge : priorité 2, `projet · titre · auto/humain · risque`, lien cliquable `Click` et prochain ticket prêt conservé ; échec ntfy → journal seul | `just check-core` | `followups : notification ntfy after-merge priorité 2, lisible, cliquable, prochain ticket conservé`, `followups : échec d'envoi ntfy non bloquant, journal seul écrit` |
| `after-merge` d'un Projet sandboxé, d'une issue escaladée ou manqué : lancé sans Cage, rejoué une fois, jamais sur une issue rouverte ni après 14 jours | `just check-core` | `followups : after-merge manqué…`, `followups : issue escaladée puis mergée…`, `workflow after-merge : …` |
| Versions `rework@3`, `refresh@3`, `after-merge@4`, `ticket-to-pr@30`, `dispatch@23` alignées | `just check-workflows` | `ok` sur les workflows |
| Cartes et ADR indexées, liens valides | `just check-docs` | `docs-index : OK` |

## Hors périmètre

Le déclencheur « nouveau commentaire de review » (après #106 AC-1 et #195), le merge automatique,
la merge queue native GitHub (indisponible sur un dépôt public personnel, ADR 0029), le
rattachement automatique d'une PR au tick (`agent:pr-open` est un consentement explicite), les PR
de fork (`isCrossRepository`, refusées) et le mode « spec » (branche d'intégration). Les questions
`ask` de `pr.gate: human` restent inchangées (dette assumée de l'ADR 0025).

## Risques connus

- Seule la forge GitHub est lue : un Projet GitLab ne déclenche encore ni `rework`, ni `refresh`,
  ni `after-merge` — la mise à jour d'une branche en retard y reste manuelle.
- Sur un Projet `sandbox.required: true`, `rework` ne lit que les journaux de GitHub Actions ; pour
  un autre service de CI, l'agent doit reproduire l'échec sans son journal.
- Chaque tick ne rafraîchit qu'une PR candidate par Projet (label `merge-next` prioritaire, sinon
  la plus ancienne prête) : les autres PR en retard attendent leur tour, et chaque refresh relance
  une CI complète sur sa tête.
- La mémoire locale des tentatives vit dans `stateDir()` ; sa perte relance au plus deux reworks
  avant l'escalade, jamais deux runs sur la même clé.
