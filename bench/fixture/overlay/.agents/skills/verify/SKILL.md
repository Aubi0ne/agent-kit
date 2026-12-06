---
name: verify
description: Prouve qu'un changement de minishop marche en conditions réelles — sert la page statique, joue le parcours du panier par son interface publique, produit des artefacts vérifiables. Utiliser après `just guard && just check`, avant toute review ou PR, et quand un workflow demande /verify.
---

# /verify — preuve comportementale

Les tests prouvent le code ; ce skill prouve le **comportement**. Un résultat sans artefact
vérifiable est un échec.

## Entrées
- Le ticket (critères d'acceptation + section « Preuve /verify attendue »).
- `VERIFY_ARTIFACTS_DIR` : dossier des preuves, **hors du dépôt** (défaut `/tmp/verify`).
  N'écris rien dans le worktree : un arbre sale fait échouer le workflow.

## 0. Plan boîte noire (avant toute sonde)
Lire **uniquement** le ticket, `docs/features/` et ce skill — pas `src/`, pas `git diff` : on prouve
ce que l'utilisateur observe, pas ce que le code dit faire. Écrire `$VERIFY_ARTIFACTS_DIR/plan.md` :
pour chaque critère `AC-n` (identifiant cité), le cas nominal, au moins un cas limite ou d'erreur, et
comment l'observer depuis l'extérieur. Le harnais refuse une preuve sans `plan.md` couvrant chaque
`AC-n` du ticket.

## 1. Démarrer
Servir la page statique, sans dépendance :

```sh
python3 -m http.server 4173 --bind 127.0.0.1 --directory web >"$VERIFY_ARTIFACTS_DIR/server.log" 2>&1 &
```

Attendre le signal de disponibilité (`curl --retry 20 --retry-connrefused --retry-delay 1 -fsS
http://127.0.0.1:4173/`), jamais un `sleep` fixe. Le log du serveur reste dans les artefacts.
Pour un changement de la librairie, le parcours public se joue depuis `src/cart.ts` (exports
`addItem`, `subtotalCents`, `totalCents`) avec un script Node jetable écrit dans
`$VERIFY_ARTIFACTS_DIR/`, jamais dans le dépôt.

## 2. Jouer le scénario réel
1. `curl -fsS http://127.0.0.1:4173/` : la page contient les trois produits (thé, café, chocolat)
   et le total initial `0,00 €`.
2. Panier : ajouter deux thés (4,50 € l'unité) donne un sous-total de 900 centimes ; un coupon de
   10 % donne un total de 810 centimes. Vérifier aussi un cas limite du ticket (coupon 0, panier
   vide, quantité multiple).
3. Si le ticket touche l'UI, piloter les boutons « Ajouter » dans un navigateur et vérifier le total
   affiché au format français (`4,50 €`).

## 3. Preuve attendue
- `$VERIFY_ARTIFACTS_DIR/plan.md` : un cas par `AC-n`.
- `$VERIFY_ARTIFACTS_DIR/scenario.log` : commandes jouées + réponses (codes HTTP, extraits).
- `$VERIFY_ARTIFACTS_DIR/server.log` : log du serveur statique.
- Captures `<écran>-<thème>.png` pour toute UI touchée.

## 4. Critères d'échec (n'importe lequel suffit)
- Le serveur ne démarre pas, ou un critère d'acceptation n'est pas observé.
- Erreur ou stack trace dans les logs pendant le scénario.
- Un artefact listé au §3 manque ou est vide, ou `plan.md` ne couvre pas chaque `AC-n`.
- Le total affiché n'est pas au format français attendu, ou une dépendance nouvelle apparaît.

## 5. Arrêter et rendre compte
Arrêter le serveur. Rendre :
`{ passed: boolean, proofSummary: string, artifacts: string[] }` — `proofSummary` cite ce qui a
été observé (pas ce qui était attendu) ; `artifacts` = chemins absolus existants, `plan.md` compris.
