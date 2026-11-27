# Instance

Ce qui est propre à cette instance du Home Repo (perso, équipe, entreprise). Ce fichier n'est jamais
écrasé par une mise à jour du kit (`just kit-update`, fusion `merge=ours`) : le modifier dès
l'adoption (`just adopt`). Il complète `AGENTS.md` et prime sur lui ; l'`AGENTS.md` local d'un
projet prime sur les deux.

## Règles de l'instance

### Matrice de délégation & modèles (T3 Code)
Préserver les petits quotas (**Claude Code** et **Antigravity/Gemini**) pour les tâches à fort levier, et déporter 80–90 % du volume d'exécution sur **OpenCode Go** (`providerInstanceId: "opencode"`).

- **Règle stricte Neon** : ne **jamais** utiliser `gemini-4-neon` seul — toujours utiliser **`Orchestrator (Neon)`** (`antigravity` / `gemini-pro-orchestrator-neon`, medium/high).
- **1. Architecture, Plan & Review critique** :
  - Principal : **`Orchestrator (Neon)`** (`antigravity` / `gemini-pro-orchestrator-neon`, medium/high).
  - Fallback : **`Claude Opus 5.5`** (`claudeAgent` / `claude-opus-5-5`, `effort: "medium"`), ou **`Claude Sonnet 5.5`** (`claude-sonnet-5-5`) suivi obligatoirement d'une review finale par **`Claude Opus 5.5`**.
- **2. Orchestrateur quotidien** :
  - Principal : **`opencode-go/deepseek-v4.1-flash`** (ou `opencode-go/deepseek-v4-pro` si besoin de plus de raisonnement).
  - Coup de main : **`Claude Sonnet 5.5`** ou **`Orchestrator (Neon)`** (medium).
  - Fallback : **`opencode-go/glm-5.3`** et **`opencode-go/kimi-k3.1-pro`**.
- **3. Exécuteur principal (implémentation, refactors, tests, sous-agents)** :
  - Principal : **`opencode-go/deepseek-v4.1-flash`** (ZDR) ou **`opencode-go/muse-spark-1.3-contributor`** (max volume).
  - Fallback : **`opencode-go/mimo-v2.6-flash`**.
- **4. Édits chirurgicaux / tool-calling strict** : **`opencode-go/gpt-6-luna`** ou **`opencode-go/claude-haiku-5-5`**.
- **5. Frontend / UI / Multimodal** :
  - Principal : **`Claude Opus 5.5`** (`claudeAgent` / `claude-opus-5-5`, `effort: "medium"`).
  - Fallback : **`Orchestrator (Neon)`** (`antigravity` / `gemini-pro-orchestrator-neon`, medium/high).
- **6. Exploration & secours (0 % quota)** : **`opencode-go/beam-free`**, **`opencode-go/hy4-flash-free`**, **`opencode-go/hungerg-free`**, **`opencode/deepseek-v4.1-flash-free`**.
- **Pièges à quota à éviter** : `opencode-go/kimi-k3` (préférer `kimi-k3.1-pro`), `opencode-go/grok-4.7`, `opencode-go/qwen3.8-max`, `opencode-go/qwen4-max`.

## Projets
Pointeurs texte (pas de submodules), une ligne par dépôt, ajoutée par `/init-project`. Colonnes
fixes, lues par les workflows. Chemin relatif au Home Repo (ou absolu, ou `~/…`) ; Remote `—` si
aucun ; Statut `actif` | `en pause` | `archivé` (`weekly-retro` ne lit que `actif`).

| Nom | Chemin | Remote | Base | Statut |
| :--- | :--- | :--- | :--- | :--- |
| home-repo | `.` | https://github.com/Aubi0ne/home-repo.git | main | actif |
| maisonnee | `../maisonnee` | https://github.com/Aubi0ne/maisonnee.git | main | actif |
