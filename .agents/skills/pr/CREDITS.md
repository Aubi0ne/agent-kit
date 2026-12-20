# Credits

The **Summary** section's menu of visuals (pseudocode, call trees, component trees, file trees, Mermaid, diffs) and its placement guidance come from [Dex Horthy](https://github.com/dexhorthy)'s [`show-me`](https://github.com/humanlayer/humanlayer) skill, reproduced almost word for word and aimed at a diff instead of a live conversation. `pr` does not depend on `show-me` as a skill (it isn't part of this repo, and a hard dependency would break standalone installs), so the content is copied in rather than pointed at; this file is the attribution a dependency would otherwise have carried.

## Surcouche locale

`SKILL.md` ajoute deux règles absentes de la source (`mattpocock/skills`) : ouvrir la description
sur le problème, avant la solution ; et prescrire `just pr-link <pr>` après tout `gh pr create`
interactif pour rattacher la PR à son ticket (`agent:pr-open`). C'est une surcouche locale assumée :
`just update-skills` réinstalle le skill depuis la source et l'écrase, donc relire
`git diff .agents/skills/pr` après chaque montée et rétablir ces ajouts. La règle de description est
mécanisée dans `harness/core.ts` (`prBody`) ; `just pr-link` est mécanisé dans `harness/pr-link.ts`.
