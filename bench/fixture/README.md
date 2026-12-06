# Fixture minishop — `bench-fixture-v1`

Définition de la fixture immuable du banc A/B : une copie dérivée de `bench-agentes` (commit
`1911836`) sur laquelle est posé le Socle du Kit (`harness.json`, `guard`, `check`, `verify`,
feature map, runner de tests). Le panier (`src/cart.ts`, `src/cart.test.ts`, `web/index.html`)
n'est pas modifié.

```text
bench/fixture/
├── README.md          ce fichier (définition et mode d'emploi)
├── tag.sh             construit, tague et vérifie la fixture (idempotent)
├── fixture.json       provenance générée : commit, SHA-256 d'archive, seed, version du Kit
└── overlay/           fichiers minishop ajoutés au seed (Socle spécialisé)
```

Les fichiers **génériques** du Socle (`scripts/`, `docs/features/README.md`,
`docs/lint-opt-outs.md`, `.agents/skills/verify/agents/openai.yaml`) ne sont pas dupliqués dans
`overlay/` : `tag.sh` les copie du Kit au build, pour que la fixture porte exactement la version
enregistrée dans `fixture.json`. `overlay/justfile.tmpl` devient `justfile` (le nom est suffixé pour
ne pas déclencher le guard du Kit, qui protège tout fichier `justfile` ajouté).

## Construire et vérifier

Prérequis : un checkout du Kit, le seed `bench-agentes` dans un dossier voisin (ou
`BENCH_SEED_REPO`), `git`, `just`, Node 24, `tar`, `sha256sum` ; `python3` et `curl` pour
`just verify` (preuve comportementale).

```sh
bench/fixture/tag.sh build     # compose bench/.fixture-repo et bench/.fixture-repo.tar, écrit fixture.json
bench/fixture/tag.sh verify    # tag annoté, commit, parent seed, hash d'archive, signature si signé
bench/fixture/tag.sh check     # verify + clone au tag + just guard && just check + contrat + audit
AGENT_HOME=<home> bench/fixture/tag.sh resolve   # resolveTicket + worktree + guard/check (AC-6 hors pool)
```

`build` est idempotent : si le tag existe et que `fixture.json` correspond, il ne fait rien ; si le
contenu a changé, il refuse (la v1 est figée, une nouvelle version est un nouveau tag). Pour
reproduire la v1 à l'identique après suppression du dépôt local, `build` réutilise le `frozen_at`
enregistré : commit, archive et objet du tag sont déterministes. Un changement de l'overlay ou du
Socle exige une nouvelle version (`bench-fixture-v2`), pas une réécriture de la v1.

`check` est la preuve exécutable du ticket :

- clone neuf au tag, `just guard && just check` → `0`, `RESULT: PASS`, les trois tests d'origine ;
- `just --summary` contient `guard`, `check`, `test`, `features` ;
- `just --justfile <kit>/justfile check-contract <clone>` → `0` ;
- `git grep -in 'holdout|oracle|reference.patch'` dans le clone → aucun résultat (code de sortie 1) ;
- diff `tag^..tag` limité aux fichiers du Socle (`AGENTS.md`, `justfile`, `harness.json`,
  `GLOSSARY.md`, `docs/`, `.agents/skills/verify/`, `scripts/`) ; les trois blobs de comportement
  sont identiques au seed.

## AC-6 — dry-run hors pool

`AGENT_HOME=<home> bench/fixture/tag.sh resolve` prouve les prérequis du dry-run : `resolveTicket`
(projet, contrat, ticket `docs/tickets/00-smoke.md`, skill verify, `pr.gate: auto`) puis un worktree
`agent/test-fixture-ac6` au tag, avec `just guard && just check` verts, créé puis supprimé. Le home
doit porter `models.json` (comme un home de banc).

`t3 workflow start ticket-to-pr` est en file quand le pool global (`harness/pool.ts`, 3 places) est
saturé ; un run lancé depuis un autre `ticket-to-pr` attend une place. Le dry-run T3 complet se
lance hors pool avec le même `ticketPath` ; `tag.sh resolve` isole la partie `resolveTicket` +
worktree, qui est le point de blocage observé.

