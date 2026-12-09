# Recherche — observabilité des runs d'agents et des SPA

**Statut :** sources primaires consultées ; les chiffres de rétention et de volume sont mesurés sur ce
VPS le 2026-12-09.
**Date de consultation :** 2026-12-09.
**Périmètre :** (A) traces, logs et corrélation des runs `ticket-to-pr` du harnais ; (B) observabilité
du navigateur pour le profil `ts-web`. Hors périmètre : observabilité serveur (le kit n'a pas de profil
serveur), APM marchands, dashboards.
**Suite :** décisions dans [runs observables](../specs/2026-12-09-runs-observables-design.md) et
[observabilité applicative](../specs/2026-12-09-observabilite-applicative-design.md).

## Résumé

| Question | Réponse |
| :--- | :--- |
| Où vivent les runs d'agents aujourd'hui ? | Dans le store T3 (`workflow_runs`, `workflow_steps`) : **87 runs `ticket-to-pr` depuis le 2026-11-26**, lisibles par `t3 workflow list/show --json`. |
| Le fichier de traces suffit-il ? | Non. `server.trace.ndjson` garde **~2 h 40** en charge, ne contient ni issue, ni PR, ni modèle, ni token, et un seul `traceId` mélange plusieurs workflows. |
| Peut-on réinstrumenter les appels modèle ? | Non. Claude Code expose de l'OTel natif (traces beta) ; **OpenCode n'a pas d'OTel natif** (plugin tiers seulement, inutilisable en Cage hors allowlist). Le harnais doit corréler, pas réinstrumenter. |
| Les coûts sont-ils mesurables ? | Pas aujourd'hui. Sandcastle n'implémente `parseSessionUsage` que pour Claude Code, et `runner.mjs` ne propage ni `usage` ni `durationMs` pour OpenCode. OpenCode Go est un quota, pas des dollars. |
| OTel navigateur pour `ts-web` ? | Non. Le SDK JS 3.0 est stable côté Node (nov. 2026), mais **l'instrumentation navigateur reste « experimental and mostly unspecified »**. |
| Sentry ? | Ingère traces et logs OTLP (pas les métriques), SDK navigateur stable mais coûteux en bundle. Acceptable comme **adapter opt-in** derrière un port, pas comme socle. |
| Que disent Matt Pocock et pstack ? | Aucun skill observabilité. Les principes utiles : *prove it works*, *explain the number*, *subtract before you add*, *encode lessons in structure*. Le contrat mince et la preuve priment sur le dashboard. |

## 1. Runs d'agents

### 1.1 Le store T3 est la source durable

`t3 workflow list --tag ticket-to-pr --json` et `t3 workflow show <runId> --json` exposent :

- le run : `runId`, workflow, version, titre `repo · ticket`, statut, `subject.url` (issue GitHub),
  `tags`, dates ;
- les étapes : `name`, `kind` (`queue`/`step`/`agent`), `status`, `attempts`, `threadId`, `result`,
  horodatages ;
- la PR : résultat de `push-and-pr` (`https://github.com/.../pull/N`).

La table `workflow_runs` de `~/.t3/userdata/statev2.sqlite` confirme les mêmes faits et ajoute
`subject_url`, `result_json`, `input_json`. La projection
`orchestration_v2_projection_runs.payload_json.modelSelection` donne le modèle demandé.

### 1.2 Les traces ne sont pas une source de run

Mesure du 2026-12-09 : 11 fichiers d'environ 10 Mo, du plus ancien à 20:05 UTC au courant à 22:43 UTC,
soit **~2 h 40**. Avec ~4 800 spans/min, le début d'un step `implement` (timeout 3 h) est écrasé avant
la fin du run.

Les attributs utiles se limitent à `executionId`, `entity.type`, `entity.id`, `rpc.*`,
`t3.trace.routine`. Aucun `gen_ai.usage.*`, aucun modèle, aucun token, aucun coût. Les seuls
`gen_ai.*` sont `gen_ai.operation.name=execute_tool` et `gen_ai.tool.name` sur les appels MCP.

Les traces contiennent aussi des données sensibles : `db.query.text`, `url.full`, `url.query`,
`git.cwd`. **Interdites à l'export telles quelles.**

### 1.3 Le mode Cage est un angle mort de T3

