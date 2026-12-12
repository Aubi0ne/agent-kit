# Skills : maison, vendorisés, mise à jour

Un skill vit dans [.agents/skills/](../../.agents/skills/)`<nom>/SKILL.md` ; le champ `name` du
frontmatter doit être le nom du dossier. `just link-skills` le rend disponible dans les sessions
(`~/.claude/skills`, `~/.agents/skills`), sauf `verify` qui reste propre au dépôt ; `just check-skills`
valide le frontmatter et le manifeste.

## Deux origines

- **Maison** : `characterize`, `init-project`, `new-project`, `property-testing`, `prune-context`,
  `verify`, `radar`, et `modernize` (grille reprise de tstack, crédits dans son `CREDITS.md`). On les
  modifie ici, avec leur preuve.
- **Vendorisés** : les skills de `mattpocock/skills` (MIT), copiés à un commit précis — dont `retro`
  (rétrospective de session, à invocation manuelle, dont les 7 catégories sont reprises par le brief
  `analyse` de `weekly-retro`) et `wizard` (script bash interactif pour les étapes que seul l'humain
  peut faire). La source, le ref, la date et la licence vivent dans
  [.agents/vendored-skills.json](../../.agents/vendored-skills.json) ; les licences dans
  [.agents/licenses/](../../.agents/licenses/). On ne les édite pas sans surcouche locale
  documentée (`CREDITS.md` du skill) : `just update-skills` réinstalle le dossier, donc la montée se
  relit et la surcouche se rétablit.

## Mettre à jour les skills tiers

```sh
just update-skills     # avance au dernier commit de la source
just check-skills      # vérifie le manifeste et les fichiers vendorisés
git diff .agents/      # relire avant de commiter
```

`just update-skills` réécrit `.agents/skills/*` et le manifeste. Relire le diff : une montée de
version peut changer un contrat consommé par les workflows.

## Écrire ou corriger un skill

Lire d'abord [writing-for-agents](../../.agents/skills/writing-for-agents/SKILL.md) et, pour la
mécanique d'un skill,
[SKILL-MECHANICS.md](../../.agents/skills/writing-for-agents/SKILL-MECHANICS.md). Deux pièges
récurrents :

- **doublon** : un fait déjà porté par un autre skill, un `AGENTS.md` ou un doc ;
- **cache** : recopier une documentation d'API qui dérivera de la version réelle.

[prune-context](../../.agents/skills/prune-context/SKILL.md) liste les doublons, caches et no-ops. Un
skill qui ne déclenche jamais est un coût de contexte : le supprimer ou durcir sa `description`.

## Frontière avec les docs

[docs/agents/](.) porte les contrats consommés par les agents (workflows, modèles, exécuteur,
tickets). Un guide destiné à l'humain vit dans [docs/](../) (voir
[docs/ARCHITECTURE.md](../ARCHITECTURE.md)). Ne pas dupliquer : pointer.
