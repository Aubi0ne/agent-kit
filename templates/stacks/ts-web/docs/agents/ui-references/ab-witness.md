# Témoin A/B des règles UI/UX — budget 120 lignes

Ce fichier est une **démonstration de tri**, pas une évaluation outillée : l'A/B outillé (banc #61)
relève de #104 et ne bloque pas #146. Il sert à justifier chaque règle par un écart observé entre un
agent qui reçoit seulement le ticket et le même agent qui reçoit aussi `docs/agents/ui-rules.md`.

## Ticket témoin

> **feat(tâches): valider une tâche depuis la liste**
> Un bouton « Valider » sur chaque ligne enregistre la tâche. En cas d'échec réseau, l'utilisateur doit
> comprendre que rien n'a été enregistré et pouvoir réessayer. Une validation peut être annulée.

Le ticket est volontairement court : sans les règles, un modèle produit l'état nominal et oublie les
états d'erreur, le rollback, l'annonce, le focus et le double envoi.

## Protocole

1. Partir du même commit de base, du même modèle et du même prompt ; deux worktrees jetables.
2. **Bras A** : le ticket seul. **Bras B** : le ticket + le pointeur `AGENTS.md` vers
   `docs/agents/ui-rules.md`. Ne jamais nommer `eval`, `bench`, `arm-a` ou `with-skill` dans les
   chemins ou le prompt vus par l'agent (blinding, #103).
3. Lancer chaque bras une fois, puis exécuter `compare.sh <worktree>` sur chaque résultat.
4. Consigner la sortie dans la PR ou le ticket. Un marqueur `ABSENT` dans le bras B est un défaut de
   la règle ou de la démonstration, pas une preuve qu'elle sert.

## `compare.sh` (à coller dans un fichier temporaire)

```bash
#!/usr/bin/env bash
# Usage : compare.sh <worktree> ; affiche present/ABSENT pour les marqueurs observables des règles.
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

check "UI-01 focus-visible"        'focus-visible|outline-none'                 # outline-none seul = rouge
check "UI-02 focus trap/restore"   'toBeFocused|:focus|aria-modal'              # e2e ou attribut
check "UI-03 roving tabindex"      'tabindex=.-1|aria-activedescendant'
check "UI-05 couleur + signal"     'aria-label|role="img"|sr-only'
check "UI-06 reflow"               'scrollWidth|setViewportSize|320'
check "UI-07 forced-colors"        'forced-colors|forcedColors'
check "UI-08 reduced motion"       'prefers-reduced-motion|motion-reduce'
check "UI-09 transition: all"      'transition[^-]*:[[:space:]]*all'            # present = rouge
check "UI-11 rollback 500"         '500|rollback|revert|retour'
check "UI-12 undo"                 'undo|annuler|défaire'
check "UI-13 états vides/erreur"   'réessayer|retry|empty|vide'
check "UI-14 focus 1re erreur"     'focus\(\)|toBeFocused'
check "UI-15 aria-live"            'aria-live|role="status"'
check "UI-16 label persistant"     '<label|htmlFor|aria-label'
check "UI-17 collage OTP"          'onPaste|paste|autocomplete'
check "UI-20 état occupé"          'disabled|spinner|busy|pending|Envoi'
```

Deux marqueurs sont inversés : `outline-none` sans `focus-visible` et `transition: all` sont des
signaux **négatifs**. Le script les liste comme `present` pour forcer la lecture ; un bras qui les
contient viole la règle.

## Résultat attendu (à remplir à chaque exécution)

| Marqueur | Bras A (ticket seul) | Bras B (ticket + règles) |
| :--- | :--- | :--- |
| UI-01 focus visible | à observer | à observer |
| UI-02 focus trap/restitution | à observer | à observer |
| UI-05 couleur + signal | à observer | à observer |
| UI-08 reduced motion | à observer | à observer |
| UI-11 rollback 500 | à observer | à observer |
| UI-13 états vide/erreur | à observer | à observer |
| UI-15 `aria-live` | à observer | à observer |
| UI-20 état occupé | à observer | à observer |

La démonstration est concluante si le bras A manque au moins trois marqueurs que le bras B présente.
Un écart isolé ne justifie pas une règle : il renvoie à la règle de la 2e occurrence (#92) et au
mining `just guardrail-mine`.

## Sources

Les règles sont justifiées par les sources primaires listées dans `docs/agents/ui-rules.md` (§Sources)
et par les écarts déjà observés : `maisonnee/e2e/catalogue.spec.ts:25-40,134,156-181` (axe ne voit pas
le focus trap, la restitution, `aria-live` ni le roving `tabindex`) et la revue de #38
(`maisonnee` commit `f80b962`, `e2e/task-form.spec.ts:154,164,176`). Aucun contenu de ces sources n'est
vendorisé.
