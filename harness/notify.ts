/**
 * Notifications « ce qui attend un humain » : décision pure, sans dépendance ni import d'adapter.
 *
 * À partir d'un état observé (PR `agent` ouvertes, runs non terminés, questions ouvertes, étapes,
 * versions enregistrées, tickets prêts retenus par le WIP, tickets `inProgress` sans run, issues
 * `agent:failed` ou `ready-for-human`, horloge)
 * et du journal des notifications
 * déjà envoyées, rend la liste des notifications à envoyer (titre, message, lien cliquable, clé de
 * dédoublonnage). L'adapter T3 lit l'état, appelle `computeNotifications`, POSTe sur ntfy et
 * enregistre les clés envoyées.
 *
 * Aucune dépendance, aucun import d'adapter : TypeScript effaçable uniquement.
 */

export interface NotifyPr {
  /** Nom du projet (table `## Projets`), pour rattacher le WIP et dédoublonner entre projets. */
  readonly project: string;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly isDraft: boolean;
  readonly headSha: string;
  /** Raisons de la section `## À regarder` du corps de la PR, déjà extraites. */
  readonly reasons: ReadonlyArray<string>;
}

export interface NotifyProjectState {
  readonly name: string;
  readonly wip: number;
  readonly activeRuns: number;
  readonly openAgentPrs: number;
  /** Tickets prêts qui n'ont pas démarré faute de place (WIP, pool ou plafond machine). */
  readonly retainedReady: number;
}

export interface NotifyStep {
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly detail?: string;
  readonly startedAt?: string;
  readonly endedAt?: string;
}

export interface NotifyRun {
  readonly runId: string;
  readonly workflow: string;
  readonly version: number;
  readonly title: string;
  /** Projet du run quand l'adapter peut le lire (tag, titre en file, étape `resolve`). */
  readonly project?: string;
  /** Référence du ticket du run quand l'adapter peut la lire ; un run couvert la porte pour l'orphelin. */
  readonly ref?: string;
  readonly status: "running" | "paused" | "waiting";
  readonly detail?: string;
  readonly subjectUrl?: string;
  readonly updatedAt: string;
  readonly steps: ReadonlyArray<NotifyStep>;
}

export interface NotifyQuestion {
  readonly runId: string;
  readonly name: string;
  readonly title: string;
  /** Date de création quand la CLI l'expose ; sinon l'adapter recopie `updatedAt` du run. */
  readonly createdAt?: string;
  readonly subjectUrl?: string;
}

/**
 * Ticket portant le label/statut en cours (`tickets.labels.inProgress`) lu par l'adapter sur la
 * forge : sans run non terminée pour sa référence, il devient orphelin au-delà de `ORPHAN_MS`.
 */
export interface NotifyInProgress {
  /** Nom du projet (table `## Projets`). */
  readonly project: string;
  readonly ref: string;
  readonly title?: string;
  readonly url?: string;
  /** Date de pose du label/statut (ISO) ; absente ou illisible = âge inconnu, signalé tout de suite. */
  readonly labeledAt?: string;
}

/** Issue ouverte portant un label qui attend un humain : `agent:failed` ou `ready-for-human` (#373). */
export interface NotifyWaitingHuman {
  /** Nom du projet (table `## Projets`). */
  readonly project: string;
  readonly ref: string;
  readonly title?: string;
  readonly url?: string;
  /** État observé ; distinct pour chaque label afin de dédoublonner séparément. */
  readonly state: "failed" | "ready-for-human";
  /** Label/statut réellement posé (ex. `agent:failed` configuré, `ready-for-human`). */
  readonly label?: string;
  /** Date de dernière pose du label/statut (ISO) ; absente = clé `sans-date`. */
  readonly labeledAt?: string;
}

/**
 * PR ouverte qui ferme une issue sans label `agent:*` (#335) : invisible au suivi automatique
 * (`agent:pr-open` n'est jamais inféré). Le tick alerte seulement, jamais ne rattache.
 */
