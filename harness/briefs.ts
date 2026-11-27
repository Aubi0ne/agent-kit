// Briefs des étapes agentiques, indépendants du moteur. Un agent ne voit que son brief et son projet :
// chaque brief est donc autosuffisant et borné (rôle, périmètre, interdits, forme de la sortie).
import { join } from "node:path";
import { KIT_ROOT, agentHome, projectsFile, ticketRelative, type Checked, type Resolved, type RetroFacts, type Tracked, type Worktree } from "./core.ts";

export const STANDARDS = join(KIT_ROOT, "standards/CODING_STANDARDS.md");

const RULES = `Règles non négociables :
- L'AGENTS.md du dépôt prime sur tout le reste.
- Interdits, vérifiés mécaniquement par \`just guard\` : désactiver, isoler ou supprimer un test ; affaiblir une assertion ; ajouter une suppression inline de lint/types ; modifier CI, justfile, scripts/agent-guard.sh ou une config lint/format/types/tests. Ne définis jamais ALLOW_GUARD_CHANGES.
- Avant de rendre la main : \`just guard && just check\` verts, tout commité (Conventional Commits), arbre propre. Ne pousse pas, n'ouvre pas de PR.`;

export const implement = (r: Resolved, wt: Worktree): string => `Tu implémentes UN ticket en TDD, dans le worktree isolé où tu te trouves (branche ${wt.branch}, base ${r.base}).
- TDD (skills \`tdd\` / \`implement\` s'ils sont installés) : test rouge, code minimal, refactor ; teste par l'interface publique.
- Itère vite avec \`just check-changed\` ; garde \`just guard && just check\` pour la fin.
- Reste dans le périmètre du ticket, « Hors périmètre » compris. Mets à jour docs/ARCHITECTURE.md si une frontière ou un invariant change.
${RULES}
Rends : summary (ce qui a changé et pourquoi, 5 lignes max) et prTitle (Conventional Commits, ≤ 72 caractères).

--- TICKET ${ticketRelative(r)} ---
${r.ticket}`;

export const gateFix = (stderr: string): string => `La barrière mécanique a échoué sur ton travail. Voici uniquement son stderr :
<stderr>
${stderr}
</stderr>
Corrige la cause dans le code, jamais en contournant la vérification.
${RULES}
Réponds en une phrase : ce que tu as corrigé.`;

export const verify = (r: Resolved, dir: string): string => `Tu es le vérificateur indépendant d'un changement que tu n'as pas écrit (worktree courant).
Exécute le skill local /verify (.agents/skills/verify/SKILL.md) avec VERIFY_ARTIFACTS_DIR=${dir} (dossier déjà créé).
- N'écris, ne modifie et ne commite rien dans le worktree : il serait restauré et ta preuve invalidée.
- Couvre chaque critère d'acceptation (AC-n) et la section « Preuve /verify attendue » du ticket.
- passed = true seulement si tout est observé ; proofSummary = ce que tu as observé (commandes, codes, sorties clés), pas ce qui était attendu ; artifacts = chemins absolus des preuves écrites dans ${dir}.

--- TICKET ---
${r.ticket}`;

export const verifyFix = (v: Checked): string => `La vérification comportementale (/verify) a échoué sur ${v.sha.slice(0, 8)}.
Observé : ${v.proofSummary}
${v.problems.length > 0 ? `Constats mécaniques : ${v.problems.join(" ; ")}\n` : ""}Corrige le comportement (test de régression d'abord).
${RULES}
Réponds en une phrase : ce que tu as corrigé.`;

export const review = (r: Resolved, round: number, range: string, ledger: ReadonlyArray<Tracked>, authorNote: string): string =>
  `Tu es reviewer, en contexte vierge, d'un changement que tu n'as pas écrit. Lecture seule : n'écris, ne modifie et ne commite rien.
Périmètre : \`git diff ${range}\`${round > 1 ? " — uniquement le NOUVEAU diff (corrections depuis la review précédente)" : ""}.
Deux axes, deux listes :
- standardsIssues : violation d'une règle citée dans \`rule\` — STD-xxx de ${STANDARDS}, règle de l'AGENTS.md local (AGENTS.md#…) ou invariant INV-xx de docs/ARCHITECTURE.md. Aucune règle citable ⇒ aucun finding.
- specIssues : écart au ticket ci-dessous (critère AC-n non satisfait, hors périmètre). Cite l'AC dans \`rule\`.
Chaque finding : id, severity (blocker | warning | nit), bugClass, file, line (dans le nouveau code), rule, summary (problème + correction attendue, 2 phrases) — définitions dans ${STANDARDS}.
Vérifie chaque finding dans le code avant de le rendre ; 3 findings vrais valent mieux que 10 plausibles.
${
  round === 1
    ? "resolvedIds : []."
    : `Findings déjà émis (previousFindings) — n'en répète AUCUN, même reformulé :
${JSON.stringify(ledger, null, 2)}
Note de l'auteur sur ses corrections : ${authorNote}
resolvedIds : ids des blockers ouverts ci-dessus que ce nouveau diff corrige réellement (vérifie-le). Les listes ne contiennent que des problèmes NOUVEAUX introduits par ce diff.`
}

--- TICKET ---
${r.ticket}`;

export const reviewFix = (blockers: ReadonlyArray<Tracked>): string => `La review a laissé ces blockers ouverts :
${JSON.stringify(blockers, null, 2)}
Corrige chacun (test d'abord si c'est un comportement), sans rien changer d'autre. Si un finding te semble faux, ne le contourne pas : dis pourquoi dans ta réponse, le reviewer suivant tranchera.
${RULES}
Réponds : pour chaque id, corrigé (comment) ou contesté (pourquoi).`;

export const analyse = (facts: RetroFacts, maxProposals: number, home?: string): string => {
  const table = projectsFile(agentHome(home));
  return `Tu es l'analyste de la rétro hebdomadaire. Lecture seule : n'écris, ne modifie et ne commite AUCUN fichier, dans aucun dépôt.
Faits de la semaine (PRs mergées, reviews, commentaires inline, findings de ticket-to-pr avec bugClass) : ${facts.file}
Projets et chemins : table « ## Projets » de ${table} (chemins relatifs au Home Repo). Standards : ${STANDARDS}.

Cherche les problèmes RÉCURRENTS (≥ 2 occurrences, ou 1 blocker sécurité/données) et propose au plus ${maxProposals} durcissements concrets, du plus mécanique au moins mécanique :
1. lint : une règle d'un linter DÉJÀ présent dans le projet qui rend le problème impossible (clé de config exacte) ; jamais installer un nouveau linter ;
2. guard : un motif ou un fichier protégé de plus dans scripts/agent-guard.sh du projet ;
3. verify : une étape ou un critère d'échec de plus dans .agents/skills/verify/SKILL.md du projet ;
4. standards : une règle STD-xxx nouvelle ou précisée (jamais pour ce qu'un outil peut vérifier).
Lis les fichiers visés avant de proposer ; \`change\` doit être applicable tel quel ; \`evidence\` cite les URLs ou ids de findings. Rien de récurrent ⇒ proposals : [].`;
};
