# Mode retrofit — projet existant

Lis ce fichier en mode **retrofit** (historique existant), avant d'agir.

## Worktree

Jamais dans le checkout principal :
`git -C "$TARGET" worktree add -b chore/agent-harness "$(dirname "$TARGET")/.worktrees/$NAME/agent-harness" "origin/$BASE"`
et `TARGET` désigne désormais ce worktree.

## Copie non destructive et conflits

Lance la copie de `SKILL.md` §2 avec `--retrofit` (ni code d'exemple ni canaries de stack).

Cas fréquents de `CONFLIT` :
- manifeste existant (`pyproject.toml`, `package.json`) : ajouter les outils aux versions exactes du
  profil (`uv add --dev …` ; `pnpm add -D …`), sans toucher aux dépendances du projet ;
- CI existante (GitLab, Jenkins, Azure…) : y appeler `just ci-setup`, `just guard`, `just check`, `just test` ;
- hooks existants (husky, lefthook, pre-commit) : rien à faire, `.githooks/` les enchaîne ;
- ADR déjà numérotées : renommer `docs/adr/0001-forme-des-modules.md` au prochain numéro libre et
  mettre à jour `canaries/adr-edit/`.

## Spécialisation, dans cet ordre

1. en tête de `stack.just` : `src`, `pkgs` (python), `format_scope := "changed"` sauf si l'humain
   choisit de tout reformater d'un coup (commit `style:` seul, listé dans `.git-blame-ignore-revs`) ;
2. chemins des configs vers le vrai code (python : `pyrightconfig.json`, `.importlinter`,
   `.coveragerc`, `pytest.ini` ; ts : `knip.json`, `vitest.config.ts`, `biome.json`,
   `.dependency-cruiser.cjs`) ; dossier de tests absent : le créer vide ;
3. un canary par garde-fou de la stack, écrit sur le vrai code, avec son `match` (modèles :
   `templates/stacks/<stack>/canaries/` et ceux des profils qu'il étend, fichier `.extends`) ;
4. `ALLOW_GUARD_CHANGES=1 just debt-init` (lint, types, frontières, dépendances, code mort) puis
   `just coverage-raise` : décisions humaines, commitées avec la levée ;
5. avant de toucher du code non couvert : skill `characterize` ;
6. contrat de design (`ts-web`) : compléter `docs/design/DESIGN.md` avec l'humain, retirer les
   `[TODO: CUSTOMIZE]` et créer le fichier de tokens exécutable ; ne pas écraser un `DESIGN.md`
   existant (fusion explicite). Voir `ts-web.md` pour le détail.
