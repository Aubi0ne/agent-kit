# Modèle de Home Repo

Un Home Repo est le dépôt privé d'un contexte (perso, pro) : il liste ses Projets, porte les règles
globales et consomme le Kit sur un tag figé. Il ne contient jamais le code de ses Projets
([ADR 0010](../../docs/adr/0010-kit-et-homes-separes.md)).

## Créer

```sh
git clone <url du kit> agent-kit
cp -a agent-kit/templates/home/. home-perso && cd home-perso
git init -b main && git add -A && git commit -m "chore: init home-perso"
just setup
```

`just setup` : checkout de `kit_ref`, vérification du contrat (`just check`), liens des skills,
[global/AGENTS.md](global/AGENTS.md) lié dans `~/.claude/CLAUDE.md` et `~/.codex/AGENTS.md`,
workflows T3, et `AGENT_HOME` dans `service.env`.

## Monter de version

Changer `kit_ref` dans le [justfile](justfile) du home, puis relancer `just setup` : un
`git checkout <tag>`, jamais un `git merge`.

## Options

- **`models.json`** (optionnel) : matrice de délégation, source unique des rôles, des fallbacks et des
  catégories humaines. Le bloc de `global/AGENTS.md` est généré (`just models`) et vérifié
  (`just check-models`) ; `just check` refuse un modèle routé inconnu du catalogue T3 versionné du
  kit (ou du `t3-catalogue.json` privé du Home) ou listé dans `delegation.avoid`. Une liste blanche
  `allow` optionnelle (obligatoire avec `policy: "regulated"`) ferme le routage aux seuls couples
  provider/modèle autorisés. Voir [docs/agents/models.md](../../docs/agents/models.md),
  [ADR 0018](../../docs/adr/0018-matrice-modeles-unique.md),
  [ADR 0026](../../docs/adr/0026-catalogue-t3-hors-ligne.md) et
  [ADR 0035](../../docs/adr/0035-allowlist-modeles-et-catalogue-prive-du-home.md).
- **`machine.json`** (optionnel) : plafond de runs simultanés de l'hôte, tous Projets confondus
  (`{ "version": 1, "maxRuns": 3 }`). Un Projet peut demander moins (`dispatch.wip`), jamais plus ; un
  run qui attend un humain ne compte pas.
- **Étanchéité perso / pro** : 1 serveur T3 = 1 home. Utiliser une machine, un utilisateur OS ou un
  devcontainer dédié pour isoler les contextes.

## Règles globales

Les règles qui doivent aussi s'appliquer aux runs dans les worktrees Projet vivent dans
[global/AGENTS.md](global/AGENTS.md) (pas dans l'`AGENTS.md` du home, qui ne sert qu'aux sessions
interactives).

## Vérifier

```sh
just check          # contrat du home, branche déclarée et arbre propre (avertissements non bloquants)
just project-status <nom> --json
```

La ligne `Branche servie : \`main\`` de `AGENTS.md` déclare la branche servie par T3 ; `just check`
signale sans bloquer un checkout sur une autre branche, un écart avec l'upstream ou un arbre sale.