export interface NotifyUnlinkedPr {
  /** Nom du projet (table `## Projets`). */
  readonly project: string;
  readonly number: number | string;
  readonly title?: string;
  readonly url: string;
  readonly headSha: string;
  /** Date de dernière activité lue sur la PR (ISO) ; absente = clé `sans-date`. */
  readonly updatedAt?: string;
  /** Issues fermées par la PR sans aucun label `agent:*`. */
  readonly issues?: ReadonlyArray<string>;
}

/** Échec d'un tick `dispatch` pour un projet (`report[*].failed`), tel que projeté par l'adapter. */
export interface NotifyDispatchFailure {
  /** Nom du projet (table `## Projets`). */
  readonly project: string;
  /** Raison courte du tick en erreur (ex. `models.json invalide`, `contrat invalide`, `erreur`). */
  readonly reason: string;
  /** Messages d'échec détaillés du tick (`report[*].failed` du projet). */
  readonly failures: ReadonlyArray<string>;
}

/** Pause du dispatch telle que lue par l'adapter (`core.readDispatchPause`). */
export interface NotifyPause {
  /** Raison de la pause (jamais vide). */
  readonly reason: string;
  /** Date de pose (ISO) ; absente ou illisible = âge inconnu, signalé tout de suite. */
  readonly at?: string;
  /** Signaler sans attendre 30 min (disjoncteur). */
  readonly immediate?: boolean;
}

export interface NotifyObserved {
  readonly prs: ReadonlyArray<NotifyPr>;
  readonly projects: ReadonlyArray<NotifyProjectState>;
  readonly runs: ReadonlyArray<NotifyRun>;
  readonly questions: ReadonlyArray<NotifyQuestion>;
  /** Pause du dispatch en cours ; absente quand le dispatch tourne. */
  readonly pause?: NotifyPause;
  /** Tickets en cours lus sur les forges ; absent = détection d'orphelins non alimentée ce tick. */
  readonly inProgress?: ReadonlyArray<NotifyInProgress>;
  /** Issues ouvertes portant `agent:failed` ou `ready-for-human` ; absent = lecture non alimentée. */
  readonly waitingHuman?: ReadonlyArray<NotifyWaitingHuman>;
  /** PR ouvertes fermant une issue sans `agent:*` ; absent = détection non alimentée ce tick. */
  readonly unlinkedPrs?: ReadonlyArray<NotifyUnlinkedPr>;
  /** Échecs du tick `dispatch` qui vient de tourner (`report[*].failed` par projet) ; absent = aucun. */
  readonly dispatchFailures?: ReadonlyArray<NotifyDispatchFailure>;
  /** Entrées `workflow@version` attendues (d'après `versions.json`). */
  readonly known: ReadonlyArray<string>;
  /** Horloge du tick (ISO). */
  readonly now: string;
}

export interface NotifyMessage {
  /** Clé de dédoublonnage, enregistrée après un envoi réussi. */
  readonly key: string;
  /** En-tête ntfy `Title`. */
  readonly title: string;
  /** Corps ntfy. */
  readonly body: string;
  /** En-tête ntfy `Click` quand le sujet porte une URL. */
  readonly url?: string;
  /** En-tête ntfy `Tags` (noms d'emoji, séparés par des virgules à l'envoi). */
  readonly tags: ReadonlyArray<string>;
  /** Priorité ntfy (1=min … 5=max) ; absente = défaut ntfy (3, PR à merger). */
  readonly priority?: number;
}

/** Question ou étape sans activité depuis plus de 2 h : à signaler. */
export const STALE_MS = 2 * 3_600_000;

/** Rappel PR tant que le WIP est plein et retient des tickets prêts : au plus toutes les 24 h. */
export const PR_REMIND_MS = 24 * 3_600_000;

