# Runs observables

**Statut :** brouillon — les arbitrages de la section « Questions ouvertes » restent à trancher
**Portée :** lecture du store T3, projection pure dans le harnais, journal métier dans l'état runtime
du Home ; aucun changement de T3, des workflows ni du comportement d'un run
**Décisions liées :** ADR 0001 (harness indépendant du moteur), 0008 (forge en couche), 0009 (contrats
d'adapter), 0010 (Kit et Home séparés), 0014 (routage des modèles), 0015 (preuves et guardrails),
0019 (T3 orchestre, Sandcastle exécute), 0020 (PR d'abord), 0022 (fallback à l'exécution), 0025 (un run
n'attend jamais l'humain)
**Recherche :** [observabilité SOTA](../research/observabilite-sota.md)

---

## Problème

Un opérateur ne peut pas répondre simplement à « pourquoi ce run attend-il ? », « combien de temps a
pris `implement` sur les 20 derniers runs ? » ou « quel modèle a réellement tourné ? » sans fouiller
T3, GitHub et les logs à la main.

Le store T3 contient déjà les faits durables : **87 runs `ticket-to-pr` depuis le 2026-11-26**, leurs
étapes, leurs tentatives, leurs statuts et l'URL de PR. Mais rien ne les agrège, rien ne les corrèle à
l'issue et à la PR, et l'API n'est pas filtrée par projet. Le fichier de traces ne sauve pas la mise :
il garde ~2 h 40 en charge, ne contient ni issue, ni PR, ni modèle, ni token, et mélange plusieurs
workflows sous un même `traceId`.

Trois angles morts aggravent le constat :

1. **Cage** : en mode Sandcastle (ADR 0019), l'agent n'a ni `threadId` T3 ni span agent. T3 voit le
   `step()` qui l'entoure, pas ce qui s'y passe.
2. **Échecs** : `record-findings` ne s'exécute qu'après succès de la review et de la vérification
   finale. Un run échoué, annulé ou stoppé n'existe pas dans `ReviewRecord`.
3. **Modèle réel** : les faits journalisés portent le modèle **configuré** (`modelsByRole`), pas le
   fallback réellement utilisé après un `usage_limit` (ADR 0022).

Enfin, le coût en tokens n'est pas mesurable aujourd'hui : Sandcastle ne remonte `usage` que pour
Claude Code, et notre driver appelle `sandcastle.opencode(...)`. OpenCode Go est un quota, pas une
facture en dollars.

## Solution

Deux sources durables, une seule vue :

1. **Le store T3**, lu par un adapter fin (`t3 workflow list/show --json`), donne les runs hôte, leurs
   étapes, leurs tentatives, l'issue et la PR.
2. **Un journal métier append-only du harnais**, dans l'état runtime du Home, couvre ce que T3 ne voit
   pas : runs Cage, échecs, décisions de gate, bascules de modèle, durées du step agent.

`just runs` affiche la liste filtrée (projet, période, workflow), `just run <id>` la chronologie
détaillée. Les deux sortent en tableau lisible et en `--json`. Tout ce qui n'est pas mesuré s'affiche
`unmeasured` : jamais `0`, jamais une estimation silencieuse.

Aucun second système de mesure : `weekly-retro` est enrichi avec le même agrégateur, pas doublé.

## Récits utilisateur

1. En tant qu'opérateur, je veux lister les runs récents d'un projet, afin de voir d'un coup d'œil ce
   qui tourne, ce qui attend et ce qui a échoué.
2. En tant qu'opérateur, je veux filtrer par workflow (`ticket-to-pr`, `dispatch`, `weekly-retro`),
   afin que les ticks de dispatch ne noient pas les runs qui m'intéressent.
3. En tant qu'opérateur, je veux filtrer par période (`--since 7d`), afin de ne regarder que la
   semaine écoulée.
4. En tant qu'opérateur, je veux voir pour chaque run l'issue d'origine, la PR ouverte et le statut
   final, afin de relier le travail au ticket.
5. En tant qu'opérateur, je veux voir la durée totale et la durée par étape, afin d'identifier
   l'étape qui bloque.
6. En tant qu'opérateur, je veux voir le nombre de tentatives par étape, afin de distinguer un run
   fluide d'un run qui a bouclé sur les gates.
7. En tant qu'opérateur, je veux voir le modèle demandé et le modèle réellement exécuté (ou
   `unmeasured`), afin de vérifier que le routage et le fallback ont fait ce qu'ils annoncent.
