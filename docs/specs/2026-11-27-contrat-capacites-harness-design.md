# Contrat de capacités du harness

**Statut :** validé le 2026-11-27 (arbitrages ci-dessous)
**Portée :** Kit (`harness/`, `.t3/workflows/`, `templates/`, `scripts/compose.sh`)
**Décisions liées :** ADR 0001 (harness indépendant du moteur), 0008 (indépendance de la forge), 0009 (contrats dans l'adapter), 0010 (kit et homes séparés)

## Problème

Le harness suppose aujourd'hui qu'un ticket est un fichier, ignore les captures d'écran, la CI distante et le dispatch, et laisse chaque adapter de moteur coder en dur ce qu'un dépôt sait faire. Or un dépôt cible peut être sur GitHub, GitLab ou Jira, avec ou sans UI, avec ou sans CI, avec ou sans file d'attente. Le kit doit rester clonable et vérifiable sans installation (ADR 0009) tout en laissant chaque dépôt déclarer ses capacités.

## Décisions

1. **Un contrat par dépôt, versionné : `harness.json`.** Lu par `harness/capabilities.ts`. Absent, il produit les défauts actuels : ticket fichier, pas de shots, pas de CI, pas de dispatch, run non sandboxé (`sandbox.kind: "none"`, avec un avertissement au resolve). Un dépôt existant ne change donc pas de comportement.
2. **Un `kind` n'existe que s'il a un adaptateur testé.** Pas de valeur d'enum sans code derrière. `recipe` est le point d'extension pour tout le reste.
3. **Port ticket explicite** : `listReady`, `fetch`, `isDone`, `claim`, `release`, `linkPr`. `Resolved.ticketFile` devient optionnel, `ticketUrl` apparaît ; le corps de PR pointe l'URL quand elle existe.
4. **Dispatcher pur** (`harness/dispatch.ts`) + déclencheur dans l'adapter. Le WIP compte les runs actifs **et** les PR `agent` ouvertes. Un run qui attend un humain (`ask`) libère sa place : le plafond est relâché avant la question. Ordre imposé : `claim` d'abord, `start` ensuite (un échec de claim ne doit pas relancer le même ticket à chaque tick).
5. **Port moteur en types** (`harness/port.ts`) : `step`, `try`, `agent`, `ask`, `stop`, `skip`, `title`, `tags`, `store`. `.t3/workflows/` en est la seule implémentation. Aucun import de moteur dans `harness/`, vérifié mécaniquement.
6. **`/init-project` écrit le contrat** (détection forge/CI/shots, questions tracker/cadence/WIP). `compose.sh` restant non destructif, la montée de tag `kit_ref` (`just setup`) ne l'écrase jamais.
7. **Le périmètre du dispatch appartient au Home Repo, pas au dépôt.** `$AGENT_HOME/AGENTS.md` déclare quels projets sont dispatchés (colonne ou section `Dispatch`) ; `harness.json` ne porte que la cadence et le WIP. Un dépôt ne décide pas qu'on le lance.
8. **Validation croisée au resolve** : `tickets.kind` / `ci.kind` sont confrontés au remote et à la présence des recettes ; une incohérence échoue avant le worktree, avec le correctif attendu.

## Arbitrages validés (2026-11-27)

- **WIP et gates** : un run qui attend un humain libère sa place (plafond relâché avant `ask`) ; seuls les runs actifs comptent.
- **Tickets du projet pilote** : migration vers les issues GitHub (`tickets.kind: github`) ; le ticket fichier `docs/tickets/06-foyer-passkey.md` disparaît au profit de l'issue et de son URL dans la PR.
- **Emplacement du contrat** : `harness.json` versionné dans chaque dépôt cible, jamais dans le Home Repo (`$AGENT_HOME/AGENTS.md`).
- **Ordre** : run #6 terminé et ADR 0010 posé ; implémentation après la séparation `agent-kit` / `home-perso`.

## Où vit quoi

« Lancer une session depuis le Home Repo » ne veut pas dire « y stocker la config ». Le Home Repo pointe vers les projets et porte les règles du contexte ; `/init-project` (fourni par le kit) **écrit dans le dépôt cible**.

| Où | Quoi | Pourquoi là |
| :--- | :--- | :--- |
| Kit (`agent-kit`) | défauts, templates, harness, standards, skills | générique, consommé sur tag `kit_ref` (`just setup`) |
| Home Repo (`$AGENT_HOME`) | `AGENTS.md` (projets, périmètre de dispatch), `global/AGENTS.md` (règles globales symlinkées), `justfile`, skills de contexte, secrets d'env (`service.env`) | propre à la personne/équipe, séparé du kit (ADR 0010) |
| Dépôt cible | `harness.json`, `docs/agents/issue-tracker.md`, `AGENTS.md`, `.agents/skills/verify`, recette `shots` | survit au kit et au home (CI, autre agent, clone nu) ; évolue dans la PR qui la motive ; préséance locale |

Corollaires : les secrets des recettes viennent de l'environnement du runner, jamais d'un dépôt ; un `.env` n'est jamais copié par `compose.sh`.

## Le fichier

```json
{
  "version": 1,
  "tickets": {
    "kind": "github",
    "label": "ready-for-agent",
    "blockedBy": "Bloqué par :",
    "labels": { "inProgress": "agent:in-progress", "prOpen": "agent:pr-open", "failed": "agent:failed" }
  },
  "shots": { "kind": "recipe", "run": "shots", "publish": "orphan-branch" },
  "ci": { "kind": "github-actions" },
  "pr": { "gate": "human" },
  "sandbox": { "kind": "none", "required": false },
  "dispatch": { "every": "2 minutes", "wip": 1 }
}
```

| Champ | Valeurs | Défaut |
| :--- | :--- | :--- |
| `version` | `1` | obligatoire si le fichier existe |
| `tickets.kind` | `files`, `github`, `recipe` | `files` |
| `tickets.label` / `blockedBy` / `labels` | chaînes | `ready-for-agent` / `Bloqué par :` / `agent:*` |

`blockedBy` est le marqueur de la ligne de dépendances, reconnu en plus de `**Blocked by:**`, en gras ou non. En `github`, une issue `#N` fermée ne bloque plus, alors qu'une dépendance en texte libre bloque toujours. `listReady` n'expose jamais un ticket réservé, en échec ou dont la PR est ouverte : labels `inProgress`, `prOpen` ou `failed` (`github`, ou `recipe` qui fournit `labels`), ligne `**PR:**` non vide (`files` ; `None`, `—`, `-` ou vide sont ignorés). Après la PR, `ticket-to-pr` appelle `linkPr` : il pose `prOpen` et retire `ready` / `in-progress` (`github` et la recette Jira), ou passe le statut à `prOpen` (`files`) ; un run lancé sans `claim` ne laisse donc pas le ticket prêt.
| `shots.kind` | `none`, `recipe` | `none` |
| `shots.publish` | `none`, `orphan-branch`, `pr-comment` | `none` |
| `ci.kind` | `none`, `github-actions`, `gitlab-ci`, `recipe` | `none` |
| `pr.gate` | `human` (validation avant PR), `auto` (PR seule sauf blocker ouvert, levée du guard ou `/verify` corrigé ; ADR 0012) | `human` |
| `sandbox.kind` | `none`, `bwrap`, `container`, `environment` (voir « Sandbox ») | `none` |
| `sandbox.required` | booléen ; `true` refuse le run avant le worktree si la sonde du kind échoue, et tant que son wrapper n'est pas livré (#64-#67) | `false` |
| `sandbox.network` | `open`, `none`, `allowlist` — exigence déclarative, pas encore appliquée (#66) | absent |
| `dispatch` | absent = manuel, ou `{ every, wip }` | manuel |

Hors contrat, par choix : la forge (détectée du remote, ADR 0008), les recettes `guard`/`check`/`verify` (imposées par `/init-project`), le modèle et le runtime (côté moteur).

## Sandbox

Le bloc `sandbox` déclare la frontière qu'un projet **exige** ; il n'en construit aucune (spec
`2026-12-02-sandbox-agents-design.md`). Valeurs et prérequis :

| `sandbox.kind` | Frontière | Prérequis (sonde du préflight) |
| :--- | :--- | :--- |
| `none` | Aucune. Comportement historique (`runtimeMode` du moteur inchangé). | Aucun. Seul `required: false` est admis. |
| `bwrap` | bubblewrap : worktree seul inscriptible, HOME en tmpfs, sockets masqués. | Binaire `bwrap` (`command -v bwrap`), user namespaces autorisés (profil AppArmor ou sysctl d'hôte). |
| `container` | Conteneur rootless par run : FS, réseau, PID, user. Docker rootful n'est **pas** un sandbox (groupe `docker` = root). | Runtime rootless `podman` (`command -v podman`), `/etc/subuid` et `/etc/subgid`, image par stack. |
| `environment` | Runtime managé : environnement T3 lié ou VM dédiée, aucun secret de l'hôte. | Au moins un environnement lié (`t3 environment list --json` non vide). |

- **Défaut** : bloc absent ⇒ `{ "kind": "none", "required": false }` et un avertissement non bloquant journalisé par `resolveTicket` ; un `kind` non `none` déclaré sans `required: true` produit le même avertissement.
- **Fail-closed** : avec `required: true`, `resolveTicket` sonde le kind **avant** `createWorktree`, puis refuse le run si la sonde échoue **ou si le wrapper du kind n'est pas encore implémenté** (#64-#67). Le message nomme le kind, la sonde et le correctif attendu. `none` + `required: true` est une erreur de contrat.
- **Pas encore de frontière** : ces valeurs décrivent une exigence, pas un wrapper. Un binaire présent (`bwrap`, `podman`, environnement T3 lié) ne prouve pas l'isolation : `required: true` refuse donc tout run tant que les tickets #64-#67 ne sont pas verts, même quand la sonde d'hôte réussit.

## Protocole `recipe`

Les commandes écrivent un **fichier JSON** dont le chemin est passé en argument ; le code de sortie ne signifie que « la commande a réussi ». Stdout = journal humain. Timeout par commande (60 s par défaut). Les secrets viennent de l'environnement du harness, jamais du fichier.

Placeholders : `{out}`, `{ref}`, `{reasonFile}`, `{url}`, `{sha}`.

```json
"tickets": {
  "kind": "recipe",
  "list":    "just tickets-list {out}",
  "fetch":   "just tickets-fetch {ref} {out}",
  "claim":   "just tickets-claim {ref}",
  "release": "just tickets-release {ref} {reasonFile}",
  "linkPr":  "just tickets-link-pr {ref} {url}",
  "isDone":  "just tickets-is-done {ref} {out}"
}
```

- `list` → `[{ "ref": "PROJ-12", "title": "…", "blockedBy": ["PROJ-9"], "labels": ["ready-for-agent"] }]` ; `labels` facultatif, `listReady` en écarte `inProgress`, `prOpen` et `failed`
- `fetch` → `{ "title", "body", "url" }`
- `isDone` → `{ "done": true }`

```json
"ci": { "kind": "recipe", "status": "just ci-status {sha} {out}", "logs": "just ci-logs {sha}" }
```

- `status` → `{ "state": "green" | "red" | "pending", "url": "…" }`
- `logs` → texte libre sur stdout, lu par l'agent correcteur.

## Dégradation

- `kind` inconnu, `version` future, recette manquante → **erreur au resolve**, avant le worktree, avec le correctif attendu.
- Capacité absente (`shots: none`, `ci: none`) → étape **sautée** avec une raison explicite dans le journal du run ; jamais un échec.
- CI absente → le run s'arrête à la PR ouverte (comportement actuel de l'adapter T3).
- Dispatch absent → démarrage manuel uniquement.

## Tests

- `capabilities` : fichier absent → défauts ; partiel → fusion ; `kind` inconnu / `version: 2` → erreur actionnable.
- `dispatch` : ordre, blockers, WIP atteint, claim avant start.
- `tickets/files` : parsing `**Status:**` / `**Blocked by:**`, `claim`/`release` idempotents.
- `tickets/github` : commandes construites (pas d'appel réseau dans les tests).
- `ci/gitlab-ci` : pipelines et jobs construits (pas d'appel réseau) ; kind sans adaptateur refusé (canary).
- `recipe` : fixture avec un faux script qui écrit le JSON attendu, et un canary qui échoue si un `kind` n'a pas d'adaptateur.
- Contrôle mécanique : `harness/` n'importe jamais T3 ; `just check-workflows` continue de charger les définitions réelles.

## Migration du projet pilote

0. `$AGENT_HOME/AGENTS.md` (`home-perso`) : marquer le projet pilote comme dispatché (`agent-kit` reste manuel ou hors dispatch).
1. `harness.json` : `github`, `shots` (recipe `shots`, `orphan-branch`), `ci: github-actions`, `dispatch { every: "2 minutes", wip: 1 }`.
2. Le `docs/tickets/06-….md` fabriqué à la main devient inutile : avec `kind: github`, le ticket vient de l'issue et le corps de PR pointe son URL.
3. Le run #6 en pause est terminé : `core.ts` et `agent-kit` peuvent évoluer avant d'implémenter ce contrat.

## Adaptateurs futurs (Jira, Jenkins)

Règle : **harnais = CLI/REST, agent = MCP, skill = méthode**. Un skill (même officiel) ne peut pas servir `listReady()` ; le MCP Atlassian est excellent pour le contexte d'un agent, pas pour un dispatcher déterministe. Jira et Jenkins passent donc par `recipe` (REST + `JIRA_TOKEN`, ou `acli` s'il est présent sur le runner) tant qu'aucun dépôt ne justifie un adaptateur TypeScript. Aucun skill ni MCP n'est vendorisé par le kit.

Recette Jira livrée : `templates/project-base/scripts/recipes/jira.mjs` (socle, sans dépendance), recettes `just tickets-*` dans le `justfile` du socle, mode d'emploi et exemple `harness.json` dans `templates/project-base/docs/agents/jira-recipe.md`. Tests : `tests/jira-recipe.test.mjs` (faux serveur Jira local, sans réseau) via `just check-recipes`.

## Hors périmètre

Second moteur, adaptateurs Jira/GitLab/Jenkins en TypeScript, configuration MCP, auto-merge, interface de dispatch multi-dépôts.

## Conséquences

- +1 fichier par dépôt, +2 modules (`capabilities.ts`, `dispatch.ts`), +1 port (`tickets/`), +1 trigger T3.
- Risque : dérive entre le contrat et le réel → atténué par la validation au resolve, les défauts, et `/init-project`.
- Décision durable à consigner : ADR 0011 « contrat de capacités », la spec portant le détail.
