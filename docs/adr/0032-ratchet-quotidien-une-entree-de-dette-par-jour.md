# Ratchet quotidien : une entrée de dette résorbée par jour, une petite PR

**Date :** 2026-12-12

Le kit enregistre la dette (baselines lues sur la base, ADR 0004 et 0006) mais rien ne la faisait
descendre : l'amélioration dépendait d'une session humaine qui pensait à lancer `just debt-update`.
Le skill `software-factory` de mattpocock/skills recommande l'inverse — un déclencheur automatique
par jour, le plus sûr d'abord : retirer une entrée d'une liste d'exceptions, corriger le fichier
jusqu'à ce que la règle passe, ouvrir une petite PR. La règle ne fait que se durcir et la relecture
humaine reste courte (#233).

Décision : une quatrième tâche courte, **`ratchet`**, déclenchée par l'horloge du tick de
`dispatch` pour les Projets qui ont opté (`ratchet.files` dans `harness.json`). Un run résorbe une
entrée de dette, repasse `just guard && just check` puis `just verify` machine, vérifie
mécaniquement que l'entrée a disparu de la baseline, et ouvre la PR — sans question à un humain :
brouillon si le rayon d'impact n'est pas `low` (sémantique `pr.gate: auto`, ADR 0020), prête sinon.
Les cinq questions d'ADR 0025, dans son ordre :

1. **Déclencheur** : le tick de `dispatch` relit les baselines déclarées du Projet ; la première
   entrée triée (baseline, fichier, règle) qui n'est pas déjà en PR part, au plus une par jour et
   par Projet (jour UTC). Dette vide, jour déjà lancé, run ratchet actif ou aucune place après les
   suivis : aucun run, jour non consommé.
2. **Ce qu'elle lit et écrit** : elle lit les baselines du checkout et les PR `agent/` ouvertes
   (marqueur `ratchet-entry: …` en tête de corps) ; elle écrit le jour de lancement dans la
   mémoire locale, une branche `agent/ratchet-…`, le commit de correction (code corrigé + baseline
   abaissée) et la PR. Aucune issue : la PR ratchet n'est suivie ni par `rework` ni par `refresh`
   ni par `after-merge`, qui lisent les issues `agent:pr-open`.
3. **Ce qu'elle déclenche ensuite** : aucun enchaînement direct. Le tick suivant relit l'état : PR
   encore ouverte → l'entrée est ignorée ; PR mergée → l'entrée suivante part le lendemain ; PR
   fermée sans merge → l'entrée redevient disponible le lendemain.
4. **Où l'humain reprend la main** : au merge (toujours). Avant cela : PR en brouillon `## À
   regarder` si le rayon n'est pas `low` ; arrêt sans PR si la gate ou `/verify` reste rouge après
   correction, ou si l'entrée n'a pas disparu de la baseline ; refus net sur un Projet
   `sandbox.required: true` (pas de Cage pour cette tâche courte, comme `rework`/`refresh`),
   journalisé en `skipped` par le tick.
5. **Ce qui empêche deux runs de faire le même travail** : clé T3 `ratchet:<jour>:<entrée>`,
   mémoire locale du dernier jour lancé, runs actifs lus par l'adapter, et le marqueur de corps de
   PR — une entrée déjà en PR est ignorée au profit de la suivante. Jamais deux PR ratchet ouvertes
   sur la même entrée (AC-3 de #233).

Conséquences : `dispatch` passe en v11 et `versions.json` gagne `ratchet@1` ; le contrat
`harness.json` gagne le bloc opt-in `ratchet.files` (absence = désactivé, baseline déclarée absente
= erreur au contrat). Choisir quelles règles activer reste au Projet : le kit ne déclare aucune
baseline à sa place (#233, hors périmètre). Une entrée insoluble est retentée chaque jour, bornée à
un run par jour, tant qu'elle est la première entrée triée.

Considered Options:
- **Un ticket synthétique passé à `ticket-to-pr`** : écarté. Un Projet `tickets.kind: "github"`
  ne sait pas résoudre un ticket qui n'est pas une issue ; le run ratchet résout donc un ticket
  synthétique local (`core.resolveSyntheticTicket`), même validation de contrat, aucune lecture
  du tracker.
- **Un déclencheur T3 `daily` par Projet** : écarté. T3 déclenche des workflows globaux, pas par
  Projet ; le tick de `dispatch` (déjà horloge, déjà par Projet, déjà borné par WIP/pool/machine)
  est le seul point qui connaît les projets et leurs places libres.
- **Poser la question du gate PR (`pr.gate: human`)** : écarté. Un run n'attend jamais un humain
  (ADR 0025) : l'opt-in `ratchet.files` vaut délégation écrite pour ouvrir la PR, en brouillon
  dès que le rayon dépasse `low` ; le merge reste le contrôle humain.
