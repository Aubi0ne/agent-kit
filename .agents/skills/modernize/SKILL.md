---
name: modernize
description: "Remettre à jour une PR ou une branche figée : établit son intention, regarde ce qui a changé sur la base depuis la divergence (au-delà des conflits de lignes), puis rend un verdict MODERNISER, REFAIRE ou FERMER avec preuves. Utiliser quand une PR reste en retard après un redémarrage ou un changement de version, ou quand on demande de rebaser, moderniser ou trancher une PR figée."
---

# /modernize — la PR a une intention, le rebase n'est pas la réponse

Une PR propre à rebaser peut avoir perdu sa raison d'être : tranche l'intention avant de faire
disparaître les conflits.

## Garde-fous

- **Fermer et changer la base sont des décisions humaines** : ne ferme jamais la PR, ne change
  jamais sa base cible sans accord humain explicite, et n'élargis pas le périmètre.
- **Le push est ancré** : après un rebase, pousse uniquement
  `git push --force-with-lease=refs/heads/<branche>:<SHA observé> origin HEAD:<branche>`. Jamais de
  `--force`. Lease refusé : `git fetch`, puis réévalue ; n'écrase pas un travail nouveau.
- **Une relecture humaine arrête le push** : dès qu'une review humaine (hors bot) est soumise ou
  qu'un fil de discussion humain existe, ne pousse pas ; rends le verdict et demande.
- **L'arbre de travail appartient à l'humain** : worktree jetable au SHA observé si l'arbre est sale.
- Pas de commentaire de PR sauf demande explicite ; pas de merge.

## 1. Établir l'intention

Résous la PR : URL, état, base, dépôt et branche de tête, SHA de tête observé, auteur, checks et
état des reviews. Lis titre, corps, issues liées, commits, fils de review et diff complet. Énonce
en une phrase le plus petit objectif cohérent que la PR cherchait à atteindre.

`git fetch origin <base>` et récupère la tête de la PR depuis son dépôt de tête (fork éventuel) ;
note `git merge-base origin/<base> <tête>` pour comparer séparément les changements de la PR et
ceux de la base.

## 2. Regarder ce qui a changé autour

Lis les commits et diffs ajoutés à la base depuis la divergence, puis cherche les PR mergées ou
ouvertes qui ressemblent à un remplacement. Va au-delà des lignes qui se chevauchent :

- le même problème utilisateur est-il déjà résolu ?
- des API, types, schémas, dépendances ou frontières d'architecture ont-ils changé ?
- les deux côtés revendiquent-ils le même comportement ou invariant ?
- le code visé a-t-il été supprimé, déplacé ou simplifié exprès ?
- atterrir la PR restaurerait-il un ancien comportement ou créerait-il deux façons de faire ?
- le bénéfice restant justifie-t-il son coût de maintenance ?

L'âge seul n'est pas une preuve ; l'effort déjà investi n'est pas une raison de garder la PR.

## 3. Rendre le verdict

- **MODERNISER** : l'objectif reste utile et la mise en œuvre garde la bonne forme. Rebase, résous,
  teste, pousse.
- **REFAIRE** : l'objectif reste utile, mais un rebase mécanique garderait la mauvaise mise en
  œuvre. Décris la plus petite réécriture crédible et arrête-toi avant de pousser, sauf demande.
- **FERMER** : la PR est remplacée, obsolète, directionnellement fausse ou ne vaut plus son coût.
  Cite des preuves concrètes et arrête-toi ; ne ferme pas sans accord humain.

Chaque verdict cite les faits observés (fichier, commit, PR, sortie de commande), jamais une
impression. Un conflit qui révèle un désaccord produit ou d'architecture fait réévaluer le verdict.

## 4. Rebaser sans perdre l'intention

Seulement pour MODERNISER, et seulement si le push est permis :

1. Worktree jetable au SHA observé ; rebase sur `origin/<base>` fraîchement récupérée.
2. Résous chaque conflit selon l'intention de la PR et les invariants plus récents de la base.
3. Compare avant/après :
   `git range-diff <merge-base-ancien>..<ancien-SHA> origin/<base>..<nouveau-SHA>`. Vérifie qu'aucun
   comportement voulu n'a disparu et qu'aucun comportement déjà atterri ne revient.
4. Lance les checks ciblés de la zone touchée ; distingue un échec réel d'un échec préexistant ou
   d'infrastructure.
5. Pousse avec le lease ancré ci-dessus. Ne merge pas.

## 5. Rapport en 15 secondes : quatre lignes, dans cet ordre, puis le lien de la PR

- **Verdict** : MODERNISER, REFAIRE ou FERMER, et la raison en une phrase.
- **Autour** : les changements de la base qui comptent, ou « aucun conflit conceptuel ».
- **Reste** : rebase, push et checks faits avec leurs résultats ; sinon ce qui bloque.
- **Prochaine action** : une seule action, celle qui attend un humain ou l'étape suivante.

Sépare les faits observés du jugement ; dis ce qui n'a pas pu être vérifié au lieu de supposer.
