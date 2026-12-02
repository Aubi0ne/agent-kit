# feat(harness): allowlist réseau par run (proxy et DNS)

**Status:** needs-triage
**Blocked by:** 07-sandbox-bwrap-agent-and-run-commands.md

## Contexte
La spec `docs/specs/2026-12-02-sandbox-agents-design.md` (menace M4, invariant I4) constate que le réseau est ouvert par défaut : la mesure `docker run … wget https://example.com` rend `egress-ok`, et `--network none` coupe tout, y compris l'appel au modèle. Une sandbox qui masque les secrets mais laisse un egress libre reste exposée si un secret est atteignable par un autre chemin. Ce ticket ajoute une politique réseau explicite (`none`, `open`, `allowlist`) et un proxy allowlist par run.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné `sandbox.network: "none"`, quand l'agent tente `curl https://api.anthropic.com`, alors la connexion échoue et le CLI du provider remonte une erreur claire « réseau désactivé par la sandbox » ; observé par `tests/sandbox-network.test.sh` avec un faux provider.
- [ ] AC-2 : Étant donné `sandbox.network: "allowlist"` avec les domaines `api.anthropic.com` et `registry.npmjs.org`, quand `curl https://api.anthropic.com` et `curl https://registry.npmjs.org` passent par le proxy, alors ils sont acceptés ; `curl https://attacker.example`, `curl http://169.254.169.254/latest/meta-data` et `curl http://192.168.1.1` échouent avec un refus explicite ; observé par un faux proxy local dans le test (aucun appel réseau réel).
- [ ] AC-3 : Le DNS ne fuit pas : une résolution directe (`getent hosts attacker.example`) échoue ou passe par le proxy ; une IP littérale non listée échoue ; observé par le test.
- [ ] AC-4 : Les variables d'environnement du proxy (`HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` pour localhost/MCP) sont injectées dans le processus agent et dans `just check`, sans écrire de secret dans un fichier du worktree ; observé par `env` dans le faux agent et par `git status` propre.
- [ ] AC-5 : La politique est déclarée dans `harness.json` (`sandbox.network`) et documentée ; `"open"` conserve le comportement actuel avec un avertissement, `"none"` et `"allowlist"` sont les modes recommandés ; observé par `just check-contract` et `tests/core.test.ts`.

## Fichiers probables
- `harness/sandbox.ts` — politique réseau, génération des variables de proxy, refus des modes inconnus
- `scripts/sandbox-proxy.mjs` — proxy HTTP CONNECT allowlist, sans dépendance, écoute sur un socket local éphémère
- `tests/sandbox-network.test.sh` — faux proxy, cas autorisés/interdits, DNS et métadonnées
- `tests/core.test.ts` — validation du champ `sandbox.network`
- `docs/specs/2026-12-02-sandbox-agents-design.md` — mise à jour de la section réseau (si le ticket change la décision)
- `justfile` — recette de test (levée humaine)

## Hors périmètre
- Un proxy d'entreprise ou une authentification de proxy : le ticket fournit un allowlist local, pas une passerelle managée.
- Le filtrage TLS (MITM) : le proxy CONNECT laisse passer le TLS de bout en bout ; l'allowlist porte sur le nom d'hôte.
- Les appels MCP qui utilisent des sockets Unix locaux : `NO_PROXY`/localhost est conservé, mais un MCP qui sort sur Internet doit être ajouté à l'allowlist.
- Le réseau de l'hôte (Traefik, Docker) : hors périmètre.

## Preuve /verify attendue
- `tests/sandbox-network.test.sh` : matrice `none` / `open` / `allowlist`, codes de sortie et messages ; log dans `$VERIFY_ARTIFACTS_DIR/sandbox-network.log`.
- `env` du faux agent : présence de `HTTPS_PROXY`, absence de secrets ; log dans `$VERIFY_ARTIFACTS_DIR/sandbox-env.log`.
- `just check-contract` sur un `harness.json` avec `network` valide et invalide ; log dans `$VERIFY_ARTIFACTS_DIR/contract-network.log`.