8. En tant qu'opérateur, je veux voir la décision du gate PR, son rayon d'impact et sa raison, afin de
   comprendre pourquoi une PR est prête ou en brouillon (ADR 0020).
9. En tant qu'opérateur, je veux voir les runs Cage avec leur session Sandcastle, afin que l'isolation
   ne rende pas un run invisible.
10. En tant qu'opérateur, je veux qu'un run échoué ou annulé apparaisse dans la vue, afin de ne pas
    dépendre du seul chemin heureux.
11. En tant qu'opérateur, je veux `just run <id>` avec la chronologie des étapes et leurs horodatages,
    afin de reconstituer un run sans ouvrir T3.
12. En tant qu'opérateur, je veux une sortie `--json` stable, afin de la consommer dans un script ou
    une rétro.
13. En tant qu'opérateur, je veux que les secrets et chemins sensibles soient masqués avant toute
    écriture ou export, afin de ne pas créer une fuite en instrumentant.
14. En tant que mainteneur, je veux un journal append-only avec rotation mensuelle et purge à 90
    jours, afin que l'observabilité ne devienne pas une base de données à administrer.
15. En tant que mainteneur, je veux un canary de schéma T3, afin qu'une évolution de T3 fasse échouer
    le contrôle au lieu de rendre la vue silencieusement fausse.
16. En tant que mainteneur, je veux que la projection soit du code pur testé sur fixtures, afin de ne
    pas dépendre de T3 en test.
17. En tant que mainteneur, je veux un seul agrégateur réutilisé par `weekly-retro`, afin de ne pas
    maintenir deux définitions d'un « run réussi ».
18. En tant qu'opérateur, je veux voir `unmeasured` plutôt qu'un zéro, afin de savoir ce que
    l'instrument ne mesure pas encore.

## Décisions d'implémentation

### Sources et frontière

- **Adapter T3** : toute lecture de T3 passe par `.t3/workflows/lib/t3-cli.ts` (ADR 0001, 0009). Le
  cœur ne connaît ni `t3`, ni SQLite.
- **Source primaire** : `t3 workflow list --tag <workflow> --json`, puis `t3 workflow show <runId>
  --json` pour le détail. On ne lit pas `statev2.sqlite` par défaut. Si un champ manque à l'API, une
  lecture SQLite en `readOnly` est un secours documenté, avec canary de schéma.
- **Filtre par défaut** : `ticket-to-pr`. `dispatch` est disponible explicitement, jamais mélangé.
- **Limite** : `t3 workflow list` plafonne à 500 runs ; le filtre par tag et par période est appliqué
  avant la limite.

### Corrélation

- **Clé pivot** : `runId`. Il mène à l'issue par `resolve.result.value.ticketUrl` (le `subject` du run
  est écrasé par l'URL de PR en fin de run), aux étapes par `workflow_steps`, à la PR par le résultat
  de `push-and-pr` (ou par la branche sur la forge).
- **Mode** : `host` ou `cage`. En Cage, `threadId` est absent ; la session Sandcastle est l'identifiant
  disponible.
- **Modèle** : `modelRequested` vient du routage ; `modelActual` vient des faits du run quand ils
  existent, sinon `unmeasured`.
- **Coût** : `unmeasured` tant qu'un spike n'a pas prouvé la disponibilité de `usage`.

### Journal métier

- **Emplacement** : `~/.local/state/home-repo/events/runs-YYYY-MM.jsonl`, à côté de
  `quota-cooldowns.jsonl` et de `runs/`. Jamais dans le Home Repo, qui est un dépôt Git.
- **Événements** : `run.started`, `step.finished`, `model.fallback`, `gate.decided`, `run.finished`,
  `run.failed`. Chacun porte `runId`, `project`, `workflow`, `version`, `mode`, l'horodatage et les
  attributs utiles.
