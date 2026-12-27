# Specs UI : écrans et états

## Ce que ça fait

Toute spec qui touche une interface porte une section « Écrans et états » : les écrans concernés,
le parcours entre eux, et pour chaque écran les quatre états — chargement, vide, erreur, succès.
Quand la question est visuelle, la spec passe par le prototype UI (`prototype/UI.md`) et la capture
de la variante retenue devient la référence visuelle de la carte `docs/features/` de la capacité, au
format lu par `featureCardVisuals`. Maquettes et prototypes UI sont faits par Claude Opus. Le
contrat vit dans `docs/agents/specs.md` (kit et socle `templates/project-base/`), qui prime sur les
skills vendorisés : aucun skill vendorisé n'est modifié (`grill-me`, `to-spec`, `to-tickets`,
`prototype` intacts).

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Les deux `specs.md` exigent Écrans et états, quatre états, parcours, `prototype/UI.md`, référence visuelle et Claude Opus ; le template de carte nomme la provenance | `just check-guardrails` | `pass` sur « specs UI : les deux specs.md exigent… » |
| Une fixture spec « Écrans et états » + carte avec référence visuelle est acceptée par `just features` | `just check-guardrails` | `pass` sur « fixture specs UI… » et « une référence visuelle existante et son viewport sont acceptés » |
| Aucun skill vendorisé modifié | `just check-skills` | Manifeste et `.vendored` intacts ; `git diff .agents/skills/` vide après `just update-skills` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Modifier `grill-me`, `to-spec`, `to-tickets` ou `prototype` (vendorisés, ADR 0003). La vérification
du rendu par le rôle `verify-ui` a sa propre carte ([Vérification UI](verify-ui.md)).

## Risques connus

Le contrat est documentaire : aucun validateur ne refuse mécaniquement une spec UI sans section
« Écrans et états » ; la preuve est le test de contenu de `specs.md` et la revue. La matrice de
délégation effective vit dans le `models.json` du Home (`$AGENT_HOME`, hors kit) : sa catégorie
Frontend/UI est déjà routée sur Claude Opus ; la mention « maquette et prototype UI » s'y régénère
avec `just models` après merge.
