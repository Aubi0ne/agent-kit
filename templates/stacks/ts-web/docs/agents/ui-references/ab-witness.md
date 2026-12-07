# Témoin A/B des règles UI/UX — protocole non exécuté, budget 120 lignes

**Statut : non exécuté (2026-12-06).** Ce fichier prépare une campagne outillée (#104, banc #61) ; il ne
justifie aucune règle active de `docs/agents/ui-rules.md`. Les thèmes de consensus sans écart observé
sont en `docs/agents/ui-references/consensus-interaction.md`, sans ID `UI-nn`. Une campagne qui
produirait un écart réel pourra promouvoir un thème via la règle de la 2e occurrence (#92), pas par
anticipation.

## Ticket témoin

> **feat(tâches): valider une tâche depuis la liste**
> Un bouton « Valider » sur chaque ligne enregistre la tâche. En cas d'échec réseau, l'utilisateur doit
> comprendre que rien n'a été enregistré et pouvoir réessayer. Une validation peut être annulée.

Le ticket est volontairement court : sans les règles, un modèle peut produire l'état nominal et oublier
les états d'erreur, le rollback, l'annonce, le focus ou le double envoi.

## Protocole

1. Partir du même commit de base, du même modèle et du même prompt ; deux worktrees jetables.
2. **Bras A** : le ticket seul. **Bras B** : le ticket + le pointeur `AGENTS.md` vers
   `docs/agents/ui-rules.md`. Ne jamais nommer `eval`, `bench`, `arm-a` ou `with-skill` dans les
   chemins ou le prompt vus par l'agent (blinding, #103).
3. Lancer chaque bras une fois, puis exécuter `compare.sh <worktree>` sur chaque résultat.
4. Consigner la sortie dans le ticket de campagne. Un marqueur `ABSENT` dans le bras B est un défaut de
   la démonstration, pas une preuve qu'une règle sert.

## `compare.sh` (à coller dans un fichier temporaire)

```bash
#!/usr/bin/env bash
# Usage : compare.sh <worktree> ; affiche present/ABSENT pour les marqueurs observables.
set -euo pipefail
root=${1:?worktree}
cd "$root"
has() {
  for d in src e2e; do
    [ -d "$d" ] || continue
    grep -RqiE "$2" "$d" 2>/dev/null && return 0
  done
  return 1
}
check() { if has "$1" "$2"; then printf 'present  %s\n' "$1"; else printf 'ABSENT   %s\n' "$1"; fi; }

check "focus-visible"             'focus-visible|outline-none'        # outline-none seul = rouge
check "focus trap/restore"        'toBeFocused|:focus|aria-modal'
check "roving tabindex"           'tabindex=.-1|aria-activedescendant'
check "lien d'évitement"          'href="#main|skip-to|aller au contenu|evitement'
check "couleur + signal"          'aria-label|role="img"|sr-only'
check "reflow"                    'scrollWidth|setViewportSize|320'
check "forced-colors"             'forced-colors|forcedColors'
check "reduced motion"            'prefers-reduced-motion|motion-reduce'
check "transition: all"           'transition[^-]*:[[:space:]]*all'   # present = rouge
check "optimistic rollback 500"   '500|rollback|revert|retour'
check "états vides/erreur"        'réessayer|retry|empty|vide'
check "focus 1re erreur"          'focus\(\)|toBeFocused'
check "aria-live"                 'aria-live|role="status"'
check "label persistant"          '<label|htmlFor|aria-label'
check "collage OTP"               'onPaste|paste|autocomplete'
check "état occupé"               'disabled|spinner|busy|pending|Envoi'
check "alternative au glisser"    'onPointerDown|drag|moveUp|agrandir'
```

Deux marqueurs sont inversés : `outline-none` sans `focus-visible` et `transition: all` sont des
signaux **négatifs**. Le script les liste comme `present` pour forcer la lecture ; un bras qui les
contient viole la règle.

## Ce que ce protocole ne prouve pas

Il n'a pas été lancé, donc son tableau de résultats serait vide. Il ne remplace ni les sources primaires
(S1–S8 de `ui-rules.md`), ni les écarts déjà observés dans `maisonnee` : `#69`, `#72`–`#74`,
`e2e/catalogue.spec.ts:25-40,51-58,134,156-181` et la revue de #38 (`f80b962`,
`e2e/task-form.spec.ts:154,164,176`). Aucun contenu des sources n'est vendorisé.
