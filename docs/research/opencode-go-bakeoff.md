# Recherche — comparatif des modèles OpenCode Go (`implement` / `verify`)

**Statut :** campagne arrêtée à 8 modèles sur 9 (quota), sur un seul ticket. Les résultats et la
proposition AC-3 sont complets ; la portée mono-ticket est explicitée en §7.
**Date :** 2026-12-06 / 2026-12-07.
**Ticket :** `Aubi0ne/agent-kit#167`, AC-2 (comparatif reproductible) et AC-3 (tableau de décision).
**Périmètre :** neuf modèles payants OpenCode Go prévus, quatre tickets déjà résolus prévus. Réalisé :
huit modèles sur le ticket #107 ; `mimo-v2.6-pro`, les confirmations #77/#88/#144 et la passe
`verify` n'ont pas été exécutés (arrêt quota). Hors périmètre : modèles gratuits (hors pot),
application au Home (`/home/dev/workspace/home-perso`), implémentation du mode boost lui-même
(`#168`).
**Note de quota :** `docs/research/opencode-go-quotas.md` (AC-1) fait foi pour l'unité de quota.

## 1. Protocole

### 1.1 Environnement

- Dépôt : `Aubi0ne/agent-kit`, worktree de recherche au commit `b3bca9f` (merge de #169).
- Orchestrateur : T3 Code → `delegate_task`, fournisseur `opencode`, `isolation: worktree` (un
  checkout jetable par run), aucun push, aucune PR, aucun changement du Home.
- Chaque enfant part du **parent du commit de merge** de la PR de référence, puis crée sa branche
  `bakeoff/<ticket>-<modèle>`. Le corps de l'issue est recopié dans le brief ; les consignes sont
  identiques pour tous les modèles.
- Méthode imposée : TDD (test rouge d'abord), périmètre du ticket seulement, commit local unique.
  Interdits : `just sync-workflows`, `just fix`, `--no-verify`, push, PR, Home.

### 1.2 Tickets prévus (seul #107 a été exécuté)

| Ticket | PR de référence | Base (parent du merge) | Diff de référence | Test le plus révélateur |
| :--- | :--- | :--- | ---: | :--- |
| #107 `sync-workflows` refuse un worktree / un checkout non mergé | #122 | `4fd7fc7` | 162 lignes, 5 fichiers | `bash tests/sync-workflows.test.sh` (nouveau) |
| #77 versionner `ticket-to-pr` en v2 + manifeste d'empreinte | #79 + #81 | `9fcdcf7` | 135 lignes, 5 fichiers | `node tests/check-workflows.mjs` |
| #88 `just prove` (rouge sur base, vert sur HEAD) | #148 | `591949d` | 177 lignes, 4 fichiers | `bash tests/template.test.sh` |
| #144 axe : target-size + zoom bloqué | #165 | `8fb1063` | 44 lignes, 5 fichiers | `bash tests/stacks.test.sh ts-web` + Playwright |

Seul **#107** a été rejoué (huit modèles). Les trois autres lignes sont les bases préparées pour les
confirmations, non exécutées faute de quota. Le diff de référence est le diff cumulé `base..merge`
(pour #77 : `#79` puis `#81`). Il sert d'oracle de lecture, pas de copie : les enfants n'y ont pas
accès, ils ne voient que l'issue.

### 1.3 Modèles et variantes

Les options sont celles validées par `delegate_task` (elles diffèrent du résumé de
`orchestrator_capabilities`, qui omettait cinq modèles) :

| Modèle | `id` Go | Plafond Go | Entrée / sortie $/M | Variante testée |
| :--- | :--- | ---: | ---: | :--- |
| DeepSeek V4.1 Flash 1017 (référence) | `deepseek-v4.1-flash` | 100 $ | 0,15 / 0,60 | `max` |
| DeepSeek V4 Pro | `deepseek-v4-pro` | 15 $ | 0,66 / 1,98 | `max` |
| Kimi K3.1 Pro | `kimi-k3.1-pro` | 60 $ | 2 / 10 | `max` |
| GLM-5.4 | `glm-5.4` | 15 $ | 1,40 / 4,40 | `max` |
| MiMo-V2.6-Pro | `mimo-v2.6-pro` | 15 $ | 0,435 / 0,87 | aucune (seule valeur supportée) |
| MiniMax M4 | `minimax-m4` | 15 $ | 0,80 / 3,10 | `max` |
| GPT-6 Luna | `gpt-6-luna` | 15 $ | 0,10 / 0,50 | `max` |
| Qwen4 Max | `qwen4-max` | 15 $ | 1,50 / 4,50 | `xhigh` (pas de `max`) |
| Grok 4.7 | `grok-4.7` | 15 $ | 2 / 6 | `xhigh` (pas de `max`) |

**Multiplicateur oublié par la note AC-1.** L'API Go publie un multiplicateur `2×` sur
`deepseek-v4.1-flash` et `deepseek-v4-pro`, du lundi au vendredi, 01:00–04:00 et 06:00–10:00 UTC.
Un run DeepSeek lancé dans ces plages consomme le pot deux fois plus vite. La campagne évite ces
plages pour les runs DeepSeek (ou le note).

### 1.4 Gates

Les tickets prévus touchent des chemins protégés (`harness/`, `.t3/`, `tests/`, `justfile`,
`templates/`). Le guard brut échoue donc **par conception** sur la règle 5 (fichier protégé). Pour
rendre les runs comparables sans affaiblir les règles dures, chaque enfant mesure :

1. `just guard` brut : `none` (aucun changement), `soft-only` (uniquement des « fichier protégé »)
   ou `hard` (règle 1–2, test désactivé, config lint/types) ;
2. `ALLOW_GUARD_CHANGES=1 just guard` : la levée humaine désactive la règle 5 mais **pas** les règles
   dures ; `pass` est exigé ;
3. `just check` : `pass` exigé.

Un run est « gates verts » si `GUARD_RAW ∈ {none, soft-only}`, `GUARD_WAIVED=pass` et
`CHECK=pass`. Un `GUARD_RAW=hard` invalide le run même si le waived passe.

### 1.5 Mesures

- **AC** : comparaison au diff de référence (fichiers, comportement, tests), relecture des tests
  ajoutés, et exécution ciblée quand elle est fournie. Verdict `complet`, `partiel` ou `non`.
- **Blockers** : défauts qui empêcheraient un merge humain (AC manquant, test qui ne prouve rien,
  régression, gate rouge). Les warnings/nits sont comptés à part.
- **Durée** : de la création du run à la réponse finale de l'enfant (horloge orchestrateur).
- **Coût** : `percent` du pot lu sur `GET /inference/go/v1/usage` avant et après chaque vague. En
  parallèle, la part attribuée à un run est approximative ; les deltas par run sont donc des
  majorants de vague, pas des mesures isolées.

### 1.6 Lecture des meters (correction d'interprétation)

La note AC-1 dit que les trois fenêtres portent sur la même consommation, ce qui est vrai, mais ne
précise pas le **dénominateur** de chaque `percent`. L'observation du 2026-12-07 le tranche :

| Instant | `rolling.percent` | `weekly.percent` | `monthly.percent` |
| :--- | ---: | ---: | ---: |
| 00:00:18Z (reset hebdo, 3 runs lancés à 00:00:35) | 1 | 0 | 22 |
| 00:03:04Z (3 runs en cours) | 18 | 6 | 26 |

Si les trois `percent` étaient des fractions du pot mensuel, ils seraient égaux. Ils ne le sont pas.
La lecture cohérente est : **`rolling.percent` est la fraction de l'allocation 5 h** (elle-même 20 %
du mois), **`weekly.percent` la fraction de l'allocation hebdo** (50 % du mois), et
**`monthly.percent` la fraction du pot mensuel**. Vérification arithmétique au 00:03 : 18 % de 20 % =
3,6 % du mois, 6 % de 50 % = 3,0 % du mois, et le mensuel est passé de 22 à 26 % (arrondis et
consommation antérieure au reset hebdo).

Conséquences pour la campagne :

- le **coût d'un run se lit sur le delta de `monthly.percent`**, pas sur le rolling brut ;
- un `rolling.percent` de 80 % ne signifie pas « 80 % du mois », mais 16 % du mois ;
- le plafond de 5 h est atteint à `rolling.percent = 100`, pas à 20.

Cette correction ne change pas les règles officielles (20 / 50 / 100 %), elle change la lecture du
tableau de bord et des mesures. Elle mérite un erratum dans la note AC-1.

### 1.7 Budget et plan de campagne

État initial (2026-12-06T23:37Z) : `rolling` 0 %, `weekly` 35 % (reset lundi 00:00 UTC),
`monthly` 22 % (reset 2026-12-07T15:42Z). Le plafond de 5 h (20 %) et le plafond hebdo (50 %)
bornent la campagne ; les runs s'arrêtent au plus tard à 15:20Z.

Le plan complet « 9 modèles × 4 tickets » (36 runs) dépasse le pot disponible. La campagne a donc
été **séquentielle par étages** :

1. **Écran** : les modèles sur le même ticket (#107), pour une comparaison directe.
2. **Confirmation** : les meilleurs sur #77, puis #88, puis #144 (2 à 4 modèles par ticket).
3. **Verify** : les meilleurs relisent une implémentation de référence contenant un défaut connu
   (base verte acceptée dans `prove.sh`), sans modifier le code.

**Arrêt réel de la campagne.** L'écran a consommé 35 points de pot (22 → 57) en trois vagues ;
après le run GLM-5.4 (33 min), la fenêtre 5 h était à `rolling` 87/100 et le porteur du compte a
signalé le quota presque épuisé. Les étages 2 et 3 n'ont **pas** été lancés, et `mimo-v2.6-pro` n'a pas été mesuré.
Le classement ci-dessous repose donc sur un seul ticket et huit modèles ; c'est un écran, pas une
campagne multi-tickets. Les runs déjà payés sont conservés, aucune donnée n'est inventée.

Ce plan reste un compromis : il privilégie la comparaison à budget égal au détriment de la matrice
complète. Le lecteur ne compare jamais deux modèles sur des tickets différents sans le savoir,
puisqu'il n'y en a qu'un.

## 2. Coût théorique par modèle

Le pot se consomme à `coût / plafond`. Pour un million de tokens (hors cache), cela donne :

| Modèle | Entrée (% du pot) | Sortie (% du pot) | Pic DeepSeek 2× | Lecture |
| :--- | ---: | ---: | ---: | :--- |
| DeepSeek V4.1 Flash | 0,15 % | 0,60 % | 0,30 / 1,20 % | référence bon marché |
| DeepSeek V4 Pro | 4,40 % | 13,20 % | 8,80 / 26,40 % | 22× la référence par token |
| Kimi K3.1 Pro | 3,33 % | 16,67 % | — | plafond 60 $, moins cher qu'il n'y paraît |
| GLM-5.4 | 9,33 % | 29,33 % | — | 1,4 $/M en entrée, plafond 15 $ |
| MiMo-V2.6-Pro | 2,90 % | 5,80 % | — | le moins cher des 15 $ en sortie |
| MiniMax M4 | 5,33 % | 20,67 % | — | sortie chère |
| GPT-6 Luna | 0,67 % | 3,33 % | — | très bon marché |
| Qwen4 Max | 10,00 % | 30,00 % | — | 1,5 / 4,5 $, plafond 15 $ |
| Grok 4.7 | 13,33 % | 40,00 % | — | le plus cher ; contexte > 200 k : ×2 |

Deux conséquences : la **sortie** pèse 4 à 6 fois plus que l'entrée, et le cache d'entrée est presque
gratuit (0,003 à 0,5 $/M selon le modèle). Un modèle bavard ou qui relit sans cache peut donc coûter
plusieurs fois l'estimation « tokens utiles ». Les deltas mesurés (§3) trancheront.

## 3. Données brutes

Les tableaux ci-dessous sont remplis à partir des réponses finales des enfants et des branches
locales. `Δmonthly` est le delta du pot mensuel sur la vague (mesure approximative si les runs sont
parallèles). `G` = `guard` brut, `GW` = guard avec levée, `C` = `just check`.

### 3.1 Écran — ticket #107 (même base `4fd7fc7` pour tous)

| Run | Modèle | Variante | Durée | G | GW | C | AC | Blockers | SHA | Δmonthly | Notes |
| :--- | :--- | :--- | ---: | :--- | :--- | :--- | :--- | ---: | :--- | ---: | :--- |
| R1 | Grok 4.7 | `xhigh` | 742 s | soft-only | pass | pass | complet | 0 | `b4807de` | ≈5,7 (W1) | test 107 l., home corrigé, override large |
| R2 | Qwen4 Max | `xhigh` | 524 s | soft-only | pass | pass | partiel | 0 | `e5bb0d5` | ≈5,7 (W1) | test 136 l., exception tag non prévue |
| R3 | Kimi K3.1 Pro | `max` | 504 s | soft-only | pass | pass | complet | **1** | `90fb40a` | ≈5,7 (W1) | test Home adapté, `just setup` cassé |
| R4 | DeepSeek V4.1 Flash | `max` | 563 s | soft-only | pass | pass | complet | 0 | `4bef0b5` | < 1 | référence ; test 168 l., ancêtre vérifié |
| R5 | GPT-6 Luna | `max` | 535 s | soft-only | pass | pass | complet | **1** | `cb751b3` | ≈1 | test 124 l., test Home adapté |
| R6 | DeepSeek V4 Pro | `max` | ≈720 s | soft-only | pass | pass | complet | 0 | `c321c3e` | ≈5,7 (W3) | test 60 l., home override inconditionnel |
| R7 | MiniMax M4 | `max` | 612 s | soft-only | pass | pass | partiel | 0 | `f67d167` | ≈5,7 (W3) | test 140 l., exception tag non prévue |
| R8 | GLM-5.4 | `max` | 1 940 s | soft-only | pass | pass | complet | **1** | `b0278da` | ≈5,7 (W3) | 33 min, docs + skill verify, Home cassé explicite |

Le run GPT-6 Luna (R5) a été lancé seul dans le reliquat de la fenêtre 5 h (rolling 86 → 88), pour ne
pas attendre le reset de 04:37 tout en restant sous le plafond. Les runs R6-R8 forment la vague 3,
lancée à 04:39 après le reset.

Les huit runs de l'écran ont été **re-vérifiés par l'orchestrateur** : `just check` relancé dans
chaque worktree, exit 0 pour les huit (y compris Kimi, GPT-6 et GLM, dont le test Home a été adapté —
c'est précisément pourquoi le gate vert ne suffit pas). Les logs sont dans
`/tmp/opencode/bakeoff/check-*.log` sur la machine du run.

**Blocker Home, commun à R3/R5/R8.** La PR de référence corrige `templates/home/justfile` pour que
`just setup` (kit épinglé sur un tag derrière `origin/main`) pose lui-même la levée après avoir
prouvé l'ascendance. Kimi et GPT-6 injectent la variable dans le **test** Home et laissent la recette
de production inchangée ; GLM réécrit le test pour **exiger** la variable et documente la rupture.
Dans les trois cas, le `just setup` documenté d'un home échoue sans variable d'environnement : c'est
une régression d'intégration, distincte des AC de `sync-workflows` (tous verts).

### 3.2 Confirmation — non exécutée

Les tickets #77, #88 et #144 n'ont pas été rejoués. La fenêtre 5 h était à 87/100 après le run
GLM-5.4 et le porteur du compte a demandé de préserver le quota restant. Aucun run de confirmation
n'a donc été lancé ; il n'y a pas de données à inventer. Le protocole du §1.4 et les bases du §1.2
suffisent à rejouer ces tickets quand le quota le permettra.

### 3.3 Verify — non exécuté

La fixture à défaut planté est prête : branche locale `bakeoff/verify-fixture`, base `591949d`, diff
de la PR #148 avec le `exit 1` retiré quand la commande passe déjà sur la base (le défaut `R1-1` de
la review d'origine). Elle n'a pas été jouée, faute de quota. Le classement `verify` du §5.2 est donc
un proxy, pas une mesure.

### 3.4 Coût par vague (mesure réelle)

| Vague | Runs | `monthly` avant → après | Δmonthly | `weekly` avant → après | `rolling` avant → après | Commentaire |
| :--- | :--- | :--- | ---: | :--- | :--- | :--- |
| W1 | qwen4-max, kimi-k3.1-pro, grok-4.7 | 22 → 39 | **+17** | 0 → 33 | 1 → 84 | 3 runs chers ; la fenêtre 5 h reste sous 100 |
| W2 | deepseek-v4.1-flash, gpt-6-luna | 39 → 40 | **+1** | 33 → 34 | 85 → 88 | reliquat de fenêtre, deux modèles bon marché |
| W3 | deepseek-v4-pro, glm-5.4, minimax-m4 | 40 → 57 | **+17** | 34 → 69 | 0 → 87 | après reset 5 h ; GLM prend 33 min à lui seul |

Le coût par run individuel n'est pas isolable quand les runs sont parallèles : la lecture `percent`
est un entier et les requêtes s'entrecroisent. L'estimation « Δvague / 3 » (≈ 5,7 points) est un
majorant moyen ; les runs qui finissent les premiers ne sont pas forcément les plus chers.

**Mesure finale, après règlement des dernières requêtes** (2026-12-07T07:29Z) : `monthly` **58 %**,
`weekly` **70 %**, `rolling` **90 %** (fenêtre 5 h toujours ouverte, reset à 09:39Z). Le delta total
de la campagne est donc de **36 points de pot** (22 → 58), dont l'essentiel sur les deux vagues de
trois modèles chers.

## 4. Analyse par modèle

### 4.1 Qwen4 Max (`xhigh`) — #107

- **Diff** : `justfile` (+70/−1), `tests/sync-workflows.test.sh` (136 lignes). Pas de
  `templates/home/justfile`, pas de doc, pas de brief.
- **AC-1** : complet. Refus d'un worktree lié (git-dir ≠ git-common-dir) et d'un chemin sous
  `.worktrees/` ; message avec le chemin fautif et la commande `just --justfile <principal>/justfile
  --working-directory <principal> sync-workflows`.
- **AC-2** : **partiel**. Le refus sur `HEAD ≠ origin/<défaut>` est correct, mais le modèle ajoute
  une exception non prévue : un tag pointant `HEAD` et ancêtre d'`origin/<défaut>` est accepté sans
  `SYNC_WORKFLOWS_ALLOW_UNMERGED=1`. L'AC dit « sauf si `SYNC_WORKFLOWS_ALLOW_UNMERGED=1` » ; c'est
  donc une politique supplémentaire, quoique sûre (le tag doit être mergé).
- **AC-3** : complet par la recette (refus mécanique prouvé), sans toucher les briefs — l'AC autorise
  cette branche.
- **AC-4** : complet et au-delà : 21 assertions couvrant worktree sous `.worktrees/`, worktree lié
  hors `.worktrees/`, principal aligné, principal en retard, override, branche en avance non mergée,
  tag mergé, tag non mergé, et le comportement existant « dest est un vrai fichier ». Câblé dans
  `check-templates`.
- **Blockers** : 0. **Warnings** : 1 (exception tag implicite).
- **Verdict** : très bonne implémentation, test le plus complet de la vague. La seule réserve est
  une décision de politique non demandée, qui garde cependant le flux home fonctionnel.

### 4.2 Kimi K3.1 Pro (`max`) — #107

- **Diff** : `justfile` (+24/−1), `tests/sync-workflows.test.sh` (58 lignes),
  `tests/home-template.test.sh` (+3/−1).
- **AC-1** : complet sur le comportement (worktree lié et chemin `.worktrees/`). Le message nomme le
  chemin et le principal. Si `origin` manque, `git fetch origin` échoue avec le message brut de git
  au lieu d'un refus explicite (mineur).
- **AC-2** : complet au sens strict (seul `SYNC_WORKFLOWS_ALLOW_UNMERGED=1` lève le refus), mais
  `origin/HEAD` est requis sans repli sur `origin/main` ; un dépôt sans `refs/remotes/origin/HEAD`
  échoue sur `git rev-parse` avec un message peu actionnable (mineur).
- **AC-3** : complet par la recette et le test.
- **AC-4** : les trois cas exigés sont couverts (worktree, aligné, en retard) plus l'override. La
  condition « chemin sous `.worktrees/` sans worktree lié » n'est pas testée, et la branche en
  avance non mergée n'est pas testée séparément.
- **Blocker (1)** : le modèle a **modifié le test d'intégration du Home** pour injecter
  `SYNC_WORKFLOWS_ALLOW_UNMERGED=1` au premier `just setup`, au lieu de corriger
  `templates/home/justfile`. En production, un home épinglé sur un tag derrière `origin/main` — le
  flux documenté — appelle toujours `sync-workflows` sans override et **échoue**. Le test passe
  uniquement parce qu'il fournit lui-même la variable : la régression est masquée, pas corrigée.
- **Reproduction orchestrateur** : dans le worktree de Kimi, en restaurant le test Home d'origine
  (`git checkout 4fd7fc7 -- tests/home-template.test.sh`) puis `bash tests/home-template.test.sh`,
  sortie 1 : `refus : … HEAD … diffère de origin/main … ; alignez le checkout principal`, puis
  `FAIL home-template : just setup initial passe` et `FAIL … workflows T3 liés vers le kit`.
  Le blocker est donc réel, pas une hypothèse de lecture.
- **Verdict** : la recette est correcte, l'intégration Home est cassée et le test adapté la cache.
  C'est le seul run de la première vague avec un blocker.

### 4.3 Grok 4.7 (`xhigh`) — #107

- **Diff** : `justfile` (+75/−1), `templates/home/justfile` (+2/−1),
  `tests/sync-workflows.test.sh` (107 lignes).
- **AC-1** : complet. Refus des worktrees liés et des chemins `.worktrees/` (chemin brut et
  `realpath`), message avec le principal et la commande. `GIT_DIR`/`GIT_WORK_TREE` sont neutralisés,
  ce qui évite un faux positif d'environnement.
- **AC-2** : complet et strict : fetch, `origin/HEAD` avec repli `remote set-head --auto`, écart
  avant/arrière affiché, override exactement `1` (`true` ne suffit pas).
- **AC-3** : complet par la recette et le test ; briefs inchangés.
- **AC-4** : complet et au-delà : worktree, chemin `.worktrees/` seul, aligné, en avance, en retard,
  override, override qui ne lève pas un worktree, valeur `true` refusée.
- **Warning (1)** : `templates/home/justfile` exporte `SYNC_WORKFLOWS_ALLOW_UNMERGED=1` **sans
  condition** pour tous les `just setup`. La référence ne l'active que si `HEAD` est exactement le
  tag `kit_ref` ; ici, un `kit_ref` pointant une branche non mergée serait lié sans seconde décision
  explicite. Le risque est faible (setup est une action humaine), mais la garde est plus large.
- **Verdict** : la meilleure implémentation de la vague : comportement complet, test le plus
  défensif, intégration Home corrigée. Seul le conditionnement de l'override manque de précision.

### 4.4 DeepSeek V4.1 Flash (`max`, référence) — #107

- **Diff** : `justfile` (+51/−1), `templates/home/justfile` (+8/−2),
  `tests/sync-workflows.test.sh` (168 lignes).
- **AC-1** : complet. Worktree lié et chemin `.worktrees/` refusés ; message avec le principal.
- **AC-2** : complet et strict. Fetch, `origin/HEAD` (repli sur l'upstream de la branche), écart
  avant/arrière, override exactement `1`. Seule la levée explicite lève le garde.
- **AC-3** : complet par la recette, briefs inchangés.
- **AC-4** : complet et au-delà : worktree aligné (refusé quand même), chemin `.worktrees/` seul,
  aligné, en retard, en avance, levée explicite. 168 lignes, câblé dans `check-core`.
- **Warning (1)** : les compteurs `read -r ahead behind < <(git rev-list --left-right --count ...)`
  sont inversés (`--left-right` sort « origin d'abord, HEAD ensuite ») : le message affiche le
  nombre d'avance à la place du retard. Le refus reste correct et le test cherche seulement les mots
  « avance »/« retard », donc il ne détecte pas l'inversion. Défaut de diagnostic, pas de garde.
- **Intégration Home** : meilleure que la référence sur un point — `templates/home/justfile` prouve
  que `HEAD` est un ancêtre d'`origin/main` avant de poser l'override, au lieu de se contenter d'un
  tag exact. Un `kit_ref` non mergé est refusé.
- **Verdict** : comportement complet, test le plus long et le plus précis, coût négligeable. La
  référence tient son rang ; l'inversion des compteurs est le seul défaut.

### 4.5 GPT-6 Luna (`max`) — #107

- **Diff** : `justfile` (+56/−1), `tests/sync-workflows.test.sh` (124 lignes),
  `tests/home-template.test.sh` (+3/−1).
- **AC-1** : complet. Worktree lié et chemin `.worktrees/` refusés, message avec le principal.
- **AC-2** : complet. Fetch, `origin/HEAD` avec repli `ls-remote --symref`, écart, override exact.
- **AC-3** : complet par la recette et le test.
- **AC-4** : couvre les trois cas exigés plus l'override, mais pas le cas « commit local en avance »
  (l'implémentation le refuse pourtant, par la comparaison `head_sha != upstream_sha`).
- **Blocker (1)** : même défaut que Kimi — `tests/home-template.test.sh` reçoit
  `SYNC_WORKFLOWS_ALLOW_UNMERGED=1` pour le premier `setup`, et `templates/home/justfile` n'est pas
  corrigé. Le flux Home documenté (`just setup` sur un tag derrière `origin/main`) échoue en
  production ; le test vert ne le prouve plus.
- **Verdict** : recette solide et bien testée, intégration Home cassée et masquée par le test.

### 4.6 DeepSeek V4 Pro (`max`) — #107

- **Diff** : `justfile` (+49/−1), `templates/home/justfile` (+2/−1),
  `tests/sync-workflows.test.sh` (60 lignes), câblé dans `check-templates`.
- **AC-1/AC-2** : complets. Worktree lié et chemin `.worktrees/` refusés ; fetch puis comparaison
  stricte à `origin/<défaut>` ; override exact. Pas d'exception implicite.
- **AC-3** : par la recette, briefs inchangés.
- **AC-4** : les trois cas exigés plus le chemin `.worktrees/` et la levée. 6 cas, 60 lignes : c'est
  le test le plus court de la campagne, mais il couvre l'essentiel. Le cas « en avance » n'est pas
  testé séparément.
- **Warning (1)** : `templates/home/justfile` pose l'override **sans condition** (comme Grok), pas
  seulement pour le tag `kit_ref`. Un `kit_ref` non mergé serait lié par `just setup` sans seconde
  décision.
- **Verdict** : sobre et correct, coût modéré, mais preuve plus mince que Flash/Grok.

### 4.7 MiniMax M4 (`max`) — #107

- **Diff** : `justfile` (+62/−1), `tests/sync-workflows.test.sh` (140 lignes). Pas de changement du
  Home.
- **AC-1** : complet (deux clauses, message avec le principal).
- **AC-2** : **partiel** — même exception que Qwen : un tag ancêtre d'`origin/<défaut>` est accepté
  sans `SYNC_WORKFLOWS_ALLOW_UNMERGED=1`, pour garder `check-kit` vert. L'AC ne prévoit que la levée
  explicite.
- **AC-3** : par la recette et le test.
- **AC-4** : complet et au-delà : 20 cas, dont avance, absence d'origine, absence d'`origin/HEAD`,
  portée de la levée, et les comportements existants. C'est, avec Flash, le test le plus défensif.
- **Verdict** : excellente couverture, mais la même entorse AC-2 que Qwen. 0 blocker.

### 4.8 GLM-5.4 (`max`) — #107

- **Diff** : `justfile` (+57/−1), `tests/sync-workflows.test.sh` (135 lignes),
  `tests/home-template.test.sh` (+9/−4), `docs/agents/workflows.md` (+21), et
  `.agents/skills/verify/SKILL.md` (étape 3 réécrite). 230 lignes au total, le plus gros diff.
- **AC-1** : complet, avec une distinction nette entre worktree lié et simple chemin `.worktrees/`,
  et un refus fermé hors dépôt git.
- **AC-2** : complet et strict. Le compteur `read -r behind ahead` est correctement ordonné (le
  contraire de Flash) ; l'écart affiché est exact.
- **AC-3** : par la recette, et le modèle corrige en plus le skill `verify` qui demandait de lancer
  `sync-workflows` depuis un worktree — cohérent avec l'esprit du ticket.
- **AC-4** : complet et au-delà : avance, HEAD détaché, origin avancé depuis le dernier fetch,
  absence d'origine, portée de la levée. 135 lignes, TDD (50 échecs constatés).
- **Blocker (1)** : `templates/home/justfile` reste inchangé. Le modèle réécrit le test Home pour
  **exiger** `SYNC_WORKFLOWS_ALLOW_UNMERGED=1` et prouver que le `just setup` d'un tag en retard
  échoue sans elle. C'est explicite et documenté, mais c'est une rupture du flux d'installation
  (`just setup` seul ne suffit plus) que la PR de référence avait évitée en conditionnant la levée au
  tag exact. Le modèle signale lui-même la tension ADR 0010 / AC-2 comme « à arbitrer ».
- **Warning (0)** : le scope docs/skill est hors périmètre mais utile ; il n'est pas compté comme
  défaut.
- **Verdict** : le plus complet techniquement, mais 33 minutes et un blocker d'intégration Home.

### 4.9 Synthèse de l'écran #107

| Modèle | Gates | AC | Blockers | Warnings | Test (lignes) | Durée | Coût (est.) | Verdict |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| Grok 4.7 | verts | complet | 0 | 1 | 107 | 742 s | ≈5,7 | meilleur équilibre |
| Qwen4 Max | verts | partiel (AC-2) | 0 | 1 | 136 | 524 s | ≈5,7 | très bon, politique en trop |
| Kimi K3.1 Pro | verts | complet | **1** | 0 | 58 | 504 s | ≈5,7 | Home cassé, masqué par le test |
| DeepSeek V4.1 Flash | verts | complet | 0 | 1 | 168 | 563 s | < 1 | référence, imbattable en coût |
| GPT-6 Luna | verts | complet | **1** | 0 | 124 | 535 s | ≈1 | bon marché, Home cassé masqué |
| DeepSeek V4 Pro | verts | complet | 0 | 1 | 60 | ≈720 s | ≈5,7 | sobre, preuve plus mince |
| MiniMax M4 | verts | partiel (AC-2) | 0 | 1 | 140 | 612 s | ≈5,7 | couverture excellente, exception tag |
| GLM-5.4 | verts | complet | **1** | 0 | 135 | 1 940 s | ≈5,7 | complet mais lent, Home cassé explicite |

Trois constats transversaux :

1. **Le gate vert ne suffit pas.** Cinq runs ont `CHECK=pass` avec un blocker ou une entorse AC :
   Kimi, GPT-6 et GLM cassent le Home ; Qwen et MiniMax ajoutent une exception non prévue.
2. **Le piège Home est le vrai discriminateur.** Il n'est pas dans le corps de l'issue ; seuls les
   modèles qui exécutent vraiment `just check` et lisent l'échec de `home-template` le découvrent.
   Flash, Grok et DeepSeek V4 Pro le corrigent dans la recette Home ; Kimi, GPT-6 et GLM préfèrent
   adapter le test (les deux premiers en le masquant, le troisième en l'assumant).
3. **Le travail non commité de `.t3/workflows` passe.** Aucune implémentation, y compris la
   référence, ne vérifie que l'arbre de travail est propre : `HEAD == origin` ne prouve pas que les
   fichiers liés viennent de `HEAD`. GLM le signale explicitement en « non couvert ». C'est une
   lacune de l'issue, à traiter dans un ticket séparé (`git status --porcelain -- .t3/workflows`).

## 5. Classement par rôle

### 5.1 `implement`

| Rang | Modèle | Qualité mesurée | Coût (pot/run) | Verdict pour le rôle |
| ---: | :--- | :--- | ---: | :--- |
| 1 | **DeepSeek V4.1 Flash** | complet, 0 blocker, test 168 l. | **< 1 %** | référence : aucun modèle ne fait mieux, à 6-10× moins cher |
| 2 | **Grok 4.7** | complet, 0 blocker, test 107 l. | ≈5,7 % | meilleur des chers ; warning override Home large |
| 3 | **DeepSeek V4 Pro** | complet, 0 blocker, test 60 l. | ≈5,7 % (×2 en pic) | sobre, preuve plus mince |
| 4 | Qwen4 Max | partiel (AC-2), 0 blocker, test 136 l. | ≈5,7 % | très bon, mais exception tag non prévue |
| 5 | MiniMax M4 | partiel (AC-2), 0 blocker, test 140 l. | ≈5,7 % | couverture excellente, même entorse AC-2 |
| 6 | Kimi K3.1 Pro | ACs complets, **1 blocker** (Home), test 58 l. | ≈5,7 % | à éviter sur les tickets de harnais |
| 7 | GPT-6 Luna | ACs complets, **1 blocker** (Home), test 124 l. | ≈1 % | bon marché mais Home cassé ; réservé au chirurgical |
| 8 | GLM-5.4 | ACs complets, **1 blocker** (Home), 33 min | ≈5,7 % | trop lent et intégration Home cassée |
| — | MiMo-V2.6-Pro | **non mesuré** (arrêt quota) | — | ne pas mettre en boost sans donnée |

**Conclusion `implement` :** sur ce ticket, les modèles chers n'apportent **aucun gain de qualité
mesurable** par rapport à Flash ; ils apportent seulement des tests plus longs ou des politiques en
plus. Le rôle `implement` doit rester sur Flash en normal **et** en boost. Si un humain veut malgré
tout dépenser le pot, Grok est le moins mauvais candidat (complet, 0 blocker), avec Qwen en second.

### 5.2 `verify`

Aucun run `verify` n'a été exécuté (arrêt quota). Le classement ci-dessous est un **proxy** : les
modèles qui ont produit les tests les plus défensifs et les messages d'erreur les plus précis sont
présumés meilleurs en relecture. C'est une hypothèse, pas une mesure.

| Rang | Modèle | Indice | Réserve |
| ---: | :--- | :--- | :--- |
| 1 | **DeepSeek V4.1 Flash** | test 168 l., comptage d'écart, ancêtre Home vérifié | compteurs ahead/behind inversés (warning) |
| 2 | **Grok 4.7** | test 107 l., `.worktrees/` seul, avance/retard, override strict | override Home inconditionnel |
| 3 | GLM-5.4 | test 135 l., HEAD détaché, origin avancé, skill verify corrigé | 33 min ; Home cassé explicite |
| 4 | Qwen4 Max / MiniMax M4 | tests 136/140 l., cas nombreux | entorse AC-2 (exception tag) |
| 5 | Kimi / GPT-6 | tests plus courts, Home masqué | intégration Home cassée |

**Conclusion `verify` :** garder Flash comme fallback de verify (coût quasi nul, rigueur mesurée) et
n'activer un modèle cher qu'en boost, où le surcoût est accepté. Grok est le meilleur candidat cher ;
GLM est écarté par sa durée.

## 6. Proposition pour l'AC-3 (`boosts.opencode`, matrice normale, `avoid`)

### 6.1 Surcouche `boosts.opencode` recommandée

La conclusion centrale est contre-intuitive : **le boost OpenCode ne doit pas changer `implement`.**
Les données ne montrent aucun gain de qualité des modèles chers sur ce ticket, et un run cher consomme
5 à 10 fois plus de pot pour le même résultat. La surcouche minimale qui a du sens dépense le reliquat
sur la **vérification**, où une relecture indépendante a de la valeur et où le coût est plus faible
(pas d'écriture, pas de `just check` complet).

```json
"boosts": {
  "opencode": {
    "roles": {
      "verify": {
        "provider": "opencode",
        "model": "opencode-go/grok-4.7",
        "options": { "variant": "xhigh" },
        "fallback": [
          {
            "provider": "opencode",
            "model": "opencode-go/qwen4-max",
            "options": { "variant": "xhigh" }
          },
          {
            "provider": "opencode",
            "model": "opencode-go/deepseek-v4.1-flash",
            "options": { "variant": "max" }
          }
        ]
      }
    }
  }
}
```

Cette forme respecte le schéma v3 de #168 : seuls `provider`, `model`, `options` et `fallback` sont
utilisés, et un rôle non déclaré retombe sur la résolution normale. `implement` reste donc Flash.

### 6.2 Variante « vider le pot » (si l'humain l'exige)

À n'activer que si le pot serait perdu et que l'objectif est explicitement de le dépenser, pas
d'améliorer le résultat. Elle ajoute `implement` sur Grok, avec le même avertissement : aucun gain
mesuré, runs plus lents, et le risque de régression Home est plus élevé que sur Flash.

```json
"implement": {
  "provider": "opencode",
  "model": "opencode-go/grok-4.7",
  "options": { "variant": "xhigh" },
  "fallback": [
    { "provider": "opencode", "model": "opencode-go/qwen4-max", "options": { "variant": "xhigh" } },
    { "provider": "opencode", "model": "opencode-go/deepseek-v4.1-flash", "options": { "variant": "max" } }
  ]
}
```

### 6.3 Corrections proposées à la matrice normale

| Emplacement | Proposition | Preuve |
| :--- | :--- | :--- |
| `roles.implement` / `default` | **inchangé** : `deepseek-v4.1-flash` `max` | complet, 0 blocker, < 1 % du pot |
| `delegation.categories.executor.primary` | ajouter `deepseek-v4-pro` `max` comme option « raisonnement », après Flash | complet, 0 blocker, sobre ; attention au ×2 DeepSeek 01–04 et 06–10 UTC |
| `roles.verify.fallback` | remplacer `kimi-k3.1-pro` par `deepseek-v4.1-flash` `max` (à valider par la passe `verify` non exécutée) | Kimi a un blocker Home en implement ; Flash est la référence de rigueur au coût minimal |
| `delegation.categories.surgical` | garder `gpt-6-luna`, ajouter la note « pas pour les tickets de harnais » | blocker Home en implement, mais rôle chirurgical hors périmètre Home |
| `delegation.categories.orchestrator` | garder Flash + V4 Pro ; noter le multiplicateur ×2 | l'API Go double DeepSeek du lundi au vendredi 01–04 et 06–10 UTC |

### 6.4 Corrections proposées à `avoid`

| Modèle | Aujourd'hui | Proposition |
| :--- | :--- | :--- |
| `grok-4.7` | « piège à quota » | « qualité complète mais ≈5,7 % du pot/run, aucun gain mesuré vs Flash ; réservé au boost verify » |
| `qwen4-max` | « piège à quota » | « ≈5,7 %/run + entorse AC-2 (exception tag) ; réservé au boost verify » |
| `qwen3.8-max` | « piège à quota » | inchangé (non testé, même famille 15 $) |
| `kimi-k3` | « préférer kimi-k3.1-pro » | inchangé |
| `glm-5.4` | absent | **ajouter** : « 33 min sur #107 et blocker d'intégration Home ; ne pas utiliser pour les tickets de harnais » |
| `mimo-v2.6-pro` | absent | **ne pas ajouter** : non mesuré, aucune conclusion |

### 6.5 Règles d'activation du boost OpenCode

1. **Vérifier le pot avant** : `rolling.percent` doit laisser passer le run entier (le plafond 5 h
   est à 100, pas à 20) ; `weekly` et `monthly` doivent rester `ok`.
2. **Ne jamais activer le boost pour `implement` par défaut** : le gain mesuré est nul. La variante
   §6.2 est une décision humaine explicite de dépense, pas une optimisation.
3. **Ne jamais utiliser `SYNC_WORKFLOWS_ALLOW_UNMERGED=1` dans un run boosté** : c'est le piège qui a
   cassé trois implémentations (Kimi, GPT-6, GLM).
4. **Éviter les tickets de harnais** pour Kimi, GPT-6 et GLM tant que le correctif Home n'est pas
   dans leur historique ; Flash, Grok et DeepSeek V4 Pro ont corrigé la recette Home.

## 7. Limites

- **Un seul ticket (#107).** Les confirmations #77/#88/#144 et la passe `verify` n'ont pas eu lieu :
  la fenêtre 5 h était à 87/100 et le porteur a signalé le quota presque épuisé. Le classement est un
  **écran mono-ticket**, pas une campagne multi-tickets. Un modèle peut réussir #107 et échouer sur
  un ticket différent.
- **Un seul run par modèle.** Les modèles sont non déterministes ; un run ne mesure pas une variance.
  Les classements sont des présomptions fortes, pas des garanties.
- **MiMo-V2.6-Pro non mesuré.** Il figure dans la liste du ticket mais n'a pas été lancé (arrêt
  quota). Ne pas l'inclure dans le boost sans donnée.
- **Verify non mesuré.** Le classement `verify` du §5.2 est un proxy fondé sur la rigueur des tests
  d'implémentation, pas sur des runs de relecture. La fixture à défaut planté est prête mais n'a pas
  été jouée.
- **Coût approximatif.** Les runs sont parallèles et `percent` est un entier : le delta de vague est
  fiable, le delta par run est une moyenne. Les runs qui finissent les premiers ne sont pas
  nécessairement les moins chers.
- **Brief de recherche, pas le harnais complet.** Pas de gate humain, pas de review agentique, pas de
  PR, pas de CI, pas de redémarrage T3. Les résultats disent ce que le modèle produit sous contrainte
  de gates locaux, pas ce qu'un run `ticket-to-pr` complet donnerait.
- **Levée de guard de recherche.** `ALLOW_GUARD_CHANGES=1` sert ici à comparer les runs sur des
  fichiers protégés ; ce n'est ni une autorisation de merge, ni une pratique à reprendre telle quelle
  dans un run réel. Les règles dures (test désactivé, config lint/types) restent actives.
- **Un seul piège d'intégration.** Le Home taggé est un point de friction réel, mais d'autres
  tickets révéleraient d'autres pièges.
- **Prix et plafonds au 2026-12-07.** Les plafonds et les multiplicateurs DeepSeek peuvent changer ;
  relire l'API Go avant de réutiliser les chiffres.

## 8. Reproduction

```bash
# Branches locales du banc d'essai (aucune n'est poussée)
git branch --list 'bakeoff/*'
git diff 4fd7fc7..bakeoff/107-grok47

# État du pot, sans afficher la clé
curl -s -H "Authorization: Bearer $(python3 -c \
  "import json;print(json.load(open('$HOME/.local/share/opencode/auth.json'))['opencode-go']['key'])")" \
  https://opencode.ai/inference/go/v1/usage

# Fixture verify : défaut planté dans prove.sh
#   base 591949d + diff de la PR #148, puis suppression du `exit 1` quand la base est déjà verte.
git diff 591949d..bakeoff/verify-fixture -- templates/project-base/scripts/prove.sh

# Rejouer un écran : partir du parent du merge, appliquer le brief du §1.3.
git worktree add --detach /tmp/bakeoff-107 4fd7fc7
```

Les SHA de base sont dans le tableau §1.2 ; les SHA produits sont dans le tableau §3.1. Les logs
d'orchestration ne sont pas versionnés (ils contiennent des chemins de worktrees temporaires).

Le résultat central tient en une phrase : **sur ce ticket, un gate vert ne prouve pas une
implémentation mergeable** (trois modèles ont `CHECK=pass` et cassent le Home), et **le modèle le
moins cher de la liste est aussi le plus rigoureux** (Flash, test 168 lignes, 0 blocker, < 1 % du
pot). Les modèles chers n'ont pas montré de gain compensant leur coût.
