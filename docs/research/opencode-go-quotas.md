# Recherche — modèle de quota OpenCode Go

**Statut :** AC-1 établi sur sources primaires. La vérification du tableau de bord reste à faire par un
humain ; les questions sont en §8.
**Date de consultation :** 2026-12-06.
**Ticket :** `Aubi0ne/agent-kit#167`, AC-1. Les AC-2 (comparatif par rejeu) et AC-3 (tableau de décision)
ne sont pas traités ici.
**Périmètre :** abonnement OpenCode Go (Go, Go Plus, Go Teams), unité de quota, fenêtres, plafonds par
modèle et reset. Hors périmètre : modèles gratuits hors Go, budgets Console, qualité par tâche.
**Outillage :** `opencode` v2.4.2 ; catalogue `opencode-go/` (32 modèles) ; endpoint public
`https://opencode.ai/inference/go/v1/models`. Aucun identifiant de compte, aucune clé et aucun appel
authentifié n'ont été utilisés.

## Résumé

| Question | Réponse |
| :--- | :--- |
| **Unité** | Un **pot commun** par abonné (par membre en Go Teams), suivi en **pourcentage**. Chaque modèle a un plafond mensuel **en dollars** qui vaut 100 % de cette allocation : dépenser `X $` sur un modèle de plafond `Y $` consomme `X/Y` de l'allocation. Ce n'est ni un quota en requêtes, ni un seau indépendant par modèle. |
| **Fenêtres** | 5 h = **20 %** de l'allocation mensuelle, hebdo = **50 %**, mensuel = **100 %**. La fenêtre 5 h démarre au premier usage et dure 5 h ; l'hebdo reset le **lundi à 00:00 UTC** ; le mensuel reset au **début de la nouvelle période payée**. |
| **Plafonds par modèle** | Publiés pour les 32 modèles du CLI : **13 modèles à 15 $**, 1 à 20 $, 2 à 30 $, 10 à 60 $, 2 à 100 $, 1 à 200 $ sur Go. Go Plus multiplie par 2, 3 ou 4 ; Go Teams ajoute 5 $. Les 3 modèles gratuits sont hors plafond (∞). |
| **Go vs Go Plus** | Mêmes modèles, mêmes prix token. Go 10 $/mois, Go Plus 40 $/mois : plafonds **2× à 4×** selon le modèle. Go Teams 20 $/membre/mois (2 membres minimum), **+5 $ par modèle** et par membre. |

**Correction de la prémisse du ticket.** L'issue résume des sources tierces ainsi : « Go plafonne par
modèle en dollars ; en fin de cycle, le plafond non consommé de chaque modèle est perdu ». La
documentation officielle dit autre chose : **les modèles payants partagent une seule allocation**, et
« switching models draws from the same allowance ». Le plafond mensuel d'un modèle est la valeur en
dollars qui correspond à **100 % de cette allocation unique** si on n'utilise que ce modèle ; ce n'est
pas un compartiment séparé. Il n'y a donc pas de « reliquat par modèle » à récupérer en changeant de
modèle : changer de modèle ne libère aucun budget, cela change seulement le **taux de consommation**
du pot commun (voir §1.2 et §9).

## 1. Unité de quota : un pot commun, normalisé par modèle

### 1.1 La règle officielle

Page de documentation Go, section « Usage limits » (consultée le 2026-12-06) :

> The paid models you use on Go share one allowance. On Go Teams, each member has their own allowance
> across models.
>
> - The **5-hour limit** is 20% of your monthly allowance. The window starts when you first use your
>   allowance and lasts five hours.
> - The **weekly limit** is 50% of your monthly allowance. It resets on Monday at 00:00 UTC.
> - Your **monthly allowance** resets when a new paid period starts.
>
> Switching models draws from the same allowance. […]
>
> Each model's monthly limit shows how much usage your plan covers if you use only that model over the
> month. For example, $1.50 of usage on a model with a $15 limit uses 10% of your monthly allowance. So
> does $6 on a model with a $60 limit. Go responses report how much each request counted in
> `opencode.allowance`.

Source : <https://opencode.ai/docs/console/go> (consulté le 2026-12-06).

### 1.2 La formule

Pour une requête sur le modèle `M` :

```text
part de l'allocation consommée = coût_Go(requête, M) / plafond_mensuel(M)
```

où `coût_Go` est le coût aux **prix token du catalogue Go**, et `plafond_mensuel(M)` la valeur publiée
pour le plan (tableau §3). Le résultat est un pourcentage de l'allocation, pas un montant en dollars
additif d'un modèle à l'autre.

