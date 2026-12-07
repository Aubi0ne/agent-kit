# /verify : `just verify` par la machine, verdict typé de l'agent

Amende ADR 0020 (cas « `/verify` rouge après correction »). Dans les runs `ticket-to-pr` v5-v6 du 5
au 7 décembre 2026, le premier `verify` a échoué dans 8 runs sur 14. Sur les 13 verdicts
`passed: false` relevés, **aucun ne signalait un bug**. Il y avait deux causes :

- le vérificateur lançait lui-même `just verify` (plusieurs minutes, cages Docker), son outil
  shell coupait la commande (« signal 15 », « soumission forcée ») et il rendait `false` ;
- il exigeait une preuve live impossible depuis un worktree (vraie PR, run T3 du workflow modifié).

Chaque faux échec lançait `verify-fix`, alors que l'auteur n'avait rien à corriger (environ
8 min), puis un gate et une re-vérification. Il finissait souvent par une question `verify-blocked`,
qui attendait en moyenne 169 min. La correction par le brief (#170) restait de la prose, donc au
troisième étage de l'échelle des garde-fous : l'agent pouvait l'oublier.

Ces deux causes déviaient des pratiques dont le kit s'inspire. Chez Matt Pocock, ce sont les hooks
qui bloquent tant que tout n'est pas vert (*Tips for AI coding with Ralph*, 08/01/2026). Le playbook
`eval` de pstack (Lauren Tan) dit « Grade deterministically first ». pstack distingue aussi une dérive
de la vérification d'un bug du code. L'évaluateur d'Anthropic note critère par critère, il ne rend
pas un booléen (*Harness design for long-running apps*, 24/03/2026).

**Décision.** Le déterministe passe par la machine ; l'agent ne juge que ce que la machine ne peut
pas observer, et son verdict dit pourquoi il échoue.

1. **`core.runVerify`** : le harnais lance `just verify` (s'il existe) avant le vérificateur, avec
   un délai de 45 min, dans `timeout`, qui tue tout le groupe de processus. Le journal complet va dans
   `<dossier de preuve>/verify.log`. La levée du guard n'est jamais transmise (`ALLOW_GUARD_CHANGES`
   est vidé) : la preuve du kit vérifie justement que le guard mord. Rouge : défaut, sans agent. Coupé : preuve incomplète, sans
   agent. Vert : le vérificateur lit le journal et ne relance pas la commande.
2. **Verdict typé** : `pass`, `defect` ou `incomplete`. `defect` exige un artefact non vide qui
   montre le défaut ; sinon, `checkProof` le reclasse `incomplete`. Un `pass` avec un constat
   mécanique, ou avec un AC-n non observé, devient `incomplete`.
3. **`[après merge]`** se marque dans le ticket, sur la ligne du critère. C'est l'auteur du ticket
   qui le pose, pas le vérificateur qui le devine. Si seuls ces critères manquent et que `just verify`
   est vert, la preuve est `pass` : leur rejeu est dans le journal.
4. **`core.verifyRoute`** décide de la suite, en fonction pure et testée :
   - `defect` : une correction par l'auteur, puis l'humain ;
   - `incomplete` : un vérificateur frais une fois, puis la PR, avec la raison « preuve incomplète »
     (en brouillon en `pr.gate: auto`), si `just verify` est vert ou absent ; sinon l'humain.

Une PR veut toujours dire « gate vert et `just verify` vert ». Une preuve incomplète ne l'ouvre
jamais prête, en `pr.gate: human` comme en `auto`, et sa raison figure dans `## À regarder`.

Status: accepted

Considered Options:
- **Garder la correction par le brief (#170)** : rejetée. C'est de la prose, sans canary ni mesure,
  et la section « Budget » du skill poussait même l'agent à soumettre `false` par crainte du délai.
- **Supprimer `verify-blocked` en `pr.gate: auto`** (avis Neon) : non retenue ici. Avec le verdict
  typé, la question ne reste que pour un défaut qui persiste après correction, ou pour un `just verify`
  qui n'aboutit jamais. #153 couvre l'issue d'un run en échec.
- **Lancer le vérificateur agentique une seule fois, après la review** (avis Neon) : reportée. Elle
  sera à mesurer une fois ce changement en place.
- **Ne pas rejouer `just check` dans `just verify`** (tampon `check-ok@<sha>`) : reportée. Le gain est
  d'environ 1 min, et le skill lit `check-tests.log`.

Consequences:
- Les schémas `Proof` et `Checked` changent : `verdict` remplace `passed` en entrée, et `passed`
  devient dérivé. Il faut bumper `ticket-to-pr` (v8) et redémarrer T3 après merge.
- Le skill `verify` du kit et celui du socle rendent le verdict typé. Le gabarit de ticket montre le
  marqueur `[après merge]`.
- Le canary `REAL_FALSE_FAILURES` (`tests/core.test.ts`) rejoue les 13 cas réels : aucun ne doit
  plus partir en correction.
