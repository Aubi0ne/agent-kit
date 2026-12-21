---
globs:
  - harness/dispatch.ts
  - .t3/workflows/dispatch.ts
  - harness/core.ts
  - harness/notify.ts
  - tests/core.test.ts
---

# Disjoncteur du dispatch : pause après deux runs morts en moins de 60 s

## Ce que ça fait

Avant tout nouveau claim, le tick de `dispatch` relit les runs récents du store T3 et passe chaque
Projet au disjoncteur pur (`dispatch.dispatchCircuitBreaker`). Deux runs consécutifs du même Projet
terminés `stopped`/`failed` en moins de 60 s coupent le dispatch : la sentinelle locale est posée
avec sa raison et sa date (`core.dispatchPause(..., { immediate: true })`), aucun ticket n'est
claimé ni démarré, et le step `notify` signale la pause tout de suite sur ntfy avec la raison, la
date de pose et `just dispatch-resume`.

Une annulation humaine (`cancelled`), un run qui échoue après plus de 60 s ou un run terminé
normalement casse la séquence : aucun déclenchement. La pause n'est jamais levée automatiquement ;
seul `just dispatch-resume` la lève, et les runs terminés avant cette reprise ne recomptent pas.
Décision pure dans [harness/dispatch.ts](../../harness/dispatch.ts), lecture T3 dans l'adapter
([runs.md](../agents/runs.md#disjoncteur-du-dispatch)).

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Deux runs consécutifs rapides `stopped`/`failed` → pause ; un seul, un autre projet ou un run normal entre eux → rien | `just check-core` | `dispatch : circuit-breaker — deux runs consécutifs rapides stoppés/failed → pause (AC-1)` |
| Annulation humaine (`cancelled`) → pas de pause | `just check-core` | `dispatch : circuit-breaker — annulation humaine → pas de pause (AC-2)` |
| Run long en échec après avoir travaillé → pas de pause | `just check-core` | `dispatch : circuit-breaker — run long en échec → pas de pause (AC-2)` |
| Pause immédiate, levée par `just dispatch-resume` uniquement, sans re-déclenchement sur l'historique | `just check-core` | `dispatch : circuit-breaker — la pause est immédiate et seule dispatch-resume la lève (AC-3)`, `dispatch : circuit-breaker — après dispatch-resume, les morts antérieures ne re-déclenchent pas (AC-3)` |
| Le tick pose la pause au lieu de claim, et la notification part sans attendre 30 min | `just check-core` | `dispatch : circuit-breaker — le tick pose la pause immédiate et ne démarre aucun ticket (AC-1, AC-3)`, `notify : pause du circuit-breaker signalée tout de suite, raison et date de pose (AC-1)` |
| Workflow `dispatch@16` et versions alignées | `just check-workflows` | `ok   .t3/workflows/dispatch.ts (dispatch)` |

## Hors périmètre

- Le préflight `models.json` et la détection des orphelins (tickets séparés) qui couvrent la cause
  avant ce filet.

## Risques connus

- La lecture du store passe par `t3 workflow list --json`, plafonné à 500 runs récents : deux morts
  instantanées récentes y figurent toujours, mais un historique plus ancien n'est pas relu.
- Un run sans `endedAt` ou sans `startedAt` lisible n'est pas qualifié (fermé par défaut).
