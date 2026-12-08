# Le fallback de `models.json` s'arme à l'exécution (#166)

`models.json` version 2 déclare un `fallback` ordonné par rôle (ADR 0018), mais aucun workflow ne
basculait dessus : `agentRetry` relançait le même modèle après une erreur, et `agentModels` /
`agentFallbackModels` n'étaient consommés nulle part. Un quota épuisé — fenêtre de 5 h de Claude,
quota Gemini d'Antigravity, plafond d'OpenCode Go — bloquait donc le run. Les renvois à #130 dans
l'ADR 0018 et la documentation datent : #130 a traité le pool de runs et la relance sur place, pas
la bascule de modèle.

Décision, portée par `harness/quota.ts` et `.t3/workflows/ticket-to-pr.ts` :

- **Classification pure** de l'échec d'un agent en `usage_limit`, `transient` ou `other`, à partir du
  `reason` de `agent.try` et, quand un thread existe, de son erreur relue par l'adapter
  (`t3 thread show`). `transient` et `other` gardent la relance sur place existante.
- **Bascule** sur le premier fallback disponible du rôle, dans l'ordre déclaré, dans le même run et
  la même place du pool : aucun passage par `queue ticket-to-pr`.
- **Compartiments de quota**, pas providers : OpenCode Go = un pot commun pour tous les modèles
  payants (les gratuits n'en consomment aucun) ; Antigravity = Gemini et Claude séparés ; Claude Code
  = un compartiment ; les autres providers = un compartiment par provider.
- **Refroidissement borné** (5 h) dans `core.stateDir()/quota-cooldowns.jsonl`, journal append-only
  partagé entre runs. Une réussite sur le même pot le lève ; un run qui reprend relit l'état.
- **Threads repris** : une étape `thread: author` (`gate-fix`, `mutate-fix`, `verify-fix`,
  `review-fix`) tombée en `usage_limit` démarre un agent neuf sur le fallback avec
  `brief.resumeAfterQuota` (diff courant borné + consigne d'origine).
- **Épuisement** : une étape `quota-wait` échoue avec « quotas épuisés : … » ; le run est en pause,
  sans boucle, et ne repart qu'au reset d'un compartiment ou sur `resume`.

Conséquences :

- L'ADR 0018 reste la décision sur la matrice unique et ses fallbacks ordonnés ; cette note datée
  remplace ses renvois à #130 pour l'exécution du fallback.
- `softGuardFailure` reconnaît désormais le constat « ADR existante modifiée (append-only) » comme
  levable, au même titre qu'un fichier protégé : un ticket peut demander une note datée dans un ADR
  sans qu'un agent soit envoyé corriger ce qu'il ne peut pas corriger.

## Note 2026-12-07 — le fallback est armé (#166)

Les passages de l'ADR 0018 qui renvoient à #130 pour l'usage du fallback sont historiques. C'est
#166 qui consomme `agentModels` et applique la bascule, le refroidissement par compartiment et le
relais des conversations reprises ; la décision de l'ADR 0018 — une matrice unique, des fallbacks
ordonnés portés par la spec gagnante — ne change pas.

Status: accepted

## Note 2026-12-08 — correction

Le paragraphe « Conséquences » ci-dessus est faux sur un point : `softGuardFailure` ne rend que
`protectedFindings`, c'est-à-dire les seuls constats `fichier protégé (modifié|ajouté|supprimé|renommé)`.
Un constat « ADR existante modifiée (append-only) » n'est donc **pas** levable par
`ALLOW_GUARD_CHANGES=protected` ; il reste à corriger par l'auteur, ou à couvrir par une levée
humaine explicite.
