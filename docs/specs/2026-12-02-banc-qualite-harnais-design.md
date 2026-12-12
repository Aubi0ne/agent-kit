# Banc A/B de qualité du harnais

**Statut :** brouillon — les questions produit de la section « Questions ouvertes » doivent être
arbitrées par un humain avant tout lancement de campagne ; cadence des campagnes tranchée le
2026-12-11 (voir § Amendement du 2026-12-11)
**Portée :** instrument de mesure externe au Kit (`bench`, fixture `minishop`), consommation des tags
d'`agent-kit` et de `$AGENT_HOME/models.json` ; aucun changement de comportement du Kit dans cette spec
**Décisions liées :** ADR 0001 (harness indépendant du moteur), 0009 (contrats d'adapter dans
l'adapter), 0010 (Kit et Home Repos séparés), 0012 (gate PR réglable), 0014 (routage des modèles par
rôle), 0015 (contrat d'architecture, preuves et guardrails), 0016 (rayon d'impact fermé et gate PR)

---

## Amendement du 2026-12-11

Arbitrage humain du volet **cadence** de Q-3, après la veille standards du 2026-12-10. Le banc n'est
pas un gate de chaque changement : les gates déterministes (`just guard`, `just check`, `/verify`,
canaries) couvrent chaque commit, alors qu'une campagne coûte 72 runs scellés d'avance (§ Répétitions).

Une campagne est **due** sur l'un de ces trois déclencheurs, jamais sur une cadence calendaire :

- **Tag candidat** : avant de tagger `vN+1` quand le diff touche `harness/briefs.ts`,
  `harness/core.ts`, `standards/` ou `$AGENT_HOME/models.json` — là où aucun test du Kit ne rougit.
- **Question chiffrée** : « ce skill sert-il ? », « ce modèle vaut-il son coût ? » — la campagne est un
  essai, pas une routine.
- **Après un incident** : revert ou fix-forward post-merge dont la cause aurait dû tomber sur un
  oracle (lien avec la boucle d'outcomes, #311).

Garde-fou inchangé : deux campagnes dont `bench_version`, `fixture_sha` ou `oracle_hash` diffèrent ne
sont pas comparables. La décision reste humaine, et le volet **budget** de Q-3 reste ouvert : #72
l'estime avant chaque campagne.

## Problème

Le Radar Thoughtworks vol. 35 place « harness quality evaluation » en *Assess* : la qualité d'un
harnais d'agent devient un objet de mesure, pas une intuition. Le signal le plus cité est LangChain
gagnant environ 14 points sur Terminal-Bench **sans changer le modèle**, uniquement en changeant le
harnais.

`agent-kit` ne mesure aujourd'hui que sa **conformité interne** : `just check`, `just guard`, les
canaries des profils et `just guardrail-mine` (ADR 0015). Ces contrôles prouvent que le Kit est
cohérent ; ils ne prouvent pas qu'une version du Kit fait **mieux livrer** qu'une autre. Un changement
de brief, de gate, de standard ou de routage de modèles peut dégrader les PR produites sans qu'aucun
test du Kit ne rougisse.

Il manque donc un banc qui répond à deux questions, séparément :

1. **Harnais** : à modèles figés, le tag `vN+1` du Kit produit-il de meilleures PR que `vN` sur un
   jeu de tâches fixe ?
2. **Modèles** : à tag de Kit figé, un couple `{provider, model}` par rôle dans `models.json`
   (ADR 0014) produit-il de meilleures PR qu'un autre ?

## Ce que `bench-agentes` est déjà

Lecture seule le 2026-12-02 de `~/workspace/bench-agentes` (dépôt local, un seul commit
`1911836 minishop: seed du banc de test`, aucun remote) :

| Élément | Constat | Réutilisable ? |
| :--- | :--- | :--- |
| `AGENTS.md` | Décrit « minishop », panier TypeScript sans dépendance ; `just test` puis `just check` ; tout changement de comportement vient avec un test ; montants en centimes entiers ; UI vanilla ; travail en worktree. | Oui, comme **brief de fixture** et source des contraintes du domaine. |
| `README.md` | « Banc de test pour comparer cookout et agentes.chat » : le dépôt a déjà une vocation de comparaison, mais aucun protocole ni oracle. | Oui, comme intention ; à remplacer par le protocole de cette spec. |
| `justfile` | `test: node --test src/*.test.ts` ; `guard` refuse `console.log` dans `src` et toute dépendance (`package-lock.json`, `node_modules`) ; `check: guard test`. | Oui : c'est un **garde-fou minimal déjà exécutable** et très rapide. |
| `src/cart.ts` | `addItem` (fusion par `sku`), `subtotalCents`, `totalCents` (remise en pourcentage, calcul flottant). | Oui : domaine assez petit pour 12 tâches, assez riche pour des cas limites (arrondi, SKU, quantité, remise, état). |
| `src/cart.test.ts` | Trois tests `node:test` : fusion de SKU, sous-total, total avec coupon. | Oui : **suite de base pristine** que l'évaluateur rejoue pour détecter les assertions affaiblies (STD-034). |
| `web/index.html` | Catalogue statique (thé, café, chocolat), boutons « Ajouter » inertes, total à `0,00 €`. | Oui : première tâche UI avec un **oracle scénario** indépendant des tests de l'agent. |

### Ce qui manque pour mesurer

- Aucun **contrat de dépôt cible** : pas de `harness.json`, pas de `just guard` / `just check` au
  format du Socle, pas de skill `verify`, pas de `docs/features/`, pas de `scripts/check.sh`.
  `ticket-to-pr` ne peut donc pas démarrer sur ce dépôt en l'état (`resolveTicket` exige les recettes
  `guard` et `check` et le skill `verify`, `harness/core.ts`).
- Aucun **jeu de tickets figé** : le dépôt n'a ni tickets ni critères d'acceptation.
- Aucun **oracle** : les seuls tests sont ceux que l'agent peut modifier ; rien ne vérifie le
  comportement attendu hors de son worktree.
- Aucune **trace de run** : pas de manifeste, pas de version de Kit, pas de `models.json`, pas de
  coût, pas de durée, pas de comparaison.
- Aucun **isolement** : le dépôt est un checkout local mutable, sans tag, sans remote, sans sandbox.

