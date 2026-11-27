# Kit générique et homes séparés

Remplace ADR 0005 (« Kit et instance dans un même dépôt »). Sépare l'outillage en trois couches :
1. **Kit** (`agent-kit`, générique et public) : skills, standards, templates, `harness/` et
   `.t3/workflows/` — aucun projet ni `INSTANCE.md`.
2. **Homes** (privés, un par contexte — perso, pro — façon Matt Pocock) : `AGENTS.md` avec la
   table `## Projets`, `global/AGENTS.md`, skills de contexte et `justfile`.
3. **Projets** autonomes : `AGENTS.md` local, `just guard`/`just check`, `/verify`, `harness.json`.

Un home consomme le kit par un clone voisin (`../agent-kit`) figé sur un tag (`kit_ref`) et mis à
jour par `just setup` (`git checkout <tag>`, jamais `git merge`), relié au kit par `AGENT_HOME`
obligatoire (plus de repli silencieux vers la racine du kit) et par le marqueur
`<!-- home-schema: 1 -->` vérifié par `just check-home`. Les agents des workflows travaillent dans le
worktree du projet et ne lisent pas l'`AGENTS.md` du home : les règles globales (modèles autorisés,
données interdites, conventions) vivent dans `global/AGENTS.md` du home, lié dans
`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, etc. Un serveur T3 = un home ; l'étanchéité perso/pro
repose sur une machine, un utilisateur OS ou un devcontainer dédié.

Écarté : garder ADR 0005 (`merge=ours` pollue le kit amont avec une instance et ne protège qu'un
fichier), submodule git, paquet npm (contredit ADR 0009). Pourquoi : aucun conflit de fusion, montée
de version délibérée qui ne casse pas un run en pause à sa reprise, et séparation nette entre
outillage public et contextes privés.
