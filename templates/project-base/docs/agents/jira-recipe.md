# Tracker Jira Data Center

Le socle fournit une recette prête pour un projet dont les tickets vivent dans **Jira Data Center**
(auto-hébergé, API REST v2). Elle implémente le protocole `tickets.kind: "recipe"` du harness
(spec du kit : `2026-11-27-contrat-capacites-harness-design.md`) et évite de réécrire les six commandes
dans chaque projet.

Prérequis : Node ≥ 22.18, aucune dépendance. Jira Cloud (API v3, ADF) est hors périmètre.

## Activer la recette

Déclarer les commandes dans `harness.json` (le bloc ci-dessous est l'exemple vérifié par
`just check-contract`) :

```json
{
  "version": 1,
  "tickets": {
    "kind": "recipe",
    "list": "just tickets-list {out}",
    "fetch": "just tickets-fetch {ref} {out}",
    "isDone": "just tickets-is-done {ref} {out}",
    "claim": "just tickets-claim {ref}",
    "release": "just tickets-release {ref} {reasonFile}",
    "linkPr": "just tickets-link-pr {ref} {url}"
  },
  "pr": { "gate": "human" }
}
```

Les recettes `just tickets-*` et `scripts/recipes/jira.mjs` sont déjà dans le socle : seule la
configuration ci-dessous change d'un projet à l'autre.

## Configuration

Les secrets viennent de l'environnement du runner (par exemple `service.env` du Home Repo), jamais
du dépôt.

| Variable | Obligatoire | Défaut | Rôle |
| :--- | :--- | :--- | :--- |
| `JIRA_URL` | oui | — | Base de l'instance, sans identifiants ni requête (`https://jira.example.internal`). |
| `JIRA_TOKEN` | oui | — | Personal Access Token, envoyé en `Authorization: Bearer`. |
| `JIRA_JQL` | non | voir ci-dessous | Sélection complète des tickets prêts ; remplace `JIRA_PROJECT`. |
| `JIRA_PROJECT` | si `JIRA_JQL` absent | — | Clé du projet (ex. `PROJ`). |
| `JIRA_LABEL_READY` | non | `ready-for-agent` | Label des tickets prêts ; doit correspondre à `tickets.label` du contrat. |
| `JIRA_LABEL_IN_PROGRESS` | non | `agent:in-progress` | Label posé par `claim`, retiré par `release` et `linkPr`. |
| `JIRA_LABEL_PR_OPEN` | non | `agent:pr-open` | Label posé par `linkPr` (qui retire `ready` et `inProgress`) et ignoré par `list` (ticket écarté). |
| `JIRA_LABEL_FAILED` | non | `agent:failed` | Label ignoré par `list` (ticket écarté). |
| `JIRA_TRANSITION_IN_PROGRESS` | non | — | Nom de transition jouée par `claim` (ex. `In Progress`). |
| `JIRA_TRANSITION_RELEASE` | non | — | Nom de transition jouée par `release` (ex. `To Do`). |
| `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` | non | — | Proxy HTTP CONNECT (identifiants `user:pass@` acceptés en Basic), exclusions par hôte (`NO_PROXY`). |
| `NODE_EXTRA_CA_CERTS` | non | — | Chemin du certificat de la CA interne (lu par Node au démarrage). |

Sans `JIRA_JQL`, la sélection est :

```text
project = PROJ AND labels = "ready-for-agent" AND statusCategory != Done ORDER BY created ASC
```

`list` écarte en plus les tickets déjà terminés et ceux qui portent le label en cours, en échec ou
PR ouverte, pour ne jamais relancer un ticket réservé ou déjà livré.

## Comportement des commandes

- `list` → `[{ "ref", "title", "blockedBy" }]`, ordre FIFO renvoyé par Jira. `blockedBy` vient des
  liens d'issue « is blocked by » (`type.inward`) dont la cible n'est pas dans la catégorie
  `done` ; les autres types de liens sont ignorés.
- `fetch` → `{ "title", "body", "url" }` ; `body` est la description (wiki markup de Jira DC) et
  `url` pointe `/browse/<clé>`.
- `isDone` → `{ "done" }` d'après `statusCategory.key == "done"`.
- `claim` → retire le label prêt, pose le label en cours, puis joue la transition nommée si elle est
  configurée.
- `release` → retire le label en cours, repose le label prêt, joue la transition de libération si
  elle est configurée, et commente la raison (fichier `{reasonFile}`).
- `linkPr` → retire les labels prêt et en cours, pose le label PR ouverte et commente l'URL de la PR.

## Limites

- API REST v2 et description en chaîne : c'est le format de Jira Data Center. Jira Cloud (v3, ADF)
  demanderait un adaptateur séparé.
- `list` pagine par 50 jusqu'à `total`, avec un plafond de 10 pages (500 tickets) ; au-delà, un
  avertissement sur stderr signale les tickets non lus.
- Le proxy est un **proxy HTTP CONNECT** (variable `HTTPS_PROXY` pour les URL `https`) ; les proxies
  SOCKS ne sont pas pris en charge. Les identifiants éventuels de l'URL du proxy partent en
  `Proxy-Authorization` (Basic) et ne sont jamais journalisés. Un proxy qui joindrait des octets à la
  réponse CONNECT est refusé explicitement : ces octets ne peuvent pas être réinjectés dans le tunnel TLS.
- `NODE_EXTRA_CA_CERTS` est lu par Node au démarrage du processus : la variable doit être présente
  dans l'environnement qui lance `just`, pas dans un fichier chargé plus tard.
- Le jeton n'est jamais journalisé ni écrit : les erreurs ne citent que la méthode, le chemin, le
  code HTTP et les messages Jira, et le jeton y est masqué par précaution.
