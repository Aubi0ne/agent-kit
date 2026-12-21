# Workflows T3 : versions, snapshot et déploiement

## Pourquoi

T3 enregistre chaque workflow sous `name@version` (`engine_tag`). Sans bump, deux contrats
différents portent le même tag : les runs et les journaux ne permettent plus de dire quel schéma a
tourné.

Deux dérives silencieuses ont coûté des runs le 2026-12-02 :

- **Un schéma faux mais valide** : `Schema.Literal("low", "medium", "high", "unknown")` ne garde que
  `"low"` sous Effect v4. Le step `blast-radius` exigeait donc `"low"` pour tout run, et échouait
  après `implement`, `verify` et deux `review`, juste avant le gate
  ([#78](https://github.com/Aubi0ne/agent-kit/pull/78), corrigé par `Schema.Literals([...])` + un
  contrôle statique).
- **Une définition modifiée restée taguée `ticket-to-pr@1`** ([#77](https://github.com/Aubi0ne/agent-kit/issues/77)) :
  le tag ne distinguait plus l'ancien contrat du nouveau.

D'où la règle : un changement de contrat se date par un bump, et son empreinte est vérifiée avant le
merge. Le résultat d'un run (`engine_tag`, `blast-radius`) redevient interprétable.

## Règle

Toute modification d'un fichier `.t3/workflows/*.ts` (schéma, payload, ordre des steps, options,
même une correction de logique) exige, **dans le même commit** :

1. `version` +1 dans l'option de `workflow(...)`.
2. La mise à jour de `.t3/workflows/versions.json` : `{ "<name>": { "version": N, "sha256": "<empreinte>" } }`.
3. Après merge, un redémarrage du serveur T3 **avant** le premier run (voir plus bas).

L'empreinte est un SHA-256 tronqué à 16 caractères hexadécimaux, calculé sur le fichier **sans ses
lignes de commentaire** : un commentaire seul ne force pas de bump, tout changement de contrat si.

## Source : un snapshot immuable du commit mergé

`just sync-workflows` extrait le commit mergé (`git archive HEAD` : `.t3/`, `harness/`, `standards/`
lu via `KIT_ROOT` par les briefs, `executors/`, et tout ce qu'ils importent) dans
`~/.t3/workflow-releases/<sha>/`, puis lie `~/.t3/workflows/*.ts` aux fichiers de ce snapshot. T3 ne
lit donc jamais le checkout : un commit ou un `git pull` sur `main` après la synchro ne change pas la
cible servie. L'Exécuteur suit le snapshot : quand `executors/sandcastle/package-lock.json` est
présent, `npm ci --ignore-scripts --prefer-offline` tourne dans le temporaire avant le `mv` ; un
échec laisse les liens et le snapshot précédent intacts. Origine en prod et override :
[executors.md](executors.md#en-production).

Pour que le harness de prod n'exécute que du code mergé, la recette refuse aussi :

- un worktree lié (`git rev-parse --git-dir` ≠ `git rev-parse --git-common-dir`) ou un chemin sous
  `.worktrees/` : relancer depuis le checkout principal, jamais depuis le worktree d'un ticket ;
- un `HEAD` différent de `origin/<branche par défaut>` après `git fetch` (l'écart est affiché).

`SYNC_WORKFLOWS_ALLOW_UNMERGED=1` ne lève que le second refus, jamais celui d'un worktree de ticket.

### Garde-fou anti-runs-orphelins

Avant toute bascule, la recette lit les runs non terminés (`running`, `paused`, `waiting`) et leur
`workflow@version` — via `.t3/workflows/lib/t3-cli.ts`, seul module qui parle à T3 (ADR 0001). Si un
run dépend d'une `workflow@version` absente du nouveau `versions.json` (version bumpée ou workflow
supprimé), elle sort en code 1 **sans toucher aux liens** et liste, pour chaque run bloquant :
`runId`, statut (`actif`, ou `ask` quand `t3 workflow questions --json` montre une question ouverte)
et les sorties (`just drain-workflows`, réponse à la question, `t3 workflow cancel <id>`). Un run
d'une version conservée continue sur le nouveau snapshot : son contrat, lui, ne change pas.

Seuls le snapshot courant et le précédent restent dans `~/.t3/workflow-releases/` ; le précédent
permet un retour arrière manuel. La preuve de ces cas (immuabilité, refus, purge) est
`tests/sync-workflows.test.sh`, exécutée par `just check`.

## Procédure

```bash
# 1. éditer le workflow et bumper `version`
# 2. le garde-fou échoue et affiche l'empreinte attendue
just check-workflows
# 3. reporter { "version": N, "sha256": "<empreinte>" } dans .t3/workflows/versions.json
# 4. rejouer
just check-workflows
```

`just check` exécute ce contrôle. Un canary prouve que l'écart d'empreinte à version constante est
refusé (et qu'un alignement passe).

## Déploiement

Après merge d'un changement de workflow, depuis le checkout principal.

**Rien ne tourne** : `just deploy-workflows` enchaîne la synchro gardée, le redémarrage du service
T3 et une vérification post-démarrage : T3 doit avoir journalisé exactement les `name@version` de
`versions.json` (journal `~/.t3/userdata/logs/boot-service.log`). Un run sortant bloque la synchro
avant le redémarrage ; un enregistrement différent bloque avec l'écart affiché. Aucun redémarrage
direct ne doit court-circuiter cette garde.

**Des runs tournent** : sans pause, le dispatch peut démarrer de nouveaux runs de l'ancienne version
pendant l'attente, et le garde-fou anti-runs-orphelins refuse indéfiniment la bascule. `just
drain-workflows` ferme cette course :

1. `just dispatch-pause "<raison>"` pose une sentinelle locale
   (`~/.local/state/home-repo/dispatch-pause.json`, jamais un état T3). Le workflow `dispatch` lit
   `core.readDispatchPause()` en tête de tick : il ne démarre aucun run pendant la pause, mais son
   step `notify` continue de lire T3 et de signaler ce qui attend un humain. Au-delà de 30 min, la
   pause elle-même part sur ntfy avec `just dispatch-resume`
   ([runs.md](runs.md#notifications-ntfy)) ; une pause posée par le disjoncteur du dispatch part
   tout de suite ([runs.md](runs.md#disjoncteur-du-dispatch)). `just dispatch-resume` lève la
   pause (sans pause, la recette ne fait rien).
2. `just drain-workflows` pose la pause, puis attend que les runs non terminés d'une
   `workflow@version` sortante passent à `completed` (relecture toutes les
   `DRAIN_WORKFLOWS_INTERVAL` secondes, `DRAIN_WORKFLOWS_ATTEMPTS` tentatives ; défauts 5 s et
   30 min), lance `just deploy-workflows`, puis lève la pause.
3. Un run sortant arrêté sur une question humaine (`ask`) n'est **jamais annulé** : le drainage sort
   en code 2, **garde la pause** et liste chaque question (`t3 workflow questions --json`) avec la
   commande pour y répondre (`t3 workflow signal --run … --wait … '{"choice": "<choix>"}'`) ou
   annuler (`t3 workflow cancel <runId>`). Réponds ou annule ces runs, puis relance
   `just drain-workflows`.
4. Échec de `deploy-workflows` ou délai dépassé : la pause reste posée (dispatch arrêté, fermé par
   défaut). Traiter la cause puis `just dispatch-resume`, ou relancer `just drain-workflows`.

La preuve de ces cas (pause écrite sans T3, attente d'un run qui finit, bascule et reprise, code 2
sans `t3 workflow cancel`) est `tests/drain-workflows.test.sh`, exécutée par `just check`.

Le serveur garde les définitions en mémoire : sans redémarrage, le nouveau `name@version` n'est pas
servi. Un run ne reprend jamais contre une définition qui a changé — la bascule attend qu'il soit
terminé ou sorti.

## Redémarrage seul

`just t3-restart` (Home) redémarre `t3code.service` avec `systemctl --user`, sans synchro ni drainage.
Il prend l'offset du journal de démarrage avant le redémarrage, attend avec le même contrôle que
`deploy-workflows` (`wait-registration`, #246 : seul le dernier `Workflows registered` fait foi),
puis liste les runs non terminés avec l'action de reprise (`t3 workflow resume`) ou de réponse à une
question (`t3 workflow signal`). Un serveur muet jusqu'à l'échéance sort en code 1 avec le dernier
écart observé, et aucun run n'est listé.

Un timer systemd utilisateur peut l'appeler : le `PATH` de systemd n'inclut pas `~/.local/bin`, donc
la recette ajoute explicitement `$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin`. Le timer doit
appeler `just` par son chemin absolu, par exemple :

```ini
[Service]
Type=oneshot
ExecStart=/home/<user>/.local/bin/just --justfile /home/<user>/home-perso/justfile --working-directory /home/<user>/home-perso t3-restart
```

Réglages : `T3_RESTART_ATTEMPTS` (défaut 240), `T3_RESTART_INTERVAL_MS` (défaut 500) et
`T3CODE_SERVICE` (défaut `t3code.service`). La preuve est `tests/t3-restart.test.sh`
(`just check-t3-restart`) : faux `systemctl` et faux journal, serveur muet jusqu'à l'échéance et
ancien enregistrement puis le bon. Aucun run ne redémarre le vrai T3 qui l'exécute.

## Portée

- `.t3/workflows/*.ts` et `versions.json` sont protégés par `just guard` : un bump est un changement
  de harness et exige une levée ([runs.md](runs.md#levée-du-guard)), humaine ou déléguée par
  `pr.gate: auto` (ADR 0020), comme le reste du harness.
- Les workflows des projets cibles (`.t3/workflows/` du projet) suivent la même règle ; le manifeste
  est créé avec le premier workflow.