/** Rappel d'un run en pause tant qu'il l'est : au plus toutes les 24 h, sans autre condition. */
export const PAUSED_REMIND_MS = 24 * 3_600_000;

/** Pause du dispatch posée depuis plus de 30 min : elle attend un humain, on le signale. */
export const PAUSE_MS = 30 * 60_000;

/** Ticket en cours sans run depuis ≥10 min : orphelin (#315), alerté une fois par date de pose. */
export const ORPHAN_MS = 10 * 60_000;

/** Priorité ntfy « bloque un humain » : pause du dispatch, run en pause, question ou étape figée. */
export const PRIORITY_HIGH = 4;

/** Priorité ntfy d'infrastructure : run sur une version sortante, à drainer avant déploiement. */
export const PRIORITY_URGENT = 5;

/** Priorité ntfy basse : digest matinal informatif (`Priority: low`). */
export const PRIORITY_LOW = 2;

/** Clé d'une PR : une notification par (projet, PR, SHA de tête). */
export const prKey = (project: string, number: number, headSha: string): string =>
  `pr:${project}:${String(number)}:${headSha}`;

/** Raisons de la section `## À regarder` d'un corps de PR ; `[]` sans section. */
export const parseWatchReasons = (body: string | undefined): Array<string> => {
  if (body === undefined) return [];
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((line) => /^##\s+À regarder\s*$/.test(line.trim()));
  if (start < 0) return [];
  const reasons: Array<string> = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s+/.test(line.trim())) break;
    const match = /^\s*-\s+(.+?)\s*$/.exec(line);
    if (match !== null && (match[1] ?? "").trim() !== "") reasons.push((match[1] ?? "").trim());
  }
  return reasons;
};

/**
 * En-têtes ntfy d'une notification. Un en-tête HTTP n'accepte que des octets : `fetch` lève sur
 * tout caractère au-delà de U+00FF (« — », emoji d'un titre de PR). Un titre non ASCII part donc
 * en mot encodé RFC 2047 (`=?UTF-8?B?…?=`), que ntfy décode.
 */
export const ntfyHeaders = (message: {
  readonly title: string;
  readonly url?: string;
  readonly tags: ReadonlyArray<string>;
  readonly priority?: number;
}): Record<string, string> => {
  const title = message.title.slice(0, 200);
  const ascii = /^[\x20-\x7e]*$/.test(title);
  let binary = "";
  if (!ascii) for (const byte of new TextEncoder().encode(title)) binary += String.fromCharCode(byte);
  return {
    Title: ascii ? title : `=?UTF-8?B?${btoa(binary)}?=`,
    ...(message.url === undefined ? {} : { Click: message.url }),
    Tags: message.tags.join(","),
    ...(message.priority === undefined ? {} : { Priority: String(message.priority) }),
  };
};

const ms = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const wipFullWithRetained = (
  projects: ReadonlyArray<NotifyProjectState>,
  project: string,
): number | undefined => {
  const entry = projects.find((p) => p.name === project);
  if (entry === undefined) return undefined;
  if (entry.wip - entry.activeRuns - entry.openAgentPrs > 0) return undefined;
  return entry.retainedReady > 0 ? entry.retainedReady : undefined;
};

/**
 * Notifications à envoyer, dans un ordre stable (PR, PR non rattachées, pauses, orphelins, issues
 * en attente d'un humain, erreurs de tick dispatch, questions, étapes figées, sortants).
 * Une clé déjà présente dans `sent` n'est rendue à nouveau que pour les rappels 24 h : PR (WIP
 * plein et tickets retenus) et runs en pause (inconditionnel, tant que le run reste en pause) ;
 * tous les autres rappels sont uniques.
 */
