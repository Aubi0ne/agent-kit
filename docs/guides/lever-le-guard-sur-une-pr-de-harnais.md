# Lever le guard sur une PR de harnais

Une PR de harnais touche le `justfile`, la CI ou un test : `just guard` refuse le diff et la PR
reste rouge. Lever le guard est une décision humaine, qu'un Home peut déléguer par écrit ; décider
si la levée s'applique demande de recouper la référence des runs et les consignes globales.

À la fin : la PR porte `## Levée de guard` et le label de levée adapté — borné par défaut — et son
check de CI repasse au vert. Deux labels existent en CI : `allow-protected-changes` lève les seuls
fichiers protégés (`ALLOW_GUARD_CHANGES=protected`) ; `allow-guard-changes` lève tous les constats
soft (`=1`). Si les deux sont présents, la levée complète l'emporte.

## Étapes

1. **Vérifier que l'échec ne touche que des fichiers protégés, jamais une règle 1-2.** Sur la
   branche, `just guard` liste ses constats. Chacun doit être un constat de fichier protégé
   (`fichier protégé … : <chemin>`). Tout autre constat — une règle 1-2 (test désactivé, config
   lint/types) ou un soft non protégé — ne se lève pas par cette voie : corrigez-le avant de
   continuer. Les règles et ce que la levée couvre vivent dans
   [Levée du guard](../agents/runs.md#levée-du-guard).

2. **Rédiger `## Levée de guard` dans le corps de la PR.** La section donne la justification —
   pourquoi ces fichiers protégés changent — et la liste des fichiers que le guard refuse. Le
   harness produit la même section quand il ouvre une PR avec une levée
   ([Gate PR](../agents/runs.md#gate-pr)).

   ```markdown
   ## Levée de guard

   Les fichiers protégés changent pour la recette `just docs-index` :

   - `justfile`
   - `scripts/docs-nav.mjs`
   ```

3. **Faire passer `just check`.** Un check rouge ou un arbre non propre n'est jamais levable : la
   levée ne couvre que les fichiers protégés
   ([Levée du guard](../agents/runs.md#levée-du-guard)).

4. **Poser le label de levée sur la PR.** Le Home peut déléguer par écrit la pose du label à un
   agent ; sans délégation, un humain la pose. Quand seuls des fichiers protégés changent (étape 1),
   poser le label **borné** `allow-protected-changes` : il ne lève que ces constats et laisse les
   autres soft au rouge. Réserver `allow-guard-changes` à une levée complète assumée ; si les deux
   labels sont présents, la complète l'emporte. Les labels et leurs effets sont décrits dans
   [Labels du cycle de vie](../agents/runs.md#labels-du-cycle-de-vie).

   ```bash
   gh pr edit <N> --add-label allow-protected-changes   # GitHub, levée bornée (défaut)
   gh pr edit <N> --add-label allow-guard-changes        # GitHub, levée complète uniquement
   ```

   Sur GitLab, poser le même label sur la MR, puis relancer le pipeline.

   Ne forcez jamais la levée en local : `ALLOW_GUARD_CHANGES=1 just guard` ne sert pas à pousser.

## Résultat

`gh pr view <N> --json labels,body` liste le label de levée posé (`allow-protected-changes` pour
la levée bornée) et affiche la section `## Levée de guard` avec ses fichiers. `gh pr checks <N>`
montre le job `guard` vert : le label est la levée humaine que la CI lit
([ADR 0002](../adr/0002-garde-fous-shell-et-levee-humaine.md)).