En Cage (ADR 0019), l'agent tourne dans Docker via Sandcastle, à l'intérieur d'un `step()` T3 : pas de
`threadId` T3, pas de span agent T3. Un journal métier du harnais est donc nécessaire pour voir ces
runs, et pour voir les runs échoués ou annulés, que `record-findings` n'enregistre jamais.

### 1.4 Modèles et tokens

- Le modèle **configuré** est connu (`modelsByRole`) ; le modèle **réellement exécuté** après un
  fallback `usage_limit` ne l'est pas dans les faits journalisés.
- `@ai-hero/sandcastle` documente `parseSessionUsage` comme « Only implemented by Claude Code ».
  `runner.mjs` ne remonte ni `usage` ni `durationMs` pour `sandcastle.opencode(...)`.
- Conclusion : afficher `unmeasured`, jamais `0`. Un spike séparé doit prouver si `usage` est
  récupérable, ou acter l'impossibilité.

## 2. Navigateur

- **OpenTelemetry JS SDK 3.0** (5 nov. 2026) : paquets stables 3.x côté Node, expérimentaux 0.300.x.
  La page officielle « Browser » maintient l'avertissement : *experimental and mostly unspecified*.
- **Sentry** : endpoints OTLP pour traces et logs (métriques non supportées) ; le SDK navigateur
  ajoute jusqu'à ~70 ko minifié selon les intégrations, tree-shakable. Pertinent pour les erreurs,
  pas pour le socle.
- **Grafana Faro** : SDK RUM construit sur OTel, pertinent seulement si une stack Grafana existe déjà.
- **`web-vitals`** : ~2 ko gzip, LCP/CLS/INP/TTFB, aucune dépendance de backend.

## 3. Sources datées

| Source | Date | Ce qu'elle établit |
| :--- | :--- | :--- |
| [T3 Code, `docs/operations/04_observability.md`](https://github.com/pingdotgg/t3code/blob/main/docs/operations/04_observability.md) | consulté 2026-12-09 | stdout + NDJSON local toujours actif, OTLP optionnel, `t3 trace summary`, kill switches, sampling, données sensibles. |
| [OpenTelemetry, JavaScript](https://opentelemetry.io/docs/languages/js/) | consulté 2026-12-09 | Node stable, navigateur expérimental et non spécifié. |
| [OTel JS SDK 3.0](https://opentelemetry.io/blog/2026/otel-js-sdk-3-0/) | 2026-11-05 | 3.x stable Node, 0.300.x expérimental. |
| [Semantic Conventions GenAI](https://github.com/open-telemetry/semantic-conventions-genai) | commit du 2026-12-04 | `gen_ai.*` et agent spans au statut **Development**. |
| [Claude Code, Monitoring](https://code.claude.com/docs/en/monitoring-usage) | consulté 2026-12-09 | OTel natif : métriques et logs, traces beta. |
| [Sentry, OTLP](https://docs.sentry.io/concepts/otlp/) | consulté 2026-12-09 | Ingestion traces + logs, pas de métriques. |
| [Grafana Faro](https://grafana.com/oss/faro/) | consulté 2026-12-09 | SDK RUM sur OTel, orienté stack Grafana. |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack/skills) | consulté 2026-12-09 | Aucun skill observabilité ; `principle-prove-it-works`, `principle-explain-the-number`, `principle-subtract-before-you-add`. |
| [mattpocock/skills](https://github.com/mattpocock/skills/tree/main/skills/engineering) | consulté 2026-12-09 | Aucun skill observabilité ; `diagnosing-bugs` instrumente, `retro` durcit l'environnement. |

## 4. Décisions qui en découlent

1. Les runs se lisent dans T3, pas dans les traces. Les traces servent au diagnostic de latence, avec
   un avertissement de rétention.
2. Un journal métier append-only dans `~/.local/state/home-repo/events/` couvre les runs Cage et les
   échecs, avec `redactSecrets` durci avant écriture.
3. Aucun second digest : `weekly-retro` est enrichi, pas doublé.
4. Le navigateur reçoit un contrat mince sans OTel : erreurs, `web-vitals`, masquage, `traceparent`,
   budget de bundle. Sentry est un adapter opt-in, jamais du code dormant.
5. Tout ce qui n'est pas mesuré s'affiche `unmeasured`. Aucun chiffre inventé.