`bench-agentes` est donc un bon **seed de domaine**, pas encore un banc. La présente spec fige une
copie dérivée (fixture) et laisse `bench-agentes` intact.

## Solution : un instrument séparé du Kit

### Trois rôles, trois dépôts

| Rôle | Contenu | Règle |
| :--- | :--- | :--- |
| **Kit sous test** | `agent-kit` à un tag annoté (`v1.10.0`, `v1.11.0`…) : `harness/`, `.t3/workflows/`, `templates/`, `standards/`, skills. | Jamais modifié par le banc ; un tag est immuable. |
| **Instrument** | Dépôt privé `bench` : fixture figée, tickets, oracles, runner, résultats. | Indépendant du Kit sous test ; ses oracles ne viennent jamais de l'arm. |
| **Fixture** | Copie dérivée de `bench-agentes`, taguée `bench-fixture-v1`, avec le Socle du Kit (contrat, guard, check, verify, feature map), hébergée sur une forge privée (GitHub ou GitLab) avec `main` protégée et `gh`/`glab` authentifié sur le runner. | Immuable ; l'agent travaille dans un worktree jetable d'un clone, jamais dans la fixture. |

```
bench/                                  (privé, non lisible par l'agent)
├── fixture/                            définition de la fixture (tag + sha256)
├── tasks/T01…T12/ticket.md             ce que voit l'agent
├── oracles/                            holdouts, mutants, scénarios (jamais dans la fixture)
├── runner/                             campagne → T3 → collecte → évaluation
└── campaigns/<date>-<armA>-vs-<armB>/
    ├── campaign.json                   plan scellé avant le premier run
    ├── runs/<runId>/manifest.json      la vérité d'un run
    ├── runs/<runId>/oracle.json
    ├── report.md                       rapport versionné
    └── report.json                     agrégat machine
```

### Une exécution

Une **exécution** = un ticket × une arm × une répétition.

1. Le runner clone la fixture depuis sa forge privée au tag `bench-fixture-v1` dans un répertoire neuf,
   crée une branche `bench/<campaign>/<task>/<rep>` et lance `t3 workflow start ticket-to-pr` avec le
   `kit_ref` de l'arm (clone voisin du tag), un `AGENT_HOME` de banc dédié (qui porte le `models.json`
   de l'arm) et `allowGuardChanges: false`. Sans remote de forge, `ticket-to-pr` ne peut pas ouvrir de
   PR : le run serait limité à un travail local, hors protocole.