- **Écriture** : append-only, une ligne JSON par événement, jamais de réécriture.
- **Masquage** : `redactSecrets` est durci avant écriture pour couvrir aussi le `userinfo` d'URL
  (`https://user:token@`), `Cookie`, `X-Api-Key`, JWT et les URL de topic de notification (STD-040).
  Un test de non-régression vérifie chaque motif.
- **Rétention** : rotation mensuelle, purge à 90 jours, jamais de suppression d'un fichier qui contient
  un run actif.
- **Idempotence** : un événement porte `(runId, step, attempt, kind)` ; un rejeu ne duplique pas la
  ligne.

### Rendu

- **Projection pure** : un module du harnais transforme les objets T3 et les événements en
  `RunSummary` et `RunTimeline`, sans I/O.
- **CLI** : `just runs [--project] [--since] [--workflow] [--json]` et `just run <id> [--json]`.
- **Tableau** : issue, statut, durée, étape courante ou en échec, tentatives, PR. Tri par date
  décroissante.
- **Chronologie** : étapes dans l'ordre, durée, tentative, modèle demandé/réel, résultat lisible.
- **Erreurs** : T3 absent ou en échec → message explicite et code de sortie non nul, jamais une liste
  vide silencieuse.

### Rétro

- `collectRetroFacts` consomme le même agrégateur : durées p50/p90, taux d'échec par étape, retries,
  bascules de modèle, `unmeasured`.
- Aucun digest parallèle : la rétro garde son rôle et sa cadence.

### Export et OTLP

- **Différé**. Un export OTLP n'a de sens que si un collecteur réel existe. Quand ce sera le cas, il
  sera un consommateur aval du journal, derrière un adapter versionné, avec un mapping `gen_ai.*`
  épinglé (statut Development) et un masquage obligatoire.

## Décisions de test

- **Bon test** : il vérifie le comportement observable (une ligne de sortie, un JSON, un code de
  sortie), pas la structure interne de la projection.
- **Projection pure** : tests sur fixtures JSON anonymisées issues de vrais runs T3 (run complet, run
  en échec, run Cage, run sans PR). Aucun réseau, aucun T3.
- **Adapter T3** : un faux `t3` sur le `PATH` (même motif que les tests de `sync-workflows`) vérifie les
  arguments, le filtre par tag, la limite et la remontée d'erreur.
- **Canary de schéma** : un test échoue si les champs attendus de `workflow_runs`/`workflow_steps`
  disparaissent du contrat de l'adapter.
- **Journal** : test d'idempotence, de rotation, de purge et de masquage (motifs secrets).
- **Carte de feature** : une carte dans `docs/features/` déclare la commande qui prouve le comportement, et
  `just features` la refuse si elle n'est pas exécutable.
- **Preuve manuelle** : `just runs --project agent-kit --since 7d` sur les données réelles, puis
  `just run <id>` sur un run `waiting`, doit expliquer l'attente sans ouvrir T3.

## Hors périmètre

- Dashboard web, Grafana, OTLP exporté, métriques temps réel.
- Estimation ou facturation des coûts ; comparaison de modèles.
- Parsing de `server.trace.ndjson` comme source de run (seulement un diagnostic de latence optionnel,
  avec avertissement de rétention).
- Modification de T3, des workflows ou du contrat `harness.json`.
- Observabilité des projets applicatifs (spec séparée).

## Questions ouvertes

1. **Rétention** : 90 jours conviennent-ils, ou faut-il aligner sur la rétention des preuves de run ?
2. **Mode Cage** : faut-il ajouter `mode` à l'entrée du workflow pour que T3 le connaisse, ou le
   déduire du résultat de `worktree` ?
3. **Modèle réel en Cage** : Sandcastle peut-il remonter `usage` et le modèle effectif, ou faut-il
   acter `unmeasured` et le documenter ?
4. **Quota vs dollars** : pour OpenCode Go, veut-on un pourcentage de quota consommé plutôt qu'un
   coût ?
5. **Purge** : une recette `just runs-prune` suffit-elle, ou faut-il un timer systemd comme les autres
   tâches du Home ?