export const computeNotifications = (
  observed: NotifyObserved,
  sent: Readonly<Record<string, string>>,
): Array<NotifyMessage> => {
  const nowMs = ms(observed.now);
  if (nowMs === undefined) return [];
  const known = new Set(observed.known);
  const runsById = new Map(observed.runs.map((run) => [run.runId, run]));
  const out: Array<NotifyMessage> = [];

  for (const pr of observed.prs) {
    const key = prKey(pr.project, pr.number, pr.headSha);
    const sentAt = sent[key];
    const sentMs = ms(sentAt);
    if (sentAt !== undefined && sentMs !== undefined) {
      const retained = wipFullWithRetained(observed.projects, pr.project);
      if (retained === undefined || nowMs - sentMs < PR_REMIND_MS) continue;
      out.push({
        key,
        title: `Rappel : PR #${String(pr.number)} attend toujours un humain — ${pr.isDraft ? "brouillon" : "prête"}`,
        body: [
          `PR #${String(pr.number)} « ${pr.title} » (${pr.isDraft ? "brouillon" : "prête"}, SHA ${pr.headSha.slice(0, 12)}).`,
          `${String(retained)} ticket(s) prêt(s) retenu(s) par le WIP.`,
          "Action : merger ou fermer la PR, ou libérer une place.",
        ].join("\n"),
        url: pr.url,
        tags: ["hourglass"],
      });
      continue;
    }
    if (sentAt !== undefined) continue;
    const retained = wipFullWithRetained(observed.projects, pr.project);
    const state = pr.isDraft ? "brouillon" : "prête";
    const lines = [
      `PR #${String(pr.number)} « ${pr.title} » (${state}, SHA ${pr.headSha.slice(0, 12)}) attend un humain.`,
      ...pr.reasons.map((reason) => `- ${reason}`),
      retained === undefined ? "" : `${String(retained)} ticket(s) prêt(s) retenu(s) par le WIP de ${pr.project}.`,
      "Action : merger ou fermer la PR, ou libérer une place.",
    ].filter((line) => line !== "");
    out.push({
      key,
      title: `PR #${String(pr.number)} attend un humain — ${state} — ${pr.title}`,
      body: lines.join("\n"),
      url: pr.url,
      tags: ["hourglass"],
    });
  }

  // PR ouverte qui ferme une issue sans label `agent:*` (#335) : invisible aux suivis, elle
  // attend un geste humain explicite (`just pr-link <pr>`). Alerte seulement : le tick ne
  // rattache et ne modifie jamais rien (comme l'orphelin de #315).
  for (const pr of observed.unlinkedPrs ?? []) {
    const number = String(pr.number);
    const key = `unlinked-pr:${pr.project}:${number}:${pr.headSha}:${pr.updatedAt ?? "sans-date"}`;
    if (sent[key] !== undefined) continue;
    const issues = (pr.issues ?? []).map((issue) => String(issue).trim()).filter((issue) => issue !== "");
    out.push({
      key,
      title: `PR #${number} sans label agent:* — ${pr.project}`,
      body: [
        `PR #${number}${pr.title === undefined || pr.title.trim() === "" ? "" : ` « ${pr.title.trim()} »`} (${pr.project})${issues.length === 0 ? "" : ` ferme ${issues.join(", ")}`} sans label agent:* : elle reste invisible aux suivis automatiques (rework, refresh, after-merge).`,
        `Action : si la boucle doit suivre cette PR, lancer \`just pr-link ${number}\` (geste explicite). Le tick ne rattache ni ne modifie jamais une PR de lui-même.`,
      ].join("\n"),
      url: pr.url,
      tags: ["warning"],
      priority: PRIORITY_HIGH,
    });
  }

  const pause = observed.pause;
  if (pause !== undefined) {
    const key = `pause:${pause.reason}:${pause.at ?? "sans-date"}`;
    if (sent[key] === undefined) {
      const posedMs = ms(pause.at);
      // Sans date lisible, impossible de prouver les 30 min : la sentinelle garde le dispatch fermé
      // (fermé par défaut) et mérite un humain tout de suite.
      if (posedMs === undefined || pause.immediate === true || nowMs - posedMs >= PAUSE_MS) {
        out.push({
          key,
          title: `Dispatch en pause — ${pause.reason}`,
          body: [
            posedMs === undefined
              ? `Dispatch en pause (date inconnue) : ${pause.reason}`
              : `Dispatch en pause depuis le ${pause.at} : ${pause.reason}`,
            "Action : just dispatch-resume (traiter la cause d'abord).",
          ].join("\n"),
          tags: ["pause_button"],
          priority: PRIORITY_HIGH,
        });
      }
    }
  }

  // Ticket en cours sans run non terminé pour sa référence depuis ≥10 min (#315, incident du
  // 2026-12-10) : il est invisible (`listReady` l'écarte, le WIP ne compte que les runs actifs).
  // Alerte seulement : le dispatch ne relance ni ne libère jamais un ticket de lui-même (AC-3).
  // Un run en file, en pause ou arrêté sur une question couvre le ticket — il a sa notification.
  for (const ticket of observed.inProgress ?? []) {
    const key = `orphan:${ticket.project}:${ticket.ref}:${ticket.labeledAt ?? "sans-date"}`;
    if (sent[key] !== undefined) continue;
    const covered = observed.runs.some(
      (run) =>
        run.ref !== undefined &&
        run.ref === ticket.ref &&
        (run.project === undefined || run.project === ticket.project),
    );
    if (covered) continue;
    const labeledMs = ms(ticket.labeledAt);
    // Sans date lisible, impossible de prouver les 10 min : fermé par défaut, comme la pause —
    // la clé `sans-date` borne l'alerte à une fois tant que la date reste inconnue.
    if (labeledMs !== undefined && nowMs - labeledMs < ORPHAN_MS) continue;
    out.push({
      key,
      title: `Ticket orphelin — ${ticket.project} ${ticket.ref} sans run depuis ≥10 min`,
      body: [
        labeledMs === undefined
          ? `Ticket ${ticket.ref}${ticket.title === undefined ? "" : ` « ${ticket.title} »`} (${ticket.project}) en cours (date de pose inconnue), sans run non terminé.`
          : `Ticket ${ticket.ref}${ticket.title === undefined ? "" : ` « ${ticket.title} »`} (${ticket.project}) en cours depuis le ${ticket.labeledAt}, sans run non terminé.`,
        "Action : vérifier les runs (t3 workflow list --json), puis relancer ou libérer le ticket à la main — le dispatch ne merge, ne ferme, ne relance ni ne libère rien de lui-même.",
      ].join("\n"),
      ...(ticket.url === undefined ? {} : { url: ticket.url }),
      tags: ["warning"],
      priority: PRIORITY_HIGH,
    });
  }

  // Issues ouvertes qui attendent un humain (#373) : `agent:failed` et `ready-for-human` ne
  // produisaient aucune notification push. Alerte seule (le dispatch ne remet jamais un ticket en
  // file) ; la clé porte le label et sa date de pose pour re-notifier un nouvel échec.
  for (const issue of observed.waitingHuman ?? []) {
    const key = `waiting:${issue.project}:${issue.ref}:${issue.state}:${issue.labeledAt ?? "sans-date"}`;
    if (sent[key] !== undefined) continue;
    const label = issue.label ?? (issue.state === "failed" ? "agent:failed" : "ready-for-human");
    const subject = `Issue ${issue.ref}${issue.title === undefined || issue.title.trim() === "" ? "" : ` « ${issue.title.trim()} »`} (${issue.project})`;
    out.push({
      key,
      title:
        issue.state === "failed"
          ? `Ticket en échec — ${issue.project} ${issue.ref}`
          : `Ticket à reprendre à la main — ${issue.project} ${issue.ref}`,
      body: [
        `${subject} porte le label \`${label}\`.`,
        ...(issue.labeledAt === undefined ? [] : [`Label posé le ${issue.labeledAt}.`]),
        issue.state === "failed"
          ? "Un run n'a pas abouti : la branche ou le commentaire d'échec est sur l'issue."
          : "Le ticket attend une décision ou une correction humaine.",
        "Action : vérifier l'issue et le run, puis reprendre ou remettre en file à la main — le dispatch n'agit jamais seul.",
      ].join("\n"),
      ...(issue.url === undefined ? {} : { url: issue.url }),
      tags: ["warning"],
      priority: PRIORITY_HIGH,
    });
  }

  // Échec du tick dispatch (#314, AC-2) : le rapport du tick est en erreur pour ce projet (contrat
  // `models.json` ou `harness.json` invalide, erreur de lecture…) — sans cette alerte, des ticks
  // rouges en boucle passaient inaperçus (incident du 2026-12-10). Dédoublonnage par (projet,
  // raison) : une clé par couple, jamais deux alertes pour le même couple au même tick ni aux
  // suivants tant que la clé est au journal.
  const seenDispatchFailures = new Set<string>();
  for (const failure of observed.dispatchFailures ?? []) {
    const reason = failure.reason.trim() === "" ? "erreur de dispatch" : failure.reason;
    const key = `dispatch-error:${failure.project}:${reason}`;
    if (seenDispatchFailures.has(key) || sent[key] !== undefined) continue;
    seenDispatchFailures.add(key);
    out.push({
      key,
      title: `Dispatch en erreur — ${failure.project} : ${reason}`,
      body: [
        `Tick dispatch en erreur pour le projet ${failure.project} (${reason}).`,
        ...failure.failures.map((detail) => `- ${detail}`),
        "Action : corriger la cause ci-dessus, puis vérifier le prochain tick (aucun ticket ne démarre tant que le tick est en erreur pour ce projet).",
      ].join("\n"),
      tags: ["rotating_light"],
      priority: PRIORITY_HIGH,
    });
  }

  // Un run en pause occupe une place du WIP/pool tant qu'il n'est ni repris ni annulé : la
  // notification initiale est rappelée toutes les 24 h (même clé, fenêtre réarmée à l'envoi),
  // sans condition — contrairement au rappel PR, borné au WIP plein avec tickets retenus.
  const pausedDue = (key: string): "initial" | "remind" | undefined => {
    const sentAt = sent[key];
    if (sentAt === undefined) return "initial";
    const sentMs = ms(sentAt);
    return sentMs === undefined || nowMs - sentMs < PAUSED_REMIND_MS ? undefined : "remind";
  };

  for (const run of observed.runs) {
    if (run.status !== "paused") continue;
    // Seule la dernière étape en échec a mis le run en pause : les essais précédents d'une chaîne de
    // reprise (`try` puis `try/again`) ne valent pas une notification de plus.
    const failed = run.steps.filter((step) => step.status === "failed").slice(-1);
    if (failed.length === 0) {
      const key = `paused:${run.runId}`;
      const due = pausedDue(key);
      if (due === undefined) continue;
      const rappel = due === "remind";
      out.push({
        key,
        title: rappel
          ? `Rappel : Run ${run.runId} toujours en pause — ${run.workflow}`
          : `Run ${run.runId} en pause — ${run.workflow}`,
        body: [
          `Run ${run.runId} « ${run.title} » (${run.workflow}@${String(run.version)}) ${rappel ? "toujours " : ""}en pause.`,
          run.detail ? `Détail : ${run.detail}` : "",
          rappel ? "Ce run occupe toujours une place du WIP/pool." : "",
          `Action : t3 workflow resume ${run.runId} ou t3 workflow cancel ${run.runId}.`,
        ]
          .filter((line) => line !== "")
          .join("\n"),
        ...(run.subjectUrl === undefined ? {} : { url: run.subjectUrl }),
        tags: ["rotating_light"],
        priority: PRIORITY_HIGH,
      });
      continue;
    }
    for (const step of failed) {
      const key = `paused:${run.runId}:${step.name}`;
      const due = pausedDue(key);
      if (due === undefined) continue;
      const rappel = due === "remind";
      const detail = step.detail ?? run.detail ?? "";
      out.push({
        key,
        title: rappel
          ? `Rappel : Run ${run.runId} toujours en pause — étape ${step.name} en échec`
          : `Run ${run.runId} en pause — étape ${step.name} en échec`,
        body: [
          `Run ${run.runId} « ${run.title} » (${run.workflow}) ${rappel ? "toujours " : ""}en pause.`,
          `Étape ${step.name} : ${detail}`,
          rappel ? "Ce run occupe toujours une place du WIP/pool." : "",
          `Action : t3 workflow resume ${run.runId} ou t3 workflow cancel ${run.runId}.`,
        ]
          .filter((line) => line !== "")
          .join("\n"),
        ...(run.subjectUrl === undefined ? {} : { url: run.subjectUrl }),
        tags: ["rotating_light"],
        priority: PRIORITY_HIGH,
      });
    }
  }

  for (const question of observed.questions) {
    const key = `question:${question.runId}:${question.name}`;
    if (sent[key] !== undefined) continue;
    const run = runsById.get(question.runId);
    const created = ms(question.createdAt ?? run?.updatedAt);
    if (created === undefined || nowMs - created < STALE_MS) continue;
    const subject = question.subjectUrl ?? run?.subjectUrl;
    out.push({
      key,
      title: `Question ouverte — ${question.title}`,
      body: [
        `Run ${question.runId}${run ? ` « ${run.title} »` : ""} : question « ${question.name} » ouverte depuis plus de 2 h.`,
        `Titre : ${question.title}`,
        `Action : t3 workflow signal --run ${question.runId} --wait ${question.name} '{"choice": "<choix>"}' ou t3 workflow cancel ${question.runId}.`,
      ].join("\n"),
      ...(subject === undefined ? {} : { url: subject }),
      tags: ["question"],
      priority: PRIORITY_HIGH,
    });
  }

  for (const run of observed.runs) {
    if (run.status !== "running") continue;
    for (const step of run.steps) {
      if (step.status !== "running") continue;
      if (step.kind === "ask" || step.kind === "queue") continue;
      const key = `stale:${run.runId}:${step.name}`;
      if (sent[key] !== undefined) continue;
      const started = ms(step.startedAt ?? run.updatedAt);
      if (started === undefined || nowMs - started < STALE_MS) continue;
      out.push({
        key,
        title: `Étape figée — ${run.runId}/${step.name}`,
        body: [
          `Run ${run.runId} « ${run.title} » : étape ${step.name} en cours sans activité depuis plus de 2 h.`,
          `Action : t3 workflow show ${run.runId} --json (puis t3 workflow cancel ${run.runId} si le run est coincé).`,
        ].join("\n"),
        ...(run.subjectUrl === undefined ? {} : { url: run.subjectUrl }),
        tags: ["warning"],
        priority: PRIORITY_HIGH,
      });
    }
  }

  for (const run of observed.runs) {
    const key = `outgoing:${run.runId}`;
    if (sent[key] !== undefined) continue;
    if (known.has(`${run.workflow}@${String(run.version)}`)) continue;
    out.push({
      key,
      title: `Run sortant — ${run.workflow}@${String(run.version)}`,
      body: [
        `Run ${run.runId} « ${run.title} » tourne sur ${run.workflow}@${String(run.version)}, absent de versions.json.`,
        "Action : just drain-workflows, répondre à la question, ou t3 workflow cancel " + run.runId + ".",
      ].join("\n"),
      ...(run.subjectUrl === undefined ? {} : { url: run.subjectUrl }),
      tags: ["package"],
      priority: PRIORITY_URGENT,
    });
  }

  return out;
};