L'exemple officiel le montre : 1,50 $ sur un modèle à 15 $ = 10 %, et 6 $ sur un modèle à 60 $ = 10 %
aussi. Les dollars ne s'additionnent donc pas tels quels entre modèles ; ce sont les **pourcentages**
qui s'additionnent.

Exemple de calcul sur deux modèles, dans une même fenêtre de 5 h :

| Requête | Modèle | Plafond | Coût Go | Part consommée |
| :--- | :--- | ---: | ---: | ---: |
| 1 | Kimi K3 | 15 $ | 1,50 $ | 10 % |
| 2 | DeepSeek V4.1 Flash | 100 $ | 10,00 $ | 10 % |
| **Total** | | | **11,50 $** | **20 %** (plafond 5 h atteint) |

11,50 $ de dépense réelle suffisent à remplir la fenêtre de 5 h, parce que la requête Kimi consomme
6,67 % par dollar et la requête DeepSeek 1 % par dollar. C'est le point qui invalide l'idée de seaux
indépendants : un dollar dépensé sur Kimi « pèse » 6,67 fois plus qu'un dollar dépensé sur DeepSeek.

### 1.3 Ce que `opencode.allowance` compte

La documentation de l'API d'inférence définit le champ ainsi (consultée le 2026-12-06) :

> `opencode.allowance` — Go only: how much the request counted toward your usage limits, in dollars of
> the plan's monthly limit.

Source : <https://opencode.ai/docs/console/api/inference#cost>.

Deux conséquences pratiques pour les mesures de l'AC-2 :

- le champ `cost` de la réponse n'est **pas** la consommation Go : il vaut `0` pour un usage Go dans
  les limites ; c'est `opencode.allowance` qui compte ;
- `opencode.allowance` est exprimé en **dollars du plafond mensuel du modèle utilisé**, pas en dollars
  bruts du plan. Pour comparer deux runs sur deux modèles, il faut diviser par le plafond du modèle
  (ou lire le pourcentage), pas additionner les dollars.

### 1.4 Ce qui n'est pas un quota

- **Pas de quota en requêtes.** Les colonnes « Est. requests / 5 hr » du tableau Go sont des
  estimations : « based on typical Go usage patterns. Actual usage varies » (docs Go, consultées le
  2026-12-06). Elles ne sont pas un plafond opposable.
