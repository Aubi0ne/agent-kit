# PR d'abord : en `pr.gate: auto`, le run ne pose plus de question

Amende ADR 0012 et ADR 0016. En `auto`, chaque raison de `prGateReasons` (rayon non `low`, levée du
guard, `/verify` corrigé, blocker ouvert) déclenchait encore la question « Ouvrir la PR ? ». Sur
agent-kit, presque chaque ticket touche des fichiers protégés : le run s'arrêtait à chaque fois.
L'humain ne relit rien avant d'avoir une PR, et un run qui attend garde sa place du pool T3. La nuit
du 2026-12-05, trois runs au gate ont bloqué tous les autres.

**Le contrôle humain est le merge, pas l'ouverture de la PR.** C'est le modèle du Copilot cloud
agent (PR en brouillon, l'humain la passe en « prête » et merge) et des boucles AFK de Matt Pocock
(relecture au retour). En `pr.gate: auto`, `ticket-to-pr` ne pose plus aucune question :

- **Le run aboutit et rien n'est à signaler** (`prGateReasons` vide) : PR normale, comme aujourd'hui.
- **Le run aboutit avec des raisons** : PR **en brouillon**. Le corps commence par une section
  `## À regarder` qui liste ces raisons. Le rayon d'impact ne décide plus s'il faut un humain, il
  décide si la PR est prête ou en brouillon.
- **Échec soft du guard** (seuls des fichiers protégés, `just check` vert) : choisir `auto` dans le
  contrat du Projet vaut délégation écrite de la levée. Le run continue avec la levée et ouvre une PR
  en brouillon avec `## Levée de guard` (fichiers et justification). Il pose aussi le label
  `allow-guard-changes`. Un échec dur (règle 1-2) reste un échec.
- **Le run n'aboutit pas** (`/verify` rouge après correction, review encore bloquée après le
  dernier tour, `just check` rouge, mutation rouge) : **pas de PR**. Une PR veut toujours dire
  « code vert et prouvé ». Le run commite l'état courant en commit de sauvegarde et pousse la
  branche. Il commente l'issue avec la raison et le lien `compare/<base>...<branche>`, remplace
  `agent:in-progress` par `agent:failed`, puis s'arrête. Il ne remet jamais `ready-for-agent`, sinon
  le dispatch relancerait le même ticket en boucle.

`pr.gate: human` reste le défaut et ne change pas : un Projet exposé (pro, forge partagée) garde la
validation avant tout effet externe, pousser une branche compris.

Status: accepted

Considered Options:
- **Passer agent-kit en `auto` sans rien changer** : le rayon y est toujours `unknown` (pas de
  `scripts/risk.mjs` à la racine), et presque chaque ticket lève le guard. La question revenait
  donc à chaque run.
- **Ne garder la question que pour les rayons `high`** (données, déploiement, CI, auth) : la nuance
  de Pocock, qui garde ce travail à part. Rejetée : la PR en brouillon et le merge humain suffisent
  pour un Projet en `auto`, et un Projet qui veut plus reste en `human`.
- **Garder les questions mais rendre la place du pool pendant l'attente** : il faudrait refaire la
  concurrence T3 autour de chaque `ask`. Les runs en attente resteraient aussi dans une boîte de
  réception que l'humain ne lit pas.
- **PR en brouillon aussi en cas d'échec** (contre-avis Orchestrator Neon) : rejetée. Le dispatch
  compte toutes les PR `agent/*` ouvertes dans son WIP, brouillons compris, donc chaque PR rouge
  bloquerait une place jusqu'à sa fermeture. La CI tournerait aussi sur du code rouge, et
  « brouillon » mélangerait « à relire » et « cassé ».

Consequences:
- **Le WIP du dispatch compte les PR en brouillon** (ADR 0012 : une PR agent ouverte garde sa place)
  : il faut les merger ou les fermer pour libérer de la place, ce qui est voulu.
- **La CI tourne sur les PR en brouillon**, qui sont vertes par construction. Une branche poussée
  après un échec ne déclenche aucune CI : les workflows `push` ne visent que `main`.
- **`agent:failed` devient posé par le harness** : il était documenté et filtré par `listReady`,
  mais aucun code ne le posait. Pour relancer un ticket en échec, l'humain retire `agent:failed` et
  remet `ready-for-agent`.
- **La règle « seul un rayon `low` s'ouvre sans humain »** de `templates/home/AGENTS.md`,
  `templates/project-base/docs/architecture-contract.md` et du Home devient « seul un rayon `low`
  s'ouvre prête ». Ces textes changent avec le code qui met la règle en œuvre.
- **Agent-kit n'a pas de `scripts/risk.mjs`** à sa racine : ses PR seront toujours en brouillon
  tant que le kit ne calcule pas son propre rayon (suivi à part).