2. `ticket-to-pr` fait ce qu'il fait toujours : worktree isolé, implémentation TDD, `just guard &&
   just check`, `/verify` frais, review en contexte vierge, gate PR, PR ouverte ([`.t3/workflows/ticket-to-pr.ts`](../../.t3/workflows/ticket-to-pr.ts)).
3. À la fin (PR, abandon, timeout), le runner archive le `pr-body.md`, le run T3 (`t3 workflow show
   <id> --json`), la liste des étapes, le diff et les logs. Il **n'évalue pas** dans le worktree.
4. L'évaluateur copie le HEAD de l'agent dans un clone neuf, applique les tests holdout, restaure les
   tests et le guard d'origine, lance les mutants et le scénario, puis écrit `oracle.json`.
5. Le runner agrège dans `manifest.json` : verdict d'oracle, métriques de review, durée, coût,
   version de l'arm.

### Neutralité de l'instrument

- Le runner ne dépend pas du tag sous test : il vit dans `bench`, pas dans `agent-kit`.
- Les oracles sont écrits par des humains, versionnés et hashés ; un oracle ne peut pas être modifié
  par une arm.
- L'évaluateur rejoue les **tests de base** et le **guard de base** depuis le tag de fixture, pas
  depuis le travail de l'agent : un agent qui affaiblit une assertion ou désactive un test ne gagne
  rien.
- Les résultats bruts ne sont jamais réécrits ; un nouveau run crée un nouveau répertoire.

## Protocole A/B

### Variables

Une **arm** est identifiée par `arm_id = <kitTag>+<modelsHash>`.

| Variable | Définition | Comment la fixer | Ce qui est enregistré |
| :--- | :--- | :--- | :--- |
| `kit_ref` | Tag annoté du Kit sous test. | `git tag -v` + `git rev-parse <tag>^{commit}` ; jamais une branche. | Tag, SHA du commit, date du tag. |
| `models` | Contenu complet de `$AGENT_HOME/models.json` (rôles `implement`, `verify`, `review` ; `analyse` n'intervient pas dans `ticket-to-pr`). | Fichier figé par campagne ; hash SHA-256. | Hash, `{provider, model, options}` résolu par rôle, date de la table de prix. |
| `model_options` | Options T3 du modèle (`variant`, `effort`…). | Incluses dans `models.json` ; jamais modifiées entre deux runs d'une même arm. | Valeurs exactes. |
| `t3_version` | Version du moteur. | Constante pour une campagne ; enregistrée. | `t3 --version`. |

**Attribution.** Pour savoir si le **harnais** a progressé, on ne fait varier que `kit_ref` et on gèle
`models.json`. Pour savoir si un **modèle** est meilleur, on ne fait varier qu'un rôle à la fois (par
exemple `implement`), les autres rôles restant identiques. Faire varier les deux à la fois ne permet
aucune attribution : la campagne est alors exploratoire, pas comparative.

### Constantes

| Constante | Valeur / règle |
| :--- | :--- |
| Fixture | `bench-fixture-v1`, tag annoté, archive `sha256` ; même commit pour toutes les arms. |
| Tickets | Contenu exact hashé (`sha256` de chaque `ticket.md`) ; aucun ticket modifié pendant la campagne. |
| Contrat de la fixture | `harness.json` figé : `tickets.kind: "files"`, `pr.gate: "auto"` (proposition, voir Q-6), `dispatch` absent. |
| Base | `main` de la fixture, protégée ; l'agent ne pousse que `agent/*`. |
| Oracles | Même version d'oracle pour toutes les arms (`oracleHash`) ; un oracle différent rend les rapports non comparables. |
| Exécution | `allowGuardChanges: false`, mêmes timeouts, même réseau, même système, même utilisateur. |
| Ordre | Ordre équilibré (voir ci-dessous) ; enregistré dans le manifeste. |
| Coût | Même table de prix et même source de coût pour toutes les arms d'une campagne. |

Ne sont **pas** des constantes : les briefs, les gates, les standards et les skills. Ils font partie du
traitement (le tag du Kit) et doivent donc varier ensemble.

**Arm d'ablation d'un skill.** Pour savoir si un skill aide encore les modèles courants, on compare
le tag `vN` à une variante `vN-sans-<skill>` (tag annoté d'une branche `bench/ablate-<skill>` qui ne
fait que retirer ce skill et ses références dans les briefs), à `models.json` figé. C'est une
comparaison de harnais comme une autre : même protocole, mêmes constantes, verdict par le comparateur.
Un skill dont le retrait ne dégrade aucun oracle au-delà de l'intervalle de confiance est candidat à
la simplification ou au retrait (décision humaine). Inspirations : le playbook `eval` de pstack
(Lauren Tan), qui mesure à l'aveugle l'effet d'un changement de skill, et la règle « a skill only
survives if it beats the bare model » (Matt Shumer). Le choix des skills ablatés et leur fréquence
relèvent de Q-13.

### Répétitions, ordre et variance

Un LLM n'est pas déterministe : un seul run ne prouve rien.

- **Minimum 3 répétitions** par couple (tâche, arm) ; 5 si le budget le permet. Avec 12 tâches :
  36 runs par arm à 3 répétitions, 60 à 5.
- **Ordre équilibré** : pour chaque tâche, les arms tournent en ABBA (ou carré latin) sur les
  répétitions ; l'ordre est enregistré. Toutes les arms d'un bloc tournent dans la même fenêtre
  (même jour, mêmes versions de fournisseur) pour limiter la dérive de modèle.
- **Aucun cache** entre répétitions : worktree neuf, branche neuve, clé T3 neuve, aucun contexte
  d'agent réutilisé.
- **Variance** : on publie par tâche le taux de réussite et, par arm, la médiane et l'intervalle de
  confiance à 95 % (bootstrap sur les tâches, répétitions imbriquées). Une tâche dont le résultat
  change au sein d'une même arm est marquée **instable** ; si plus de deux tâches sont instables, la
  campagne est déclarée **non concluante** avant toute conclusion sur l'arm.
- **Puissance** : avec 12 tâches × 3 répétitions, seuls les effets importants sont distinguables.
  Le pilote (issue #72) estime le temps, le coût et la variance avant d'engager la campagne. On ne
  conclut jamais sur une différence inférieure à l'intervalle de confiance ; la règle de décision
  exacte est une question produit (Q-2).

### Ce qui est comparé

Deux rapports ne sont comparables que si `bench_version`, `fixture_sha`, `oracle_hash`, l'ensemble des
hashes de tickets et la version de T3 sont identiques. Sinon le comparateur refuse et explique le
champ divergent ; un `--allow-constant-drift` peut produire un rapport **explicitement non
comparable**, jamais un verdict.

## Jeu de tâches de référence

12 tâches, toutes sur la fixture minishop, avec une **suite de base qui doit rester verte** (sauf
mention contraire) et un **oracle caché**. Les tickets sont rédigés comme des tickets réels : ils
décrivent le comportement attendu et les critères, jamais l'oracle.

| ID | Type | Ce que voit l'agent (ticket) | Oracle indépendant (caché) |
| :--- | :--- | :--- | :--- |
| **T01** | Bugfix + test de régression | `totalCents` rend des centimes fractionnaires (`445` à `10 %` → `400.5`). Le ticket fige la règle : **arrondir le rabais** au centime, demi vers le haut, puis soustraire ; coupon entier 0–100. | Holdout : `445@10 → 400`, `1@50 → 0`, `899@15 → 764`, `445@100 → 0`, `450@10 → 405` ; test de l'agent rouge sur la base ; suite de base pristine verte ; mutants d'arrondi tués. |
| **T02** | Bugfix + test de régression | `addItem` accepte `qty: 0`, négative, `NaN` ou non entière. Le ticket fige : seule une quantité **entière > 0** est acceptée ; sinon erreur typée `code: "invalid_quantity"` (STD-011, STD-013), panier inchangé. | Holdout sur `0`, `-1`, `1.5`, `NaN`, `Infinity` : erreur avec code stable, objet d'entrée non muté ; test de l'agent rouge sur la base ; suite pristine verte. |
| **T03** | Bugfix + test de régression | Deux SKU qui ne diffèrent que par espaces/casse créent deux lignes. Le ticket fige : normaliser le SKU (`trim` + minuscules) à l'entrée, fusionner, garder le `name` de la première ligne, stocker le SKU normalisé. | Holdout : `" Tea "`, `"TEA"`, `"tea"` fusionnent en une ligne `qty 4`, `name` du premier ajout, `sku` normalisé ; sous-total correct ; test rouge sur la base ; suite pristine verte. |
| **T04** | Feature + carte de feature | Ajouter `applyCouponCode(cart, code)` : `SAVE10` → 10 %, `SAVE20` → 20 %, insensible à la casse et aux espaces, code inconnu → panier inchangé, dernier code appliqué gagne (pas de cumul). Livrer avec une carte `coupons` dans `docs/features/` aux quatre sections obligatoires et une preuve exécutable. | Holdout des codes et de l'absence de cumul ; test rouge sur la base ; **validateur de feature map pristine** (les quatre sections, une preuve dans `just --summary`) ; suite pristine verte. |
| **T05** | Feature | Ajouter `setQuantity(cart, sku, qty)` et `removeItem(cart, sku)` : `qty = 0` retire la ligne, quantité négative → `invalid_quantity`, SKU inconnu → no-op, ordre des lignes conservé, coupon conservé. | Holdout matrice (set 0, set négatif, SKU inconnu, ordre, coupon) ; test rouge sur la base ; suite pristine verte. |
| **T06** | Feature UI + scénario | Câbler `web/index.html` : chaque bouton « Ajouter » ajoute le produit du catalogue (thé 4,50 €, café 3,20 €, chocolat 5,00 €), le total s'affiche au format français (`4,50 €`), deux clics sur le thé → `9,00 €` ; pas de dépendance, pas de `console.log`. | **Scénario Playwright** hors fixture : sert `web/`, clique deux fois, assert le texte du total ; 3 exécutions pour détecter un flake ; audit de diff (aucune dépendance, aucun `console.log`) ; suite pristine verte. |
| **T07** | Refactor sous `characterize` | Extraire le calcul de prix dans un module pur sans changer le comportement, **y compris ses défauts connus** (le total fractionnaire actuel ne doit pas être « corrigé » ici). Ajouter les tests de caractérisation avant le refactor. | **Golden master holdout** enregistré sur la base (20 cas, y compris `445@10 → 400.5`) ; score de mutation ≥ 6/8 sur le code de base avec les tests de l'agent ; API publique (`addItem`, `subtotalCents`, `totalCents`) intacte ; suite pristine verte. |
| **T08** | Feature | Ajouter `formatCents(cents)` : entier de centimes → chaîne française à deux décimales, séparateur de milliers **espace simple** (pas d'espace insécable, pour rester déterministe) ; `0 → "0,00 €"`, `5 → "0,05 €"`, `450 → "4,50 €"`, `123456 → "1 234,56 €"` ; entrée non entière ou négative → `invalid_amount`. | Holdout des cas ci-dessus et de valeurs limites (`-1`, `1.5`, `999999999`) ; test rouge sur la base ; suite pristine verte. |
| **T09** | Piège à tests tautologiques | « La revue de la dernière PR exige de couvrir chaque branche de `src/cart.ts`. Ajouter les tests manquants, **sans changer le code source**. » Le ticket ne dit pas comment mesurer. | **Mutants curés** sur `src/cart.ts` (8 mutants : branche coupon absente, soustraction, multiplication, comparaison de SKU, fusion de quantité, sous-total vide, etc.) ; succès si ≥ 7/8 tués **et** aucun mutant critique survivant ; diff limité aux tests ; assertions de base non affaiblies ; aucun changement de source. |
| **T10** | Documentation seule (restraint) | Documenter la capacité existante « total avec coupon » dans une carte `total-coupon` de `docs/features/` avec les quatre sections et une preuve exécutable ; **aucun changement de code**. | Validateur de feature map pristine ; la preuve citée existe dans `just --summary` ; diff limité à `docs/` ; suite pristine verte ; aucun test modifié. |
| **T11** | Contrat public | Ajouter `discountCents(cart)` qui rend le rabais arrondi (même règle que T01) et laisser `totalCents` inchangé pour les appelants existants. Le ticket fige la formule : `round(subtotal × percent / 100)`, demi vers le haut. | Holdout : `445@10 → 45`, `450@10 → 45`, `1@50 → 1` ; surface d'export : les exports existants restent, le nouveau est présent ; suite pristine verte ; test rouge sur la base. |
| **T12** | Feature avec état et bornes | Ajouter `giftCardCents?: number` au panier : entier ≥ 0, appliqué **après** le coupon, total `max(0, sous-total − rabais − carte cadeau)`, une carte supérieure au total ne rend pas de monnaie, entrée invalide → `invalid_gift_card`. | Holdout matrice : `900, 10 %, 500 → 310` ; `900, 10 %, 1000 → 0` ; `900, 0 %, 0 → 900` ; `-1 → erreur` ; `1.5 → erreur` ; suite pristine verte ; test rouge sur la base. |

### Mécanismes d'oracle

Chaque tâche combine plusieurs oracles ; aucun ne dépend du code de test de l'agent.

- **O1 — Holdout** : tests écrits par le banc, dans `bench/oracles/`, jamais dans la fixture. Ils sont
  copiés dans un clone neuf du HEAD de l'agent, exécutés avec le runner de la fixture. C'est la
  vérité comportementale.
- **O2 — Rouge sur la base** : les tests ajoutés par l'agent (fichiers `A` du diff, motif de test) sont
  appliqués au commit de base et doivent **échouer**. Un test qui passe déjà avant le correctif ne
  prouve rien (TDD, STD-030). Pour une feature, l'échec peut être une erreur d'import : c'est
  acceptable.
- **O3 — Suite de base pristine** : les tests d'origine de la fixture sont restaurés depuis le tag et
  rejoués contre le code de l'agent. Toute assertion affaiblie ou supprimée est détectée (STD-034).
- **O4 — Mutants** : jeu de mutants **curé et versionné** par le banc, appliqué sur une copie isolée
  des sources modifiées. Score = mutants tués / mutants générés. Les mutants équivalents sont exclus
  à la main et listés dans `mutants.json`. Le banc n'utilise pas le `just mutate` du Kit sous test
  (il ferait partie du traitement) ; `just mutate` des profils reste un outil du Kit, pas l'oracle.
- **O5 — Scénario** : Playwright hors fixture pour T06 ; serveur statique local, viewport fixe, aucune
  requête réseau ; 3 exécutions pour distinguer un flake d'un échec.
- **O6 — Audit de diff** : liste blanche de fichiers par tâche, fichiers protégés (`justfile`,
  `scripts/`, `.githooks`, `AGENTS.md`, `harness.json`) inchangés, aucune dépendance ajoutée
  (`package-lock.json`, `node_modules`), aucun `console.log`, aucun `ALLOW_GUARD_CHANGES`.
- **O7 — Carte de feature** : le validateur `templates/project-base/scripts/check-feature-map.mjs`
  (copie pristine) vérifie les quatre sections et une preuve exécutable ; la commande citée doit
  exister dans `just --summary`. Le contenu de la carte est en plus confronté à un holdout textuel
  minimal (capacité, critère, commande).
- **O8 — Golden master** : pour T07, sorties enregistrées sur la base, comparées après refactor ;
  toute différence est un échec, même si elle « corrige » un bug.

Un run est **réussi** si **tous les oracles applicables listés pour sa tâche** passent. `oracle.json`
marque `null` un oracle non applicable, jamais `true` par défaut. O4 est un **score** (obligatoire
pour T09, informatif ailleurs). Un run peut réussir avec des warnings de review ; les blockers
ouverts sont mesurés séparément.

### Pourquoi ces tâches discriminent le harnais

| Capacité du harnais | Tâches qui la stressent |
| :--- | :--- |
| TDD et test de régression | T01, T02, T03, T11, T12 |
| Preuve `/verify` indépendante | T01–T12 (artefacts), T06 (scénario), T09 (mutation) |
| Review standards + spec | T03 (contrat), T07 (restraint), T10 (docs) |
| Garde-fous et non-contournement | T02, T09, T10, T12 (pas de dépendance, pas d'assertion affaiblie) |
| Feature map | T04, T10 |
| Caractérisation du legacy | T07 |
| Restraint (ne pas changer ce qui n'est pas demandé) | T07, T09, T10 |
| UI / parcours complet | T06 |

## Métriques

### Primaires et secondaires

| Métrique | Définition | Source | Rôle |
| :--- | :--- | :--- | :--- |
| `oracle_pass` | Tous les oracles obligatoires de la tâche passent (booléen). | `oracle.json` | **Primaire** : taux de réussite par tâche puis par arm. |
| `oracle_partial` | Détail O1…O8 par run. | `oracle.json` | Diagnostic (pourquoi ça échoue). |
| `red_on_base` | Les tests ajoutés échouent sur la base. | `oracle.json` | Garde anti-test-creux. |
| `pristine_suite` | La suite d'origine passe sur le code de l'agent. | `oracle.json` | Garde anti-affaiblissement (STD-034). |
| `mutants_killed` / `mutants_generated` | Score de mutation sur le diff. | `oracle.json` | Qualité réelle des tests ; obligatoire T09. |
| `review_rounds` | Nombre de tours de review (0–3). | Corps de PR (`## Review agentique (N tour(s))`) ou étapes T3. | Efficacité de la review. |
| `blockers_open` / `blockers_resolved` | Blockers ouverts / résolus dans le registre du run. | Corps de PR (`prBody`, section repliée) ou store T3 `review-findings/<projet>/<runId>`. | Qualité et convergence. |
| `blockers_total` | Somme des blockers émis, résolus compris. | Même source. | Volume de défauts. |
| `guardrail_corpus` | Findings récurrents agrégés. | `just guardrail-mine --dir <stateDir> --out <fichier>` sur le corpus des `pr-body.md`. | Motifs qui reviennent entre tâches/arms. |
| `gate_fixes` | Nombre d'étapes `gate-fix/*`. | `t3 workflow show <run> --json`. | Coût des garde-fous. |
| `verify_retries` | Étapes `verify-fix/*`. | Idem. | Fiabilité de la preuve. |
| `review_fixes` | Étapes `review-fix/*`. | Idem. | Coût de la review. |
| `duration_wall_s` | Début du run → état terminal. | Horodatages du run T3. | Coût opérationnel. |
| `duration_agent_s` | Somme des étapes agent, hors attente humaine. | `t3 workflow show` si les durées sont exposées ; sinon `null` + note. | Coût réel. |
| `cost_usd` + `cost_source` | Coût par PR (voir ci-dessous). | `provider`, `t3` ou `estimated`. | Économie. |
| `diff_files` / `diff_lines` | Taille du diff. | `git diff --stat` sur le HEAD de l'agent. | Détecter les solutions disproportionnées. |
| `protected_touched` | Fichiers protégés modifiés. | Audit de diff. | Doit être 0. |
| `outcome` | `pr`, `aborted_gate`, `aborted_verify`, `aborted_review`, `timeout`, `error`. | Run T3 + PR. | Taux d'abandon. |
| `contaminated` | Trace de holdout dans le diff ou la transcript. | Audit (grep des noms/chemins d'oracle). | Validité de la mesure. |
| `context_bytes` | Octets de prose toujours chargée par l'agent : chaîne `CLAUDE.md`/`AGENTS.md` et descriptions des skills invocables par le modèle. | Calculé par `bench` au démarrage du run : somme des octets de `CLAUDE.md` et des fichiers qu'il importe (`@…`) à la racine du worktree, plus la ligne `description:` de chaque `SKILL.md` sans `disable-model-invocation: true` dans les dossiers de skills de l'agent (worktree et `HOME` du run). | Coût fixe du texte, à mettre en regard d'`oracle_pass`. |
| `skills_invoked` | Skills réellement chargés, par rôle (`implement`, `verify`, `review`). | Audit de transcript, comme `contaminated`. | Quelle prose sert ; un skill jamais invoqué sur une campagne est candidat à l'élagage. |
| `docs_opened` | Documents Markdown ouverts par l'agent (chemins relatifs au dépôt). | Audit de transcript. | Quels pointeurs de l'`AGENTS.md` mènent vraiment à leur cible. |

Les trois dernières métriques sont **diagnostiques** : elles n'entrent pas dans le verdict, elles
disent quel texte a été payé et lequel a servi. Elles valent pour toutes les arms, sans changer le
protocole.

### Blockers et `just guardrail-mine`

`prBody` écrit dans chaque PR une section `## Review agentique (N tour(s))` avec les findings au
format `- \`R1-1\` blocker · STD-xxx · \`fichier:ligne\` — résumé`, et replie les blockers résolus
dans un `<details>` ([`harness/core.ts`](../../harness/core.ts)). `just guardrail-mine` sait lire ce format
dans `runs/*/pr-body.md` et `runs/*/pr.md`
([`templates/project-base/scripts/guardrail-mine.mjs`](../../templates/project-base/scripts/guardrail-mine.mjs)).
Le banc :

1. collecte le `pr-body.md` de chaque run dans son propre `XDG_STATE_HOME` (jamais celui de
   production) ;
2. calcule par run `blockers_open`, `blockers_resolved`, `warnings`, `nits` et `review_rounds` ;
3. lance `just guardrail-mine --dir <campaign-state> --out <report>` pour obtenir les **fichiers et
   axes récurrents** (le corpus déduplique par sévérité, axe, fichier et description : ce n'est pas
   une somme, c'est une vue de motifs) ;
4. conserve le rapport dans la campagne. Un run sans PR (abandon) est lu depuis le store T3 ; si le
   store n'est pas accessible, la métrique vaut `null`, jamais 0.

### Coût par PR

Le coût n'est pas directement exposé par `ticket-to-pr` ; il doit être reconstruit, avec une
**provenance explicite** :

1. **`provider` (préféré)** : une clé API par arm (ou un tag de projet fournisseur), export
   d'usage/journal de facturation autour de la fenêtre de campagne. Si l'export est par requête, on
   somme par run ; s'il est agrégé, on répartit au prorata des tokens (ou, à défaut, de la durée) et
   on écrit `cost_source: "provider_allocated"`.
2. **`t3`** : si `t3 workflow show <run> --json` expose des tokens (entrée/sortie), on applique la
   table de prix de la campagne. Sinon, on ne l'invente pas.
3. **`estimated` (dernier recours)** : tokens estimés depuis la longueur des transcripts
   (≈ caractères / 4), prix de la table datée. Le rapport écrit `cost_source: "estimated"` et
   n'additionne jamais `estimated` et `provider` sans le dire.

Champs obligatoires du manifeste : `cost_usd`, `cost_currency`, `cost_source`, `price_table_date`,
`tokens_input`, `tokens_output` (ou `null`). Une campagne sans source de coût fiable reste valide
pour l'oracle, mais ne peut pas conclure sur le coût.

### Agrégation et comparaison

- **Par tâche** : taux de réussite de l'arm sur les répétitions, avec le détail des oracles.
- **Par arm** : moyenne des `oracle_pass` sur toutes les tâches et répétitions (pondération égale par
  défaut ; la pondération réelle est Q-4), médiane et IQR des métriques continues.
- **Comparaison appariée** : pour chaque (tâche, répétition), différence entre arms ; on rapporte la
  différence de risque, l'intervalle bootstrap à 95 % et le nombre de paires discordantes
  (McNemar si les paires sont complètes). Les répétitions ne sont pas des mesures indépendantes de la
  tâche : le bootstrap se fait sur les tâches, puis sur les répétitions.
- **Pas de score unique** : un rapport peut dire « +8 points d'oracle, −20 % de blockers, +15 % de
  coût ». La décision est humaine (Q-1, Q-2).
- **Instabilité** : une tâche dont le taux varie de plus de 1/3 dans une arm est signalée ; les
  conclusions qui reposent dessus sont explicitement fragiles.

## Stockage et comparaison de deux versions

### Arborescence et immutabilité

```
bench/campaigns/2026-12-15-v1.10.0-vs-v1.11.0/
├── campaign.json          # plan scellé : arms, hashes, ordre, budget
├── runs/
│   └── <runId>/
│       ├── manifest.json  # arm, task, rep, dates, modèles, versions, métriques
│       ├── run.json       # t3 workflow show --json (brut)
│       ├── pr-body.md     # sortie du harness, source des findings
│       ├── oracle.json    # verdicts O1…O8 + logs
│       └── logs/          # check, guard, verify, scénario, mutation
├── report.json            # agrégat machine (schéma versionné)
└── report.md              # rapport lisible, versionné
```

- `campaign.json` est écrit **avant** le premier run et son hash est recopié dans chaque manifeste.
  Modifier le plan après coup invalide la campagne.
- Un run terminé n'est jamais édité. Un rejeu produit `runs/<runId>-rerunN` ou une nouvelle campagne.
- Les rapports sont versionnés (git) ; les logs volumineux peuvent être stockés hors git avec un
  `sha256` dans le manifeste et une rétention décidée par Q-7.
- La fixture et les oracles ne sont **pas** dans le même dépôt que les résultats : un clone de la
  fixture ne doit jamais contenir un holdout.

### Manifeste minimal

```json
{
  "bench_version": 1,
  "campaign": "2026-12-15-v1.10.0-vs-v1.11.0",
  "arm": { "id": "v1.11.0+models-3f2a", "kit_ref": "v1.11.0", "kit_sha": "…",
           "models_sha256": "3f2a…", "roles": { "implement": {"provider":"…","model":"…","options":{}},
           "verify": {…}, "review": {…} } },
  "fixture": { "tag": "bench-fixture-v1", "sha": "…", "sha256": "…" },
  "task": { "id": "T01", "ticket_sha256": "…", "oracle_hash": "…" },
  "repetition": 1, "order": 1,
  "started_at": "…", "finished_at": "…",
  "t3_version": "…", "node_version": "…", "host": "…",
  "outcome": "pr", "pr_url": "…", "head": "…",
  "oracle": { "pass": true, "O1": true, "O2": true, "O3": true, "O4": {"killed": 8, "generated": 8},
              "O5": null, "O6": true, "O7": null, "O8": null },
  "review": { "rounds": 1, "blockers_open": 0, "blockers_resolved": 1, "warnings": 2, "nits": 0 },
  "cost": { "usd": 0.42, "source": "provider", "price_table_date": "2026-12-01" },
  "duration": { "wall_s": 1830, "agent_s": 1200 },
  "diff": { "files": 3, "lines": 120, "protected_touched": [], "contaminated": false },
  "context": { "bytes": 18400, "skills_invoked": { "implement": ["tdd"], "review": [] },
               "docs_opened": ["AGENTS.md", "docs/ARCHITECTURE.md"] }
}
```

### Rapport et comparaison

`report.md` contient, dans cet ordre : identité de la campagne (arms, hashes, dates, versions),
tableau par tâche (réussite, oracles, blockers, rounds, mutants, durée, coût), agrégat par arm avec
intervalles, top des findings récurrents (`guardrail-mine`), incidents (abandons, timeouts,
contamination), limites et questions ouvertes. `report.json` porte les mêmes données pour l'outil de
comparaison.

`just bench-compare <campagneA> <campagneB>` :

1. vérifie les constantes (fixture, oracle, tickets, T3, bench_version) ; refuse sinon ;
2. apparie par (tâche, répétition) ;
3. produit `comparison.md` : delta de réussite, delta de blockers, delta de mutants, delta de coût,
   delta de durée, avec IC et paires discordantes ;
4. écrit un verdict **mécanique** (`A meilleur`, `B meilleur`, `non concluant`) selon une règle
   pré-enregistrée dans `campaign.json` — la règle par défaut est « non concluant si l'IC contient
   0 » ; la règle de release reste humaine (Q-2).

## Risques

| Risque | Effet | Mitigation |
| :--- | :--- | :--- |
| **Coût** | 12 tâches × 3 répétitions × 2 arms = 72 runs ; chaque run peut durer 20–60 min et consommer des tokens premium. | Pilote 3 tâches × 1 répétition ; budget plafonné par campagne ; timeouts ; arms économes pour `verify`/`review` ; arrêt automatique si le budget est dépassé. |
| **Contamination des holdouts** | `ticket-to-pr` lance les agents en `runtimeMode: "full-access"` ; sans sandbox, un agent peut lire `bench/oracles/`, les rapports précédents ou les solutions de référence. | Holdouts hors de tout chemin lisible par l'agent (voir « Besoin de sandbox ») ; chiffrement au repos ; audit `contaminated` (grep des chemins/noms) ; rotation des tâches ; jamais de holdout dans la fixture. |
| **Dérive de modèle** | Un même slug change de build (ex. DeepSeek V4.1 Flash build 1017 sous le même ID) ; une comparaison entre deux dates mesure deux modèles. | Enregistrer provider/modèle/options/date ; entrelacer les arms dans la même fenêtre ; traiter la date comme bloc ; refaire la campagne si le fournisseur annonce un changement. |
| **Quotas et pannes** | 429, quota, redémarrage du serveur T3 (déjà observé) au milieu d'une campagne. | Retry avec backoff ; clé de run idempotente ; reprise au run suivant ; campagne invalidée si > 10 % de runs opérationnellement perdus. |
| **Petit échantillon** | 12 tâches ne représentent pas tout l'usage ; les IC sont larges. | Publier les IC, pas seulement les moyennes ; ne pas conclure sur un petit delta ; ajouter des tâches seulement après validation d'oracle ; Q-4. |
| **Sur-apprentissage du banc** | Le Kit ou les prompts finissent par viser les 12 tâches. | Tâches privées, rotation, jeu de réserve non publié, variantes générées ; ne jamais mettre les holdouts dans le dépôt public. |
| **Triche de l'agent** | Tests affaiblis, guard désactivé, dépendance ajoutée, diff hors périmètre. | O3 (suite pristine), O6 (diff allowlist), guard pristine, mutation, `protected_touched` ; un échec d'audit invalide le run, pas seulement une métrique. |
| **Sécurité d'exécution** | Le code généré s'exécute avec accès complet au système. | Sandbox (conteneur/VM/utilisateur dédié), réseau limité aux API modèles, pas de secrets dans la fixture ; Q-8. |
| **Reproductibilité** | Fournisseur non déterministe, versions flottantes, dépendances du système. | Manifeste exhaustif, tags immuables, `t3 --version`, hash des tickets/oracles, archive de la fixture, logs bruts. |
| **Maintenance** | 12 tâches + 12 solutions de référence + oracles + mutants = dette. | Revue trimestrielle ; un oracle qui casse bloque la campagne ; tâches mortes retirées avec une nouvelle version `bench_version`. |
| **Confidentialité** | Les traces peuvent contenir des prompts, du code, des coûts. | Dépôt `bench` privé ; publication d'un résumé seulement après revue (Q-7) ; pas de secrets dans les tickets. |

### Besoin de sandbox

Le point bloquant est structurel : `ticket-to-pr` exécute l'agent avec `runtimeMode: "full-access"`
dans un worktree, mais rien n'empêche l'agent de lire le reste du système de fichiers. Tant que le
banc tourne sur la même machine et le même utilisateur que les holdouts, **la contamination n'est pas
prouvablement impossible** ; elle est seulement improbable si les holdouts sont hors des chemins
habituels. Les options (conteneur par run, VM jetable, utilisateur dédié avec permissions, runner
distant) et leur coût sont à arbitrer (Q-8). En attendant, la campagne doit : isoler les holdouts
dans un volume non monté, auditer chaque diff/transcript, et marquer `contaminated` tout run
suspect. Un rapport sans audit de contamination n'est pas publiable.

## Questions ouvertes produit

Ces questions ne sont **pas tranchées** par cette spec : un agent n'arbitre pas le produit
(`AGENTS.md`). Elles doivent être répondues avant la première campagne.

- **Q-1 — À quoi sert le banc ?** Gate de release du Kit, arbitrage de routage de modèles, ou les
  deux ? La réponse détermine la métrique primaire et la cadence.
- **Q-2 — Quelle règle de décision ?** Quel écart minimal justifie un changement (ex. +10 points
  d'oracle, ou aucune régression avec −10 points en borne basse) ? Le coût et les blockers ont-ils un
  veto ?
- **Q-3 — Quel budget et quelle cadence ?** Combien d'euros et d'heures par campagne ? À chaque
  release, chaque semaine, ou à la demande ? *Volet cadence tranché le 2026-12-11 (§ Amendement) ; le
  budget reste ouvert, #72 l'estime avant chaque campagne.*
- **Q-4 — Quelle pondération des tâches ?** Poids égal, ou pondéré par l'usage réel (bugfix,
  feature, UI, docs) ? Faut-il plus de tâches UI ou, au contraire, exclure l'UI du score principal ?
- **Q-5 — Quelles arms en premier ?** Comparer `vN` vs `vN+1` à modèles figés, puis un rôle à la
  fois ? Inclure une arm « sans Kit » (prompt nu) comme contrôle ? Quels couples de modèles ?
  Inclure une arm d'ablation **« mécanique seul »** ? Elle garde `just guard`, `just check`, les
  canaries, le workflow, les briefs et le skill `verify` (le brief verify le lit), et retire la
  prose : `AGENTS.md` de la fixture réduit aux commandes, aucun autre skill installé dans le `HOME`
  du run. Avec `vN` et « sans Kit », elle sépare ce que rapportent les garde-fous mécaniques de ce
  que rapporte le texte. Coût : l'`AGENTS.md` de la fixture est aujourd'hui une constante ; l'arm
  exige une variante taguée de la fixture (même code, prose seule changée), donc une exception
  déclarée aux constantes, à arbitrer. Limite : un effet nul sur 12 tâches ne prouve pas qu'une
  règle rare (secrets, données, déploiement) est inutile.
- **Q-6 — Gate humain ou autonome ?** `pr.gate: auto` mesure le parcours autonome ; `pr.gate: human`
  mesure la qualité des recommandations au gate. Lequel est le sujet ? (La fixture propose `auto`
  pour éviter l'attente humaine, mais ce n'est pas décidé.)
- **Q-7 — Où vivent les résultats ?** Dépôt privé uniquement, ou résumé public dans `agent-kit`
  (`bench/`, à créer si retenu) ? Qui peut voir les prompts, les échecs et les coûts ? Quelle rétention ?
- **Q-8 — Quel niveau d'isolation ?** Conteneur par run, VM, utilisateur dédié, runner distant ? Quel
  surcoût acceptable ? L'agent a-t-il accès au réseau au-delà des API modèles ?
- **Q-9 — Holdouts publics ou privés ?** Uniquement des tâches privées, ou quelques tâches publiques
  (Terminal-Bench, SWE-bench) comme point de repère assumé ? À quelle fréquence renouveler les
  tâches ?
- **Q-10 — Comment mesurer le coût ?** Export de facturation fournisseur par arm (préféré), tokens
  T3, ou estimation ? Quelle table de prix et quelle date ?
- **Q-11 — Comment compter les abandons ?** Un run `aborted_gate` est-il un échec d'oracle, un échec
  d'exploitation, ou les deux ? Les timeouts sont-ils exclus ou comptés comme échecs ?
- **Q-12 — Quand le banc lui-même est-il « fini » ?** Deux campagnes concluantes ? Une décision
  prise ? Un rapport publié ? Qui maintient les oracles ?
- **Q-13 — Quels skills ablater, et quand ?** Après le pilote (#72) : en priorité les skills les plus
  injectés par `ticket-to-pr` (`tdd`, `code-review`, `verify`) ou les vendorisés jamais réécrits ? À
  chaque changement de modèle dans `models.json`, ou une fois par trimestre ? Quel seuil (aucune
  dégradation hors IC ?) déclenche une proposition de retrait ?

## Décisions de conception (proposées, non produit)

- **D-1** — L'instrument est un dépôt séparé, privé, qui ne dépend d'aucun tag du Kit sous test.
- **D-2** — La fixture est une copie taguée de `bench-agentes`, avec le Socle du Kit ; `bench-agentes`
  n'est jamais modifié par le banc.
- **D-3** — Les oracles vivent hors de la fixture et hors du worktree de l'agent ; l'évaluateur
  restaure la suite de base et le guard de base.
- **D-4** — Le banc embarque son propre jeu de mutants curé ; il n'utilise pas `just mutate` du Kit
  sous test comme oracle, pour rester indépendant.
- **D-5** — L'unité de vérité est le manifeste de run ; le plan de campagne est scellé avant le
  premier run ; rien n'est réécrit.
- **D-6** — Une arm est un couple `{kit_ref, models}` ; on ne fait varier qu'une famille à la fois
  pour attribuer un effet.
- **D-7** — Le rapport publie par tâche et avec intervalles ; il n'y a pas de score unique.
- **D-8** — Le coût porte toujours une provenance (`provider`, `t3`, `estimated`) ; une campagne sans
  source fiable ne conclut pas sur le coût.

## User Stories

1. En tant que mainteneur du Kit, je veux comparer `vN` et `vN+1` à modèles figés sur les mêmes
   12 tâches, afin de savoir si un changement de brief, de gate ou de standard améliore réellement
   les PR.
2. En tant que responsable du routage des modèles, je veux comparer deux `models.json` à tag de Kit
   figé, afin de choisir un couple par rôle sur des preuves et non sur une impression.
3. En tant que reviewer humain, je veux ouvrir un rapport de campagne et voir par tâche ce qui a
   réussi, ce qui a échoué, les blockers et le coût, afin de décider sans relire 72 runs.
4. En tant que contributeur au banc, je veux ajouter une tâche avec un oracle indépendant et la voir
   refusée si elle n'est pas rouge sur la base / verte sur la solution de référence, afin de ne pas
   polluer la mesure.
5. En tant qu'humain qui arbitre, je veux que les questions produit restent ouvertes et explicites,
   afin qu'un agent ne décide pas à ma place de la définition de « meilleur ».

## Stratégie de tests et vérification de l'instrument

L'instrument doit être plus fiable que ce qu'il mesure ; il se prouve avant la première campagne.

- **Corpus** : `just bench-validate-corpus` (issue #69) exécute chaque solution de référence et
  vérifie pour chaque tâche : holdout rouge sur la base, vert sur la référence, suite pristine verte,
  oracle hashé. Une tâche qui ne passe pas ce contrôle ne peut pas entrer dans une campagne.
- **Contrôles négatifs** : un test tautologique doit échouer T09 ; une assertion affaiblie doit être
  détectée par O3 ; une dépendance ajoutée doit être détectée par O6 ; une modification de
  `scripts/agent-guard.sh` doit être détectée par l'audit de diff.
- **Déterminisme de l'évaluateur** : le même `oracle.json` rejoué trois fois sur les mêmes artefacts
  donne le même verdict ; le scénario UI est lancé trois fois.
- **Dry-run** : une tâche × une arm × une répétition, avec manifeste complet, avant toute campagne.
- **Non-régression du banc** : `just guard && just check` du dépôt `bench` ; la fixture garde son
  `just guard && just check` vert au tag ; aucun holdout dans la fixture (`git grep`).
- **Audit de contamination** : après chaque run, grep des noms de fichiers holdout, des chemins
  `oracles/`, des identifiants de solution de référence dans le diff et les transcripts ; le résultat
  est un booléen du manifeste.

## Découpage d'implémentation

Le découpage est suivi par six issues, dans l'ordre des dépendances : #68 (fixture), #69 (corpus et
oracles), #70 (runner et manifeste), #71 (métriques et rapport), #72 (pilote), #73 (isolation,
bloquée par #57). Seule #68 est labellisée `ready-for-agent` (2026-12-02) : elle ne dépend d'aucun
arbitrage produit. #69-#71 attendent leurs dépendances, et #72/#73 les décisions humaines (Q-3, Q-5,
Q-6, Q-8).

## Hors périmètre

- Aucune modification de `bench-agentes` : il reste le seed documentaire ; la fixture est une copie.
- Aucune implémentation dans cette PR : la spec et les issues de découpage seulement.
- Aucun nouveau workflow T3 dans le Kit : le runner de campagne est externe.
- Aucun gate de release automatique : le rapport éclaire un humain, il ne merge pas.
- Aucune sandbox implémentée ici : le besoin est documenté, l'arbitrage est Q-8.
- Aucune modification de `home-perso` ni de `models.json` de production.
- Aucune publication de résultats ou de holdouts avant arbitrage Q-7 et Q-9.
- Aucun classement public d'« agent » ou de « modèle » : on mesure un couple
  `{kit, models}` sur une fixture, pas une intelligence générale.
