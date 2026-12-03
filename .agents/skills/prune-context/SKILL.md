---
name: prune-context
description: Élague la prose agentique toujours chargée (AGENTS.md, CLAUDE.md, descriptions de skills) — chaque ligne mécanisée, dupliquée, cache de l'environnement, no-op ou jamais utilisée. Rend un plan, n'édite rien.
disable-model-invocation: true
---

# /prune-context — élaguer la charge permanente

La prose qu'un agent lit à chaque tour est un passif : elle coûte des tokens et de l'attention même
quand elle ne sert pas, et elle dérive du code qu'elle décrit (STD-000). Ce skill fait l'inverse
de l'échelle de correction : il **retire** ce qui est devenu inutile. Vocabulaire repris de
[`writing-for-agents`](https://github.com/mattpocock/skills/blob/6f7f7831a625f040a8e06a0e7954826b87ce775a/skills/productivity/writing-for-agents/SKILL.md)
(Matt Pocock, MIT) : _pointeur_, _duplication_, _cache_, _no-op_, _sédiment_.

Lecture seule : tu rends un **plan d'élagage** ; un humain le valide, puis les éditions passent par
le circuit normal du dépôt visé (worktree, `just guard && just check`, PR).

## 1. Inventaire de la charge permanente

Périmètre par défaut : le dépôt courant et la chaîne qui le charge (`CLAUDE.md` → `@AGENTS.md`,
`~/.claude/CLAUDE.md` → `global/AGENTS.md` du Home Repo, `AGENTS.md` du Home). Ajoute les skills :

```bash
~/.agents/skills/prune-context/usage.sh 30 > "${TMPDIR:-/tmp}/prune-usage.tsv"   # jours, transcripts Claude Code
```

Seule la charge permanente est en jeu : fichiers importés au démarrage et descriptions des skills
`modèle`. ADR, specs, tickets, `GLOSSARY.md`, `docs/features/` et corps de skills ne sont lus que
via un pointeur : on n'audite que la ligne qui pointe vers eux, jamais leur contenu.

**Fait quand** chaque source toujours chargée figure dans un tableau avec son nombre de lignes et
d'octets, et chaque skill avec son invocation (`modèle`/`humain`), ses octets de description et ses
usages sur la fenêtre.

## 2. Verdict ligne par ligne

Pour chaque phrase ou puce d'une source toujours chargée, un seul verdict, avec sa preuve :

| Verdict | Test | Preuve exigée | Action proposée |
| :--- | :--- | :--- | :--- |
| **mécanisée** | Un outil la fait déjà respecter. | La commande et le canary qui échouent si on la viole (`just guard`, lint, `just check`). | Supprimer la phrase. |
| **mécanisable** | Un outil existant du dépôt pourrait la faire respecter. | Clé de lint, motif de guard ou test précis. | Règle + canary + suppression de la phrase, **dans le même changement**. |
| **duplication** | Le même sens existe ailleurs. | Les deux emplacements. | Garder la source unique, remplacer l'autre par un pointeur ou rien. |
| **cache** | Elle recopie l'environnement (`justfile`, config, `--help`, arborescence). | La commande qui donne la même réponse. | Supprimer, sauf lookup coûteux ou piège qu'aucune config n'avoue. |
| **no-op** | Le modèle le fait déjà par défaut. | Un run sans la phrase qui se comporte pareil, sinon « non prouvé ». | Supprimer la phrase entière ; non prouvé ⇒ garder et le signaler. |
| **périmée** | Elle décrit un comportement ou un chemin qui n'existe plus. | `grep`/`ls` qui le montre. | Supprimer ou corriger. |
| **à garder** | Jugement irréductible, ou garde-fou rare à fort impact. | Pourquoi aucun outil ne peut le porter. | Garder ; la reformuler au positif si elle est négative. |

Pour chaque skill :
- `modèle` jamais utilisé sur la fenêtre et qu'aucun autre skill n'invoque → passer en `humain`
  (`disable-model-invocation: true`, description d'une ligne) ou le désinstaller ;
- `humain` : sa description n'est vue que par l'humain → une ligne suffit, sans liste de déclencheurs.

Rares et critiques : une règle sur les secrets, les données réelles, le déploiement, l'auth, les
migrations ou le merge ne se supprime **jamais** sur l'absence d'usage ; seulement si elle est
mécanisée (preuve à l'appui). L'absence dans les transcripts Claude Code ne prouve pas l'absence
d'usage : les sessions Codex, OpenCode et Gemini n'y sont pas — dis-le quand le verdict en dépend.

**Fait quand** chaque ligne de chaque source de l'inventaire et chaque skill porte un verdict et
sa preuve ; aucune ligne « à voir ».

## 3. Plan d'élagage

Écris `${TMPDIR:-/tmp}/prune-plan.md` (jamais dans un dépôt) :
1. un tableau par dépôt : fichier, ligne, verdict, preuve, édition exacte (texte retiré ou remplacé) ;
2. le gain : lignes et octets toujours chargés avant → après ;
3. ce qui touche des fichiers protégés par `just guard` (lint, CI, guard) : décision humaine ;
4. les candidats « no-op non prouvé » à mesurer par ablation au banc qualité (spec
   `docs/specs/2026-12-02-banc-qualite-harnais-design.md`, arm « mécanique seul »).

**Fait quand** le plan est écrit et que chaque édition est applicable telle quelle. Rends-le à
l'humain avec le gain chiffré ; n'applique rien sans sa validation.
