# Le socle encode le contrat d'architecture, les preuves par capacité et la montée des guardrails

La confiance dans un agent ne vient pas d'une relecture humaine de chaque diff : elle vient de
règles que la machine vérifie. Le socle d'un Projet gagne donc trois artefacts mécaniques :

- `docs/architecture-contract.md` : les cinq comportements prévisibles d'un agent, les cinq règles
  qui y répondent, **comment chacune est mécanisée**, la preuve qui la couvre et ce qui reste **non
  couvert**. Il complète `docs/ARCHITECTURE.md` (la carte des modules) sans le dupliquer.
- `docs/features/<feature>.md` : la version exécutable d'un critère d'acceptation — le comportement
  attendu et la commande qui le prouve. `just features` (dans `just check`) refuse une carte sans
  section obligatoire ou sans preuve exécutable ; un écran du registre E2E sans carte est un
  avertissement, pas une faute.
- `just guardrail-mine` : agrège les findings des runs (Archon, harness T3) et fait ressortir les
  fichiers et axes récurrents. Une correction qui revient monte l'échelle (impossible → CI → skill →
  review humaine), avec **dans le même changement** la règle, son canary et la correction des
  instances existantes.

`just risk [base]` classe les chemins touchés, fermé par défaut (seuls docs, UI et tests ajoutés sont
low ; un chemin inconnu est medium) : données, déploiement, dépendances, CI, gate, configs
lint/types, secrets, auth et tests modifiés ou supprimés sont des portes à sens unique. Le gate est lu
sur la base, un diff vide ou une base invalide n'est jamais low. Avec `pr.gate: auto`, le harness
(`core.prGateReasons`) n'ouvre la PR sans humain que pour un rayon low ; le merge reste humain.

Status: accepted

Considered Options:
- Un document de conventions sans vérification : c'est la couche « soft » ; elle est oubliée dès
  qu'elle sort de la fenêtre de contexte, et rien ne bloque le merge.
- Une review par un agent supplémentaire : utile mais non fiable comme gate ; elle ne remplace pas
  une règle qui fait échouer la CI.
- Imposer un format de PR unique à tous les projets : le socle fournit le squelette (`Risque` en
  tête), mais le corps détaillé reste au skill `pr` du projet.