Dry-run T3 réel, fait à la main le 2026-12-06 sur un clone neuf de la fixture (run
`20e286ea738d460d4c36723a61bc4b72`) : `@pool` → `resolve` (projet `fixture-minishop`) → `worktree`
(`agent/00-smoke-61bc4b72` au commit `74c1c0f`) → `implement` atteint. L'agent d'`implement` ne
démarre pas tant que le clone n'est pas enregistré comme projet T3 (« No project is registered at
… »). Le runner de campagne (#70) devra donc enregistrer chaque clone comme projet T3 avant le
`start`. Run annulé, worktree et branche supprimés. Log : `fixture-dry-run.log` dans
`~/.local/state/home-repo/runs/453c639a/manual/`.

## Cloner et jouer une campagne

```sh
tmp=$(mktemp -d)
git clone bench/.fixture-repo "$tmp/fixture"
git -C "$tmp/fixture" checkout --detach bench-fixture-v1
(cd "$tmp/fixture" && just guard && just check)
(cd "$tmp/fixture" && VERIFY_ARTIFACTS_DIR="$tmp/proofs" just verify)  # optionnel : preuve comportementale
```

`just verify` sert `web/`, attend le signal, joue le panier par son API publique et écrit
`http.html`, `server.log`, `scenario.log` et `scenario.mjs` ; son log finit par `VERIFY: PASS` et
le serveur est arrêté par un trap. `tag.sh check` reste la preuve du contrat et du diff.

Le contrat (`harness.json`) est figé : `tickets.kind: "files"`, `pr.gate: "auto"` **provisoire**
(question Q-6), `shots.kind: "none"`, `ci.kind: "none"`, pas de bloc `dispatch`. Le ticket de fumée
`docs/tickets/00-smoke.md` sert au dry-run de résolution ; il ne fait pas partie du corpus de tâches.

## Provenance

`fixture.json` (généré par `build`) contient :

- `commit` et `tag_object` de `bench-fixture-v1` ;
- `archive.sha256` : SHA-256 de `git archive --format=tar --prefix=bench-fixture-v1/` ;
- `seed` : `bench-agentes` commit `1911836` (le premier commit de la fixture est ce commit exact) ;
- `frozen_at` : date de gel (aussi date d'auteur/committer du commit du Socle et du tag) ;
- `kit` : `version` (`git describe`), `tag`, `commit` et `socle_dirty` (les templates du Kit
  étaient-ils modifiés localement au moment du build ?).

Commandes de vérification, depuis la racine du Kit :

```sh
git -C bench/.fixture-repo tag -n99 bench-fixture-v1
git -C bench/.fixture-repo rev-parse bench-fixture-v1^{commit}
git -C bench/.fixture-repo rev-parse bench-fixture-v1^   # doit être 1911836…
sha256sum bench/.fixture-repo.tar
cat bench/fixture/fixture.json
```

Le tag est **annoté** (`git cat-file -t` → `tag`). Il n'est pas signé par défaut : `git tag -v`
affiche les métadonnées puis `no signature found` si aucune clé n'est configurée. La signature fait
partie de la provenance : elle se décide **avant** le premier gel (supprimer `fixture.json` et le
dépôt local, configurer une clé `user.signingkey` / `gpg.format`, puis
`BENCH_FIXTURE_SIGN=1 bench/fixture/tag.sh build`). Sur une v1 déjà figée, le tag reste non signé :
le resigner crée un nouvel objet de tag et une décision humaine sur `fixture.json`.

## Hébergement privé (AC-7)

`tag.sh` ne fait aucun réseau. La publication sur une forge privée est une étape manuelle :

```sh
git -C bench/.fixture-repo remote add origin <url-privée>
git -C bench/.fixture-repo push -u origin main
git -C bench/.fixture-repo push origin bench-fixture-v1
```

`main` reste la branche protégée. Une PR de test `agent/test-fixture` se crée puis se ferme à la
main ; si l'accès à la forge privée n'est pas disponible, s'arrêter et le signaler plutôt que de
forcer.

Fait le 2026-12-06 : dépôt privé `Aubi0ne/bench-fixture-minishop` (`gh repo view --json
visibility` → `PRIVATE`), `main` et le tag `bench-fixture-v1` poussés (`74c1c0f`, objet de tag
`725d77b`), remote `origin` posé sur `bench/.fixture-repo`. PR de test
<https://github.com/Aubi0ne/bench-fixture-minishop/pull/1> (`agent/test-fixture` → `main`) créée à
10:10:00Z puis fermée sans merge à 10:10:08Z, branche supprimée : seul `main` reste sur le remote.
Limite : la protection de branche de `main` est refusée par GitHub sur un dépôt privé d'un compte
gratuit (HTTP 403 « Upgrade to GitHub Pro ») ; `main` reste la seule base des PR mais n'est pas
protégée par la forge. Log : `fixture-remote.log` dans le même dossier que le log d'AC-6.
