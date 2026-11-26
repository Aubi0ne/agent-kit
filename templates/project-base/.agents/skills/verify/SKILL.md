---
name: verify
description: Prouve qu'un changement marche en conditions réelles — démarre l'app/service, joue le scénario utilisateur de bout en bout, produit des artefacts vérifiables. Utiliser après `just guard && just check`, avant toute review ou PR, et quand un workflow demande /verify.
---

# /verify — preuve comportementale

Les tests prouvent le code ; ce skill prouve le **comportement**. Un résultat sans artefact
vérifiable est un échec.

## Entrées
- Le ticket (critères d'acceptation + section « Preuve /verify attendue »).
- `VERIFY_ARTIFACTS_DIR` : dossier des preuves, **hors du dépôt** (défaut `/tmp/verify`).
  N'écris rien dans le worktree : un arbre sale fait échouer le workflow.

## 1. Démarrer
[TODO: CUSTOMIZE] Commande exacte, port, variables d'env, données de démo, signal de disponibilité.
Logs du service dans `$VERIFY_ARTIFACTS_DIR/`, démarrage en arrière-plan, attente active du signal (jamais un `sleep` fixe).

## 2. Jouer le scénario réel
[TODO: CUSTOMIZE] Le parcours utilisateur, par l'interface publique (HTTP, CLI, UI pilotée
par navigateur) — jamais en appelant le code interne. Couvrir chaque critère d'acceptation du ticket.

## 3. Preuve attendue
[TODO: CUSTOMIZE] Liste des artefacts, ex. :
- `$VERIFY_ARTIFACTS_DIR/scenario.log` : commandes jouées + réponses (codes, corps tronqués) ;
- captures `<écran>-<thème>.png` pour toute UI touchée.

## 4. Critères d'échec (n'importe lequel suffit)
- L'app ne démarre pas, ou un critère d'acceptation n'est pas observé.
- Erreur ou stack trace dans les logs pendant le scénario.
- Un artefact listé au §3 manque ou est vide.
- [TODO: CUSTOMIZE] critères propres au projet (perf, a11y…).

## 5. Arrêter et rendre compte
Arrêter tout ce qui a été démarré. Rendre :
`{ passed: boolean, proofSummary: string, artifacts: string[] }` — `proofSummary` cite ce qui a
été observé (pas ce qui était attendu) ; `artifacts` = chemins absolus existants.