- **Pas de plafond par requête** documenté. Le coût est connu à la fin de la réponse ; si le solde ou
  la limite s'épuise pendant une requête, « you may be charged less than reported, never more »
  (docs API d'inférence, consultées le 2026-12-06).
- **Pas de report documenté.** La doc dit que l'allocation mensuelle « resets » au début de la
  nouvelle période ; elle ne documente aucun carry-over. À confirmer sur le dashboard (§8, Q5).

### 1.5 Prix utilisés pour le décompte

Le décompte se fait aux **prix token du catalogue Go** (`cost` de l'endpoint
`/inference/go/v1/models`), qui ne sont pas toujours les prix remisés de Console. Exemple au
2026-12-06 : DeepSeek V4.1 Flash est à **0,15 $ / 0,60 $** par 1M tokens (entrée / sortie) dans le
catalogue Go, alors que la page Console Models affiche **0,12 $ / 0,48 $** après remise de 60 %. La
doc Go précise que les prix token sont « the same for Go, Go Plus, and Go Teams », pas qu'ils sont
identiques à ceux de Console.

Sources : <https://opencode.ai/inference/go/v1/models> et
<https://opencode.ai/docs/console/models#pricing> (consultées le 2026-12-06).

## 2. Fenêtres et resets

| Fenêtre | Fraction de l'allocation mensuelle | Démarrage / reset | Fuseau | Source |
| :--- | ---: | :--- | :--- | :--- |
| **5 h** (`rolling`) | **20 %** | Démarre au **premier usage** de l'allocation et dure **5 h**. Le meter `rolling.resetsAt` donne l'instant exact. | Relatif au premier usage ; les instants sont renvoyés en ISO 8601 (UTC). | Docs Go, §Usage limits ; schéma `UsageLimits.Meter` |
| **Hebdo** (`weekly`) | **50 %** | Reset le **lundi à 00:00 UTC**. | **UTC** (fixe). | Docs Go, §Usage limits |
| **Mensuel** (`monthly`) | **100 %** | Reset au **début de la nouvelle période payée** (renouvellement de l'abonnement). Ni le jour ni l'heure ne sont publiés dans la doc ; `monthly.resetsAt` les donne. | Dépend de l'abonnement ; l'API renvoie un instant ISO 8601. | Docs Go, §Usage limits ; page Billing |

### 2.1 Conséquences arithmétiques

- Les trois fenêtres portent sur la **même** consommation : une requête compte simultanément dans le
  meter 5 h, le meter hebdo et le meter mensuel. Le schéma du dépôt modélise bien trois meters
  (`rolling`, `weekly`, `monthly`) avec chacun un `percent` de 0 à 100 et un `limited` booléen
  (`packages/schema/src/usage-limits.ts`, commit `fcafe023`, consulté le 2026-12-06).
- Avec 20 % par fenêtre de 5 h, il faut **au moins cinq fenêtres** pour consommer 100 % de
  l'allocation mensuelle. Avec 50 % par semaine, il faut **au moins deux semaines** ; une seule
  semaine ne peut donc jamais épuiser le mois.
- Le reset hebdo étant fixe (lundi 00:00 UTC), il ne coïncide pas forcément avec le reset mensuel
  (anniversaire de l'abonnement). Pour un lecteur en Europe/Paris, le reset hebdo tombe le lundi à
  01:00 en hiver et à 02:00 en été.
- Le reset mensuel n'est **pas** le 1er du mois calendaire : c'est la date d'anniversaire de la
  période payée. La page Billing parle de « Monthly Go renewal » sans publier de jour fixe
  (<https://opencode.ai/docs/console/billing>, consultée le 2026-12-06).

### 2.2 Ce que le code et l'endpoint confirment

- L'endpoint documenté est `GET https://opencode.ai/inference/go/v1/usage`, avec un meter par limite :
  `rolling` pour les 5 h, `weekly`, `monthly`. Chaque meter renvoie `status` (`ok` ou
  `rate-limited`), `percent` (entier de 0 à 100) et `resetsAt` (ISO 8601). Avant le démarrage de la
  fenêtre 5 h, `rolling.resetsAt` vaut « now + 5 h » (docs Go, §Usage).
- Le code du CLI lit la même structure sur `${origin}/zen/go/v1/usage` et la convertit en
  `{ percent, limited, resetsAt }` (`packages/core/src/usage-limits.ts`, commit `fcafe023`). Le
  chemin diffère de la doc (`/zen/` au lieu de `/inference/go/`) ; à vérifier sur le dashboard
  (§8, Q9).
- Le schéma interdit un `percent` hors de `[0, 100]` et nomme le booléen `limited` (« Go refuses
  requests until the window resets »). Il n'y a **pas** de meter par modèle dans ce schéma : les
  plafonds par modèle sont une table de conversion publiée, pas trois compteurs par modèle.

## 3. Plafonds par modèle

### 3.1 Catalogue exact

Commande exécutée le 2026-12-06 avec `opencode` v2.4.2 :

```bash
opencode models | grep '^opencode-go/' | sort
```

Résultat : **32 modèles** `opencode-go/`. L'endpoint public
`https://opencode.ai/inference/go/v1/models` (sans clé) renvoie 38 entrées : les 32 modèles de chat
ci-dessous, plus 6 entrées de décision / embedding (§3.4). Les trois modèles gratuits n'ont pas de
`go.monthly_usage` dans l'API ; le fichier site les modélise par `Infinity`.

### 3.2 Tableau des plafonds publiés (Go / Go Plus / Go Teams)

Valeurs lues dans `go.monthly_usage` de l'endpoint Go le 2026-12-06. Les colonnes « 5 h Go » et
« Semaine Go » sont les fractions officielles appliquées au plafond Go (20 % et 50 %) ; elles ne sont
pas des plafonds distincts.

| Modèle | `id` | Entrée $/M | Sortie $/M | Go | Go Plus | Go Teams | 5 h Go | Semaine Go |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Claude Haiku 5.5 | `claude-haiku-5-5` | 0.1 | 0.5 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| DeepSeek V4 Pro | `deepseek-v4-pro` | 0.66 | 1.98 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| GLM-5.4 | `glm-5.4` | 1.4 | 4.4 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| GPT-5.6 Luna | `gpt-5.6-luna` | 0.2 | 1.2 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| GPT-6 Luna | `gpt-6-luna` | 0.1 | 0.5 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| Gemini 4 Argon | `gemini-4-argon` | 4 | 20 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| Grok 4.7 | `grok-4.7` | 2 | 6 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| Kimi K3 | `kimi-k3` | 3 | 15 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| MiMo-V2.6-Pro | `mimo-v2.6-pro` | 0.435 | 0.87 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| MiniMax M4 | `minimax-m4` | 0.8 | 3.1 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| Qwen3.8 Max | `qwen3.8-max` | 2 | 6 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| Qwen4 Max | `qwen4-max` | 1.5 | 4.5 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| Step 5 | `step-5` | 1 | 2.7 | 15 $ | 60 $ | 20 $ | 3 $ | 7.5 $ |
| MiniMax M3.1 Flash | `minimax-m3.1-flash` | 0.15 | 0.6 | 20 $ | 80 $ | 25 $ | 4 $ | 10 $ |
| Hy4 preview | `hy4-preview` | 0.834 | 2.501 | 30 $ | 120 $ | 35 $ | 6 $ | 15 $ |
| Qwen3.8 Flash | `qwen3.8-flash` | 0.15 | 0.47 | 30 $ | 90 $ | 35 $ | 6 $ | 15 $ |
| GLM-5.3-Flash | `glm-5.3-flash` | 0.15 | 0.5 | 60 $ | 180 $ | 65 $ | 12 $ | 30 $ |
| Hy3 | `hy3` | 0.14 | 0.58 | 60 $ | 240 $ | 65 $ | 12 $ | 30 $ |
| Hy4 | `hy4` | 0.834 | 2.501 | 60 $ | 240 $ | 65 $ | 12 $ | 30 $ |
| Kimi K3.1 Pro | `kimi-k3.1-pro` | 2 | 10 | 60 $ | 120 $ | 65 $ | 12 $ | 30 $ |
| LongCat-2.5 | `longcat-2.5` | 0.3 | 1.2 | 60 $ | 240 $ | 65 $ | 12 $ | 30 $ |
| MiMo-V2.6-Flash | `mimo-v2.6-flash` | 0.14 | 0.28 | 60 $ | 120 $ | 65 $ | 12 $ | 30 $ |
| MiniMax-M3 | `minimax-m3` | 0.3 | 1.2 | 60 $ | 180 $ | 65 $ | 12 $ | 30 $ |
| Muse Spark 1.2 Contributor | `muse-spark-1.2-contributor` | 0.1 | 0.2 | 60 $ | 120 $ | 65 $ | 12 $ | 30 $ |
| Muse Spark 1.3 Contributor | `muse-spark-1.3-contributor` | 0.1 | 0.2 | 60 $ | 120 $ | 65 $ | 12 $ | 30 $ |
| Qwen3.7 Plus | `qwen3.7-plus` | 0.4 | 1.6 | 60 $ | 180 $ | 65 $ | 12 $ | 30 $ |
| DeepSeek V4.1 Flash 1017 | `deepseek-v4.1-flash` | 0.15 | 0.6 | 100 $ | 200 $ | 105 $ | 20 $ | 50 $ |
| Hy4 flash | `hy4-flash` | 0.07 | 0.281 | 100 $ | 200 $ | 105 $ | 20 $ | 50 $ |
| GLM-5.3 | `glm-5.3` | 1.4 | 4.4 | 200 $ | 400 $ | 205 $ | 40 $ | 100 $ |
| Beam Contributor | `beam-contributor` | 0 | 0 | ∞ | ∞ | ∞ | — | — |
| Iceman Contributor Free | `iceman-contributor-free` | 0 | 0 | ∞ | ∞ | ∞ | — | — |
| SubQ Savant 1.4 Free | `subq-savant-1.4-free` | 0 | 0 | ∞ | ∞ | ∞ | — | — |

### 3.3 Lecture

- **Répartition des plafonds Go** : 13 modèles à 15 $, 1 à 20 $, 2 à 30 $, 10 à 60 $, 2 à 100 $, 1 à
  200 $, 3 gratuits. Le plafond maximal publié au 2026-12-06 est donc **200 $** (GLM-5.3), pas 500 $
  comme l'écrivent certains blogs.
- **Part de l'allocation par dollar dépensé** (`100 / plafond`) : 6,67 %/$ pour les 13 modèles à 15 $ ;
  5 %/$ pour MiniMax M3.1 Flash ; 3,33 %/$ pour Hy4 preview et Qwen3.8 Flash ; 1,67 %/$ pour les
  modèles à 60 $ ; 1 %/$ pour DeepSeek V4.1 Flash et Hy4 flash ; 0,5 %/$ pour GLM-5.3.
- **Les « pièges à quota » sont un effet de taux, pas de seau.** Grok 4.7, Qwen4 Max, Qwen3.8 Max et
  Kimi K3 sont à 15 $ : chaque dollar y consomme 6,67 % de l'allocation, contre 1 % sur DeepSeek V4.1
  Flash. Les utiliser coûte donc plus cher **en allocation**, sans débloquer de budget séparé.
- **Le plafond d'un modèle ne s'additionne pas à celui d'un autre.** Utiliser 15 $ de Kimi K3
  consomme 100 % de l'allocation ; il ne reste alors plus rien pour DeepSeek, même si son plafond
  affiché est de 100 $. C'est exactement ce que dit l'exemple officiel (§1.1).

### 3.4 Modèles de décision et d'embedding

La doc Go précise : « Decision and embedding models come at list price, with no Go discount: their
monthly limit matches what you pay, $10 on Go and $40 on Go Plus. On Go Teams it's $15 » (consultée le
2026-12-06). L'API le confirme : les 6 entrées `jev-1.14`, `gemini-decision-1`, `gpt-6-luna-decision`,
`text-embedding-3-small`, `qwen3-embedding-8b` et `gemini-embedding-2` portent
`monthly_usage = { go: 10, go-plus: 40, go-teams: 15 }`.

### 3.5 Modèles gratuits

`beam-contributor`, `iceman-contributor-free` et `subq-savant-1.4-free` n'ont pas de
`go.monthly_usage` dans l'API ; le fichier site `go-models.ts` les modélise par `Infinity` et la doc
les décrit comme gratuits (Beam : gratuit ; SubQ : gratuit pour une durée limitée ; Iceman : gratuit
pour une durée limitée). Ils ne consomment donc pas l'allocation Go d'après la table publiée. À
confirmer sur le dashboard (§8, Q6).

### 3.6 Écarts entre sources publiées

Le tableau **live** de Console et l'endpoint Go sont la référence. Deux écarts observés le
2026-12-06 :

- le fichier site `services/site/src/component/go-models.ts` (commit `fcafe023`) donne encore
  **Kimi K3.1 Pro à 15 $** et **GLM-5.3 à 100 $**, alors que le tableau live et l'API donnent
  **60 $** et **200 $**. C'est un composant d'affichage qui a pris du retard ; ne pas s'en servir
  comme autorité ;
- les blogs tiers (§7) mélangent l'ancien modèle à plafond plat (12 $ / 30 $ / 60 $) et le modèle
  actuel par modèle, avec des montants qui ne correspondent plus.

La page Go de Console indique elle-même « 32 models » et « All Go models draw on the same limits »
(<https://opencode.ai/console/go#limits>, consultée le 2026-12-06).

## 4. Go, Go Plus, Go Teams

| Plan | Prix | Plafonds par modèle | Couverture | Extra Usage |
| :--- | ---: | :--- | :--- | :--- |
| **Go** | 10 $/mois | Table §3, colonne Go | L'abonné et les clés API du workspace | Désactivé par défaut |
| **Go Plus** | 40 $/mois | Table §3, colonne Go Plus (2× à 4× Go) | Idem Go | Désactivé par défaut |
| **Go Teams** | 20 $/membre/mois, 2 membres minimum | Table §3, colonne Go Teams (Go + 5 $ par modèle) | Chaque membre du workspace, avec ses propres limites | **Activé par défaut** |

Sources : docs Go et page Console Go (consultées le 2026-12-06).

### 4.1 Multiplicateurs Go Plus

Calculés sur les valeurs publiées (§3.2) :

- **2×** (7 modèles) : Kimi K3.1 Pro, MiMo-V2.6-Flash, Muse Spark 1.2, Muse Spark 1.3, DeepSeek V4.1
  Flash, Hy4 flash, GLM-5.3 ;
- **3×** (4 modèles) : Qwen3.8 Flash, GLM-5.3-Flash, MiniMax-M3, Qwen3.7 Plus ;
- **4×** (18 modèles) : les 13 modèles à 15 $, MiniMax M3.1 Flash, Hy4 preview, Hy3, Hy4, LongCat-2.5.

Go Plus n'est donc **pas** un « 4× » uniforme : certains modèles ne doublent que le plafond. C'est
important pour l'AC-2, qui veut comparer des runs sur Go Plus ou Go.

### 4.2 Ce qui change et ce qui ne change pas

- **Ne changent pas** : les modèles disponibles, les prix token (la doc dit qu'ils sont identiques
  pour Go, Go Plus et Go Teams), le fonctionnement des trois fenêtres et le reset hebdo.
- **Changent** : le plafond mensuel par modèle, donc la valeur en dollars d'une fenêtre de 5 h
  (20 % du nouveau plafond) et d'une semaine (50 %).
- **Go Teams** : chaque membre a sa propre allocation (pas de pot partagé entre membres) et paie
  Go + 5 $ par modèle. Un workspace qui passe de Go à Go Teams voit la partie non consommée du mois
  créditée (docs Go, Callout « How it works »).

## 5. Chronologie utile

- **2026-11-16** — commit `d481307b` « docs(go): explain how models share the usage allowance
  (#64288) » : la doc passe d'un texte « monthly dollar amounts » à la formulation actuelle « the paid
  models you use on Go share one allowance » avec l'exemple 1,50 $ / 15 $ = 10 %. C'est la date à
  laquelle le modèle « pot commun normalisé » devient explicite dans la doc.
- **2026-11-21** — commit `93a1ed0d` « docs(site): document the Go usage endpoint (#65455) » :
  ajout de `GET /inference/go/v1/usage` et des meters `rolling` / `weekly` / `monthly`.
- **2026-12-03** — ajout de MiniMax M4 et GLM-5.4 au Go (commits `7e34fdc4`, `d540cd61`).
- **2026-12-06** — ajout de SubQ Savant 1.4 Free (commit `045e9e3a`) ; c'est l'état de la table
  utilisée dans cette note.

Ces dates expliquent pourquoi les articles antérieurs à novembre 2026 décrivent encore un plafond
plat de 12 $ / 30 $ / 60 $ : le modèle a changé, mais la page « Est. requests » et les blogs ont
gardé des chiffres de l'ancien régime.

## 6. Sources primaires

| Source | URL / référence | Consultée le | Ce qu'elle établit |
| :--- | :--- | :--- | :--- |
| Documentation Go | <https://opencode.ai/docs/console/go> | 2026-12-06 | Pot commun, 20 / 50 / 100 %, 5 h au premier usage, hebdo lundi 00:00 UTC, reset mensuel à la période payée, `opencode.allowance`, prix token identiques entre plans |
| Page Console Go | <https://opencode.ai/console/go#limits> | 2026-12-06 | Plans et prix, 32 modèles, plafonds Go / Go Plus, estimations de requêtes, « All Go models draw on the same limits » |
| API modèles Go | <https://opencode.ai/inference/go/v1/models> | 2026-12-06 | `go.monthly_usage` par modèle et par plan, `cost` (prix Go), 38 entrées dont 32 de chat |
| Doc API modèles | <https://opencode.ai/docs/console/api/models> | 2026-12-06 | Champ `go.monthly_usage` : « its monthly usage limit on each plan » |
| Doc API inférence | <https://opencode.ai/docs/console/api/inference#cost> | 2026-12-06 | `opencode.allowance` en dollars du plafond mensuel ; `cost` = 0 pour Go dans les limites ; `billing_source` |
| Doc Billing | <https://opencode.ai/docs/console/billing> | 2026-12-06 | Renouvellement mensuel Go, factures, Extra Usage |
| Code — schéma | `packages/schema/src/usage-limits.ts` @ `fcafe023` | 2026-12-06 | Trois meters (`rolling`, `weekly`, `monthly`), `percent` 0–100, `limited`, `resetsAt` |
| Code — service | `packages/core/src/usage-limits.ts` @ `fcafe023` | 2026-12-06 | Lecture de `/zen/go/v1/usage`, mapping `status` → `limited` |
| Code — site | `services/site/src/component/go-models.ts` @ `fcafe023` | 2026-12-06 | Table d'affichage, commentaire « Requests are per 5 hours; allowances are monthly usage at official API prices » |
| Code — docs Go | `services/site/src/docs/content/console/go.mdx` @ `045e9e3a` | 2026-12-06 | Source versionnée de la page Go (texte des limites) |
| Commits | `d481307b` (2026-11-16), `93a1ed0d` (2026-11-21), `7e34fdc4` / `d540cd61` (2026-12-03), `045e9e3a` (2026-12-06) | 2026-12-06 | Historique du modèle de quota et des ajouts de modèles |

Le dépôt GitHub `sst/opencode` redirige aujourd'hui vers `anomalyco/opencode` ; les chemins ci-dessus
sont ceux du dépôt `anomalyco/opencode`, branche `dev`, commit `fcafe023c487f63ea67985cdec09f52f4f766859`
(consulté le 2026-12-06).

## 7. Sources secondaires (non officiel)

Ces pages sont citées comme **signal secondaire uniquement** ; elles ne font pas foi et plusieurs
sont périmées ou se contredisent.

| Source | Date affichée | Ce qu'elle dit | Divergence avec les sources primaires |
| :--- | :--- | :--- | :--- |
| bitdoze.com, « OpenCode Go Plan Review » | MAJ 2026-12-04 | 31 modèles ; plafonds 15 $ / 60 $ / 80 $ ; DeepSeek V4.1 Flash à 80 $ ; GLM-5.3 à 15 $ | 32 modèles au CLI ; DeepSeek V4.1 Flash à 100 $ ; GLM-5.3 à 200 $. Mélange l'ancien et le nouveau régime |
| tracecheck.dev, « OpenCode usage limits » | « last verified » 2026-10-11 | Plafonds Go de 15 $ à 60 $, Go Plus de 60 $ à 240 $ ; présente 12 $ / 5 h, 30 $ / semaine, 60 $ / mois comme des « base limits » | Antérieur au changement du 2026-11-16 ; ne connaît ni GLM-5.3 à 200 $ ni DeepSeek V4.1 Flash à 100 $. Le « base limit » plat n'est plus le modèle officiel |
| toolcolumn.com, « OpenCode Go Limits » | MAJ 2026-12-05 | 35 modèles ; Kimi K3.1 Pro à 60 $ ; GLM-5.3 à 200 $ ; DeepSeek V4.1 Flash à 100 $ | Les montants clés sont proches, mais le nombre de modèles (35) ne correspond ni au CLI (32) ni à l'API (32 chats + 6 décision/embedding) |
| leanopstech.com, « OpenCode Go Limits » | MAJ 2026-11-18 | Un pot commun ; plafonds de 15 $ à **500 $** sur Go ; 2× à 4× pour Go Plus | Le plafond maximal publié au 2026-12-06 est 200 $ (GLM-5.3), pas 500 $. Le reste de la description (pot commun, 20 / 50 %, lundi 00:00 UTC) est cohérent |
| sessionwatcher.com, « OpenCode pricing » | 2026-12-01 | Kimi K3.1 Pro à 15 $ ; Gemini 4 Argon à 30 $ ; DeepSeek V4.1 Flash à 0,12 $ / 0,48 $ | Kimi K3.1 Pro à 60 $ ; Gemini 4 Argon à 15 $ ; prix Go à 0,15 $ / 0,60 $ |
| costgoat.com, « OpenCode Go pricing » | 2026-12-02 | Plafonds Kimi K3.1 Pro 60 $, GLM-5.3 200 $ ; Go Plus « four times on most models » | Les plafonds clés sont bons, mais Go Plus n'est pas 4× partout (7 modèles à 2×, 4 à 3×) |

Conclusion de lecture : aucun blog tiers ne peut servir de source pour l'AC-1. Les montants qui
comptent (plafond par modèle, prix token, fractions) doivent être lus dans l'API Go ou dans le
tableau de bord, à la date du run.

## 8. À vérifier dans le tableau de bord Go (humain)

Le tableau de bord exige une session authentifiée ; il n'a pas été consulté pour cette note (aucune
donnée de compte, aucune clé). Les questions ci-dessous sont ordonnées par impact sur l'AC-1. Pour
chacune, noter la valeur observée, l'heure et le fuseau.

1. **Reset mensuel.** Appeler `GET https://opencode.ai/inference/go/v1/usage` avec la clé Go et
   relever `monthly.resetsAt` (ISO 8601). Est-ce la date d'anniversaire de l'abonnement (jour et
   heure de l'achat) ou un jour fixe (1er du mois, 00:00 UTC) ? Comparer avec la date de
   renouvellement affichée dans **Settings › Billing**. La doc ne publie que « when a new paid period
   starts ».
2. **Fenêtre 5 h : fixe ou glissante ?** Relever `rolling.resetsAt` avant toute requête (la doc dit
   « five hours from now »), puis juste après la première requête. Après expiration, une nouvelle
   requête ouvre-t-elle une nouvelle fenêtre de 5 h immédiatement ? Le nom du meter (`rolling`)
   suggère un glissement, la doc dit « lasts five hours » ; trancher par l'observation de deux
   requêtes espacées.
3. **Sémantique de `percent`.** Le `percent` est-il arrondi à l'entier ? Le meter passe-t-il à
   `rate-limited` exactement à 100 % ? Les trois meters sont-ils indépendants (chacun son `percent`,
   sans que le weekly inclue le rolling) ? Vérifier sur une consommation volontairement petite
   (quelques centimes) que le pourcentage bouge.
4. **Correspondance `opencode.allowance` ↔ `percent`.** Envoyer une requête courte à Kimi K3 (plafond
   15 $) et une à DeepSeek V4.1 Flash (plafond 100 $). Vérifier que l'`allowance` est bien en dollars
   du plafond du modèle utilisé : 0,01 $ sur Kimi doit valoir 0,067 %, et 0,01 $ sur DeepSeek 0,01 %.
   Vérifier que la somme des `allowance` d'une session retrouve le `percent` du dashboard.
5. **Plafonds affichés vs API.** Le tableau de la page Go du dashboard affiche-t-il les mêmes valeurs
   que `go.monthly_usage` pour les 32 modèles ? Contrôler en priorité **Kimi K3.1 Pro (60 $)** et
   **GLM-5.3 (200 $)**, que le fichier site `go-models.ts` donne encore à 15 $ et 100 $. Noter tout
   bonus ou promo temporaire qui ne serait pas dans l'API.
6. **Modèles gratuits.** Beam Contributor, Iceman Contributor Free et SubQ Savant 1.4 Free
   apparaissent-ils avec ∞ ? Leurs requêtes laissent-elles les trois meters à 0 ? La table site dit
   ∞, l'API n'a pas de `monthly_usage` ; le dashboard doit trancher.
7. **Extra Usage.** À partir de quel état (quel meter `rate-limited`) la bascule vers le solde se
   fait-elle ? La facturation à la carte se fait-elle aux prix Go (0,15 $ / 0,60 $ pour DeepSeek V4.1
   Flash) ou aux prix Console (0,12 $ / 0,48 $) ? Le `billing_source` passe-t-il de `go` à `balance` ?
8. **Go Teams.** Chaque membre a-t-il bien ses propres trois meters (pas de pot partagé) ? Le « +5 $
   par modèle » est-il visible dans la table du membre ? Le `monthly.resetsAt` est-il le même pour
   tous les membres ?
9. **Endpoint.** La doc publie `/inference/go/v1/usage` ; le code du CLI appelle
   `/zen/go/v1/usage`. Les deux chemins répondent-ils avec la même structure ? Lequel est canonique ?
10. **Report du reliquat.** Après le reset mensuel, le `percent` repart-il à 0 sans reporter le solde
    non consommé ? Confirmer qu'il n'existe pas de « banque » par modèle (la doc ne documente aucun
    report).
11. **Fuseau d'affichage.** Le dashboard affiche-t-il les resets en heure locale ou en UTC ? Le
    changelog mentionne l'affichage en heure locale pour les limites Claude, pas pour Go ; vérifier
    que `resetsAt` est bien interprété comme UTC.

## 9. Implications pour le chantier (hors AC-1)

Ces points ne tranchent pas l'AC-3 ; ils découlent mécaniquement de l'unité de quota.

- **Le « boost » ne peut pas puiser dans un reliquat par modèle.** Il n'y a qu'un pot. Changer pour
  un modèle à petit plafond (Kimi K3, Grok 4.7, Qwen4 Max, Qwen3.8 Max) ne libère rien : cela
  consomme le pot commun plus vite par dollar. La seule façon d'utiliser le reliquat est de dépenser
  sur n'importe quel modèle avant le reset.
- **Le bon métrique de comparaison est le pourcentage, pas le dollar.** Pour l'AC-2, mesurer
  `opencode.allowance / plafond_du_modèle` (ou le `percent` du dashboard) ; additionner des dollars
  bruts entre modèles fausse le classement d'un facteur pouvant aller de 1 à 13 (0,5 %/$ pour
  GLM-5.3 contre 6,67 %/$ pour les modèles à 15 $).
- **Le plafond hebdo de 50 % borne la campagne.** Une campagne de rejeu ne peut pas consommer 100 %
  du mois en une semaine ; le conseil « lancer à h-48 d'un reset » ne vaut que pour le mois, et
  seulement si le meter hebdo n'est pas déjà à 50 %. Le plafond 5 h de 20 % borne les rafales.
- **La liste « avoid » doit être recalculée en taux.** Un modèle à 15 $ n'est pas « mauvais » en soi ;
  il est cher **en allocation** par dollar dépensé. Le classement `100 / plafond` (§3.3) est le bon
  axe pour un boost, à croiser avec la qualité mesurée par l'AC-2.

## Annexe — reproduction

```bash
# Catalogue exact (32 modèles), opencode v2.4.2, 2026-12-06
opencode models | grep '^opencode-go/' | sort

# Plafonds publiés, sans clé (API publique)
curl -sS https://opencode.ai/inference/go/v1/models \
  | jq -r '.data[] | select(.go.monthly_usage != null)
           | [.id, .go.monthly_usage.go, .go.monthly_usage["go-plus"], .go.monthly_usage["go-teams"]]
           | @tsv'

# Documentation versionnée et code
gh api repos/anomalyco/opencode/commits/dev --jq .sha
# fcafe023c487f63ea67985cdec09f52f4f766859 au 2026-12-06
```

Empreinte du snapshot JSON utilisé pour le tableau §3.2 :
`d33c36fd060c190a3c4ae425cdd2325a766cfa24d6dceb1968a1e907f404197c` (38 entrées, 35 avec
`go.monthly_usage`, 3 gratuits sans plafond). Aucun appel authentifié n'a été fait pour produire ce
snapshot.
