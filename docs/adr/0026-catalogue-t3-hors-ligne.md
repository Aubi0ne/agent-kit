# Catalogue T3 hors-ligne pour valider `models.json`

`models.json` est la seule matrice de routage (ADR 0018), mais rien ne vérifiait qu'un couple
`{ provider, model }` existe encore dans le moteur. Une faute de frappe ou un modèle retiré de T3
n'échouait qu'au lancement de l'étape, après la création du worktree ; un modèle de
`delegation.avoid` pouvait être routé sans que le check le voie. Un check qui interroge T3 serait
non déterministe et indisponible hors ligne.

Le kit versionne donc `harness/t3-catalogue.json`, un manifeste hors-ligne des providers et modèles
T3, généré depuis `orchestrator_capabilities` par `scripts/t3-catalogue.mjs` (plusieurs réponses
`--from` fusionnées quand le moteur en omet). `validateHome` le lit à chaque `just check` du Home :

- un modèle routé dans `default`, `roles` ou `projects` (fallbacks compris) doit exister dans le
  manifeste, sinon le check échoue avec le chemin de la spec et la commande de régénération ;
- un modèle routé listé dans `delegation.avoid` fait échouer le check avec la raison de l'`avoid` ;
- la prose de `delegation` (catégories, `free`) n'est pas contrôlée : elle reste humaine, rendue par
  `just models`, et n'est pas dupliquée ;
- `boosts.*` (#168), quand il existera, est une surcouche explicite hors de cette validation : un
  boost peut justement dépenser sur un modèle évité en temps normal.

Conséquences :

- Ajouter un modèle au kit demande de régénérer le manifeste puis de monter `kit_ref` ; un modèle
  absent est refusé tôt, avec la commande de régénération.
- Aucun réseau dans `just check` : le manifeste est la preuve versionnée, `--check` détecte une
  dérive entre le fichier et une génération.
- La liste `avoid` reste rendue en prose dans `global/AGENTS.md`, sans seconde matrice.

Status: accepted

Considered Options:
- Interroger `orchestrator_capabilities` à chaque `just check` : réseau, dépendance au moteur et
  résultat non reproductible, contraire à l'ADR 0001.
- Laisser T3 refuser le modèle à l'exécution : l'erreur arrive trop tard, après worktree et gate.
- Recopier la liste des modèles dans `global/AGENTS.md` : deuxième matrice, rejetée par l'ADR 0018.
- Valider aussi les catégories de délégation : ce sont des recommandations humaines, pas un routage ;
  les bloquer empêcherait de documenter un piège sans le retirer de la prose.
