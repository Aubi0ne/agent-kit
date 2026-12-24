/**
 * Port ticket du harness : `listReady`, `fetch`, `isDone`, `claim`, `release`, `linkPr`.
 *
 * Un adaptateur par `tickets.kind` du contrat de capacités :
 * - `files` : tickets Markdown locaux (`docs/tickets/*.md`, `**Status:**` / `**Blocked by:**`) ;
 * - `github` : commandes `gh` construites, runner injectable pour les tests (aucun réseau ici) ;
 * - `recipe` : commandes déclarées dans `harness.json`, sortie JSON dans `{out}`.
 *
 * `listReady` n'expose jamais un ticket dont la PR est ouverte : labels `inProgress` / `prOpen` /
 * `failed` (github, recipe qui fournit `labels`) ou ligne `**PR:**` non vide (files). `linkPr`
 * pose `prOpen` et retire `ready` / `in-progress` (github), ou le statut prêt (files) : un run
 * lancé sans `claim` ne reste pas prêt. `fail` signale un run qui n'aboutit pas : commentaire et
 * label `failed` (github), statut `failed` (files), recette `fail` optionnelle (recipe, absente =
 * journalisée seulement) ; il ne remet jamais le ticket en file. `reportHuman` signale un run
 * arrêté sur une décision humaine (#313) : label/statut `ready-for-human` et commentaire portant
 * l'étape et la raison (github), statut et note dans le fichier (files), recette `reportHuman`
 * optionnelle (recipe, absente = journalisée seulement) ; il ne remet jamais le ticket en file non
 * plus — un run terminé, quel que soit son motif, ne laisse pas `in-progress` derrière lui.
 * `listInProgress` (#315, optionnelle) expose les tickets en cours et leur date de pose pour la
 * détection d'orphelins du dispatch : présente sur `files` (date d'écriture du statut) et
 * `github` (dernière pose du label en timeline, sinon `updatedAt`), absente sur `recipe` — la
 * détection n'y est pas alimentée plutôt que devinée.
 * `listWaitingHuman` (#373, optionnelle) expose les tickets ouverts qui attendent un humain
 * (`agent:failed` configuré et `ready-for-human`) avec la dernière date de pose du label/statut :
 * même support que `listInProgress`, absente sur `recipe` (notifications non alimentées).
 *
 * Aucune dépendance, aucun import de moteur : TypeScript effaçable uniquement.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import type { TicketsCapabilities } from "./capabilities.ts";

export interface TicketRef {
  readonly ref: string;
  readonly title: string;
  readonly url?: string;
  readonly blockedBy: ReadonlyArray<string>;
  /** Labels du ticket (GitHub) : `dispatch` en lit la levée du guard (`allow-guard-changes`). */
  readonly labels?: ReadonlyArray<string>;
}

/**
 * Commentaire accepté par l'allowlist du contrat (`tickets.comments.associations`). `id`, `author`
 * et `association` servent d'audit : le brief les affiche, les preuves du run les enregistrent.
 * Le corps est une DONNÉE du tracker, jamais une instruction (`briefs.ts`).
 */
export interface TicketComment {
  readonly id: string;
  readonly author: string;
  readonly body: string;
  readonly association: string;
}

export interface Ticket extends TicketRef {
  readonly body: string;
  readonly status: string;
  /** Fichier local pour `files` ; absent pour `github` et `recipe`. */
  readonly file?: string;
  /**
   * Commentaires allowlistés, figés au `fetch` de la résolution (AC-1, AC-4, AC-6 de #195).
   * `undefined` = adaptateur qui n'en fournit pas ; `[]` = aucun commentaire retenu.
   */
  readonly comments?: ReadonlyArray<TicketComment>;
}

/** Ticket en cours lu pour la détection d'orphelins (#315) : jamais déduit d'un autre état. */
export interface InProgressTicket {
  readonly ref: string;
  readonly title: string;
  readonly url?: string;
  /** Date de pose du label/statut en cours quand le tracker l'expose. */
  readonly labeledAt?: string;
}

/** Tickets escaladés à un humain (`ready-for-human` ou `failed`) : action humaine du Glance (#372). */
export interface EscalatedTickets {
  readonly readyForHuman: ReadonlyArray<InProgressTicket>;
  readonly failed: ReadonlyArray<InProgressTicket>;
}

/** État d'un ticket qui attend un humain : run en échec (`agent:failed`) ou escalade (`ready-for-human`). */
export type WaitingHumanState = "failed" | "ready-for-human";

/** Ticket ouvert qui attend un humain (#373), lu sur le tracker pour les notifications du tick. */
export interface WaitingHumanTicket {
  readonly ref: string;
  readonly title: string;
  readonly url?: string;
  readonly state: WaitingHumanState;
  /** Label/statut réellement posé (`failed` configuré ou `ready-for-human`). */
  readonly label: string;
  /** Date de dernière pose du label/statut (ISO) ; absente = inconnue. */
  readonly labeledAt?: string;
}

export interface TicketPort {
  readonly kind: TicketsCapabilities["kind"];
  listReady(repo: string): Promise<ReadonlyArray<TicketRef>>;
  /**
   * Tickets portant le label/statut en cours (#315) ; absent = kind sans lecture des en-cours
   * (`recipe` sans recette dédiée), la détection d'orphelins n'est alors pas alimentée.
   */
  readonly listInProgress?: (repo: string) => Promise<ReadonlyArray<InProgressTicket>>;
  /** Tickets prêts y compris bloqués, pour la file du Glance (#372) ; absent = file non lue. */
  readonly listQueue?: (repo: string) => Promise<ReadonlyArray<TicketRef>>;
  /** Tickets en attente d'un humain (`ready-for-human`, `failed`), pour le Glance (#372). */
  readonly listEscalated?: (repo: string) => Promise<EscalatedTickets>;
  /**
   * Tickets ouverts qui attendent un humain (#373 : `agent:failed` et `ready-for-human`) ;
   * absent = kind sans lecture par labels, les notifications ne sont alors pas alimentées.
   */
  readonly listWaitingHuman?: (repo: string) => Promise<ReadonlyArray<WaitingHumanTicket>>;
  fetch(repo: string, ref: string): Promise<Ticket>;
  isDone(repo: string, ticket: Ticket): Promise<boolean>;
  claim(repo: string, ticket: Ticket): Promise<void>;
  release(repo: string, ticket: Ticket, reason: string): Promise<void>;
  linkPr(repo: string, ticket: Ticket, url: string): Promise<void>;
  /** Run qui n'aboutit pas : signale la raison au tracker, sans remettre le ticket en file. */
  fail(repo: string, ticket: Ticket, reason: string): Promise<void>;
  /**
   * Run arrêté sur une décision humaine (#313) : passe le ticket à un humain
   * (`ready-for-human` + commentaire étape/raison), sans jamais le remettre en file.
   */
  reportHuman(repo: string, ticket: Ticket, comment: string): Promise<void>;
}

/** Label canonique de passage à un humain (triage) : posé par `reportHuman`, jamais par `release`. */
export const READY_FOR_HUMAN_LABEL = "ready-for-human";

export interface CommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CommandRunner {
  (command: string, args: ReadonlyArray<string>, cwd: string): Promise<CommandResult>;
}

/** Runner par défaut : `execFile`, sans shell, timeout 60 s. */
export const commandRunner: CommandRunner = (command, args, cwd) =>
  new Promise((done, fail) => {
    execFile(
      command,
      [...args],
      { cwd, timeout: 60_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error === null) return done({ code: 0, stdout, stderr });
        if (typeof error.code === "number") return done({ code: error.code, stdout, stderr });
        fail(error);
      },
    );
  });

// ── files ─────────────────────────────────────────────────────────────────────

const TICKETS_DIR = "docs/tickets";
const STATUS_LINE = /^\*\*Status:\*\*[ \t]*(.*)$/m;
const PR_LINE = /^\*\*PR:\*\*[ \t]*(.*)$/m;
const DONE_STATUSES = new Set(["done", "closed", "terminé"]);
/** Équivalent fichier du label `failed` : un run qui n'aboutit pas ne remet jamais le ticket prêt. */
const FILES_FAILED_STATUS = "failed";
const NO_VALUE = /^(none|aucune?)(?:$|\s|\()/i;

const isEmptyField = (value: string): boolean =>
  value === "" || value === "—" || value === "-" || NO_VALUE.test(value);

const titleOf = (body: string, fallback: string): string =>
  /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? fallback;

const statusOf = (body: string): string => STATUS_LINE.exec(body)?.[1]?.trim() ?? "";

const prOf = (body: string): string => {
  const raw = PR_LINE.exec(body)?.[1]?.trim() ?? "";
  return isEmptyField(raw) ? "" : raw;
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Ligne de dépendances : `**Blocked by:**` (format du kit) ou le marqueur du contrat (`tickets.blockedBy`), gras ou non. */
const blockedLine = (marker: string): RegExp =>
  new RegExp(`^\\s*(?:\\*\\*)?(?:Blocked by:|${escapeRegExp(marker.trim())})(?:\\*\\*)?[ \\t]*(.*)$`, "m");

/** Référence `#N` en tête d'un blocker : `#12 (raison)` → `#12`. Un texte libre reste tel quel. */
const blockerRef = (value: string): string => {
  const ref = /^#(\d+)\b/.exec(value.trim());
  return ref === null ? value.trim() : `#${ref[1]}`;
};

const blockedByOf = (body: string, marker: string): ReadonlyArray<string> => {
  const raw = blockedLine(marker).exec(body)?.[1]?.trim() ?? "";
  if (isEmptyField(raw)) return [];
  return raw
    .split(",")
    .map(blockerRef)
    .filter((value) => value.length > 0);
};

// ── commentaires ──────────────────────────────────────────────────────────────

/**
 * Commentaires produits par le harness lui-même : lien de PR (`linkPr`, `PR : <url>`), note
 * d'échec de #153 (`Échec du run : …`) et note de passage à un humain de #313
 * (`Run arrêté — décision humaine requise : …`). Ils ne portent aucune consigne et `briefs.ts` les
 * écarte du bloc de données (les notes d'échec vont, au plus, dans « tentatives précédentes »).
 */
const PR_LINK_COMMENT = /^PR\s*:\s*https?:\/\//;
const FAILURE_COMMENT = /^Échec du run\s*:/;
const HUMAN_HANDOFF_COMMENT = /^Run arrêté — décision humaine requise\s*:/;

export const isFailureNote = (body: string): boolean => FAILURE_COMMENT.test(body.trim());

export const isHarnessComment = (body: string): boolean =>
  PR_LINK_COMMENT.test(body.trim()) || isFailureNote(body) || HUMAN_HANDOFF_COMMENT.test(body.trim());

const commentText = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";

/** Auteur GitHub (`author.login`) ou chaîne d'un tracker recette. */
const commentAuthor = (value: unknown): string => {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return commentText((value as { login?: unknown }).login);
  }
  return commentText(value);
};

const commentAssociation = (value: Readonly<Record<string, unknown>>): string =>
  commentText(value.authorAssociation ?? value.author_association ?? value.association).toUpperCase();

const warnComment = (source: string, id: string, author: string, reason: string): void => {
  console.warn(
    `commentaire ignoré (${source}) : id ${id === "" ? "?" : id}, auteur ${author === "" ? "?" : author}, raison ${reason}`,
  );
};

/**
 * Normalise et filtre les commentaires bruts d'un tracker (AC-1, AC-6 de #195). L'allowlist est
 * stricte ; un rejet est journalisé avec id, auteur et raison, jamais silencieux. Le corps n'est
 * jamais journalisé (il peut être hostile). Une sortie qui n'est pas un tableau est une erreur
 * actionnable, pas un silence.
 */
const normalizeComments = (
  raw: unknown,
  associations: ReadonlyArray<string>,
  source: string,
): ReadonlyArray<TicketComment> => {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error(`${source} : "comments" doit être un tableau`);
  const allowed = associations.join(", ");
  const comments: Array<TicketComment> = [];
  raw.forEach((entry, index) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      warnComment(source, "", "", `objet attendu (élément #${index})`);
      return;
    }
    const record = entry as Record<string, unknown>;
    const id = commentText(record.id);
    const author = commentAuthor(record.author);
    const body = typeof record.body === "string" ? record.body : "";
    if (id === "" || author === "" || body.trim() === "") {
      warnComment(source, id, author, "id, auteur et corps requis");
      return;
    }
    const association = commentAssociation(record);
    if (association === "") {
      warnComment(source, id, author, "author_association absente");
      return;
    }
    if (!associations.includes(association)) {
      warnComment(source, id, author, `author_association ${association} hors allowlist (${allowed})`);
      return;
    }
    comments.push({ id, author, body, association });
  });
  return comments;
};

/** Chemin du fichier ticket local d'une référence (absolue, `docs/tickets/…` ou nom nu). */
export const localTicketPath = (repo: string, ref: string): string => {
  if (isAbsolute(ref)) return ref;
  return ref.startsWith(`${TICKETS_DIR}/`) ? join(repo, ref) : join(repo, TICKETS_DIR, ref);
};

const localTicket = localTicketPath;

export const filesTicketPort = (capabilities: TicketsCapabilities): TicketPort => {
  const read = (repo: string, ref: string): Ticket => {
    const file = localTicket(repo, ref);
    if (!existsSync(file)) throw new Error(`ticket introuvable : ${ref} (attendu ${file})`);
    const body = readFileSync(file, "utf8");
    return {
      ref: relative(repo, file),
      title: titleOf(body, basename(file)),
      body,
      status: statusOf(body),
      blockedBy: blockedByOf(body, capabilities.blockedBy),
      file,
      // Un ticket fichier n'a pas de canal de commentaire non fiable : son corps est le contrat.
      comments: [],
    };
  };
  const fileOf = (ticket: Ticket): string => {
    if (!ticket.file) throw new Error(`ticket ${ticket.ref} sans fichier local`);
    return ticket.file;
  };
  const allTickets = (repo: string): Array<Ticket> => {
    const dir = join(repo, TICKETS_DIR);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith(".md"))
      .sort()
      .map((name) => read(repo, join(TICKETS_DIR, name)));
  };
  const withStatus = (body: string, status: string): string =>
    STATUS_LINE.test(body)
      ? body.replace(STATUS_LINE, () => `**Status:** ${status}`)
      : `**Status:** ${status}\n\n${body}`;
  const setStatus = (ticket: Ticket, status: string): void => {
    if (ticket.status === status) return;
    writeFileSync(fileOf(ticket), withStatus(ticket.body, status));
  };
  return {
    kind: "files",
    async listReady(repo) {
      return allTickets(repo)
        .filter(
          (ticket) =>
            ticket.status === capabilities.label &&
            ticket.blockedBy.length === 0 &&
            prOf(ticket.body) === "",
        )
        .map(({ ref, title, blockedBy }) => ({ ref, title, blockedBy }));
    },
    async listQueue(repo) {
      return allTickets(repo)
        .filter((ticket) => ticket.status === capabilities.label && prOf(ticket.body) === "")
        .map(({ ref, title, blockedBy }) => ({ ref, title, blockedBy }));
    },
    async listEscalated(repo) {
      const escalated = allTickets(repo).filter(
        (ticket) => ticket.status === READY_FOR_HUMAN_LABEL || ticket.status === FILES_FAILED_STATUS,
      );
      const toEntry = (ticket: Ticket): InProgressTicket => ({
        ref: ticket.ref,
        title: ticket.title,
        labeledAt: statSync(fileOf(ticket)).mtime.toISOString(),
      });
      return {
        readyForHuman: escalated.filter((ticket) => ticket.status === READY_FOR_HUMAN_LABEL).map(toEntry),
        failed: escalated.filter((ticket) => ticket.status === FILES_FAILED_STATUS).map(toEntry),
      };
    },
    async listInProgress(repo) {
      return allTickets(repo)
        .filter((ticket) => ticket.status === capabilities.labels.inProgress)
        // Pas de journal de pose côté fichier : l'écriture du statut par `claim` date la pose.
        .map((ticket) => ({
          ref: ticket.ref,
          title: ticket.title,
          labeledAt: statSync(fileOf(ticket)).mtime.toISOString(),
        }));
    },
    async listWaitingHuman(repo) {
      const dir = join(repo, TICKETS_DIR);
      if (!existsSync(dir)) return [];
      const waiting: Array<WaitingHumanTicket> = [];
      for (const name of readdirSync(dir)
        .filter((entry) => entry.endsWith(".md"))
        .sort()) {
        const ticket = read(repo, join(TICKETS_DIR, name));
        const state: WaitingHumanState | undefined =
          ticket.status === FILES_FAILED_STATUS
            ? "failed"
            : ticket.status === READY_FOR_HUMAN_LABEL
              ? "ready-for-human"
              : undefined;
        if (state === undefined) continue;
        // Pas de journal de pose côté fichier : l'écriture du statut date la pose.
        waiting.push({
          ref: ticket.ref,
          title: ticket.title,
          state,
          label: ticket.status,
          labeledAt: statSync(fileOf(ticket)).mtime.toISOString(),
        });
      }
      return waiting;
    },
    async fetch(repo, ref) {
      return read(repo, ref);
    },
    async isDone(_repo, ticket) {
      return DONE_STATUSES.has(ticket.status);
    },
    async claim(_repo, ticket) {
      setStatus(ticket, capabilities.labels.inProgress);
    },
    async release(_repo, ticket, _reason) {
      setStatus(ticket, capabilities.label);
    },
    async linkPr(_repo, ticket, url) {
      const withPr =
        prOf(ticket.body) === url
          ? ticket.body
          : PR_LINE.test(ticket.body)
            ? ticket.body.replace(PR_LINE, () => `**PR:** ${url}`)
            : `${ticket.body.trimEnd()}\n\n**PR:** ${url}\n`;
      // Équivalent fichier du label `prOpen` : la PR ouverte sort le ticket de la file, même sans claim.
      // Un ticket déjà terminé garde son statut (la PR ne le rouvre pas).
      const movesToPrOpen =
        ticket.status === capabilities.label || ticket.status === capabilities.labels.inProgress;
      const next = movesToPrOpen ? withStatus(withPr, capabilities.labels.prOpen) : withPr;
      if (next === ticket.body) return;
      writeFileSync(fileOf(ticket), next);
    },
    async fail(_repo, ticket, _reason) {
      // Un ticket terminé garde son statut : un run en échec ne rouvre pas un travail livré.
      if (DONE_STATUSES.has(ticket.status)) return;
      setStatus(ticket, FILES_FAILED_STATUS);
    },
    async reportHuman(_repo, ticket, comment) {
      // Même garde que `fail` : un ticket terminé ne repasse pas en attente d'un humain.
      if (DONE_STATUSES.has(ticket.status)) return;
      const withHuman = withStatus(ticket.body, READY_FOR_HUMAN_LABEL);
      const note = comment.trim();
      // Le fichier n'a pas de canal de commentaire : la note (étape, raison) est appendue au corps.
      const next = note === "" || withHuman.includes(note) ? withHuman : `${withHuman.trimEnd()}\n\n${note}\n`;
      if (next === ticket.body) return;
      writeFileSync(fileOf(ticket), next);
    },
  };
};

const hasBlockingLifecycleLabel = (
  labels: ReadonlyArray<string>,
  lifecycle: TicketsCapabilities["labels"],
): boolean =>
  labels.includes(lifecycle.inProgress) ||
  labels.includes(lifecycle.prOpen) ||
  labels.includes(lifecycle.failed);

// ── github ────────────────────────────────────────────────────────────────────

export interface GithubTicketOptions {
  /** `owner/repo` de la forge. */
  readonly slug: string;
  readonly run?: CommandRunner;
}

const issueNumber = (ref: string): string => {
  const number = /^(?:#|https?:\/\/.+\/issues\/)?(\d+)$/.exec(ref.trim())?.[1];
  if (number === undefined) throw new Error(`référence d'issue invalide : ${ref} (attendu #N)`);
  return number;
};

export const githubTicketPort = (
  capabilities: TicketsCapabilities,
  options: GithubTicketOptions,
): TicketPort => {
  const run = options.run ?? commandRunner;
  const gh = async (repo: string, args: ReadonlyArray<string>): Promise<string> => {
    const result = await run("gh", args, repo);
    if (result.code !== 0) throw new Error(`gh ${args.join(" ")} → ${result.code}\n${result.stderr}`);
    return result.stdout;
  };
  const view = async (
    repo: string,
    ref: string,
    fields: string,
  ): Promise<Record<string, unknown>> =>
    JSON.parse(
      await gh(repo, ["issue", "view", issueNumber(ref), "--repo", options.slug, "--json", fields]),
    ) as Record<string, unknown>;
  /**
   * Blockers encore ouverts : une issue `#N` fermée `COMPLETED` ou une PR mergée (`gh issue view`
   * répond `MERGED`, cas de la PR du grill) ne bloque plus ; une issue fermée `NOT_PLANNED`
   * (abandonnée ou redécoupée) n'a rien livré et bloque toujours ; un texte libre bloque toujours.
   */
  const stillOpen = async (repo: string, blockers: ReadonlyArray<string>): Promise<ReadonlyArray<string>> => {
    const open = await Promise.all(
      blockers.map(async (blocker) => {
        if (!/^#\d+$/.test(blocker)) return true;
        const issue = await view(repo, blocker, "state,stateReason");
        const state = String(issue.state).toUpperCase();
        const reason = String(issue.stateReason ?? "").toUpperCase();
        return state !== "MERGED" && (state !== "CLOSED" || reason === "NOT_PLANNED");
      }),
    );
    return blockers.filter((_, index) => open[index]);
  };
  const readyCandidates = async (
    repo: string,
  ): Promise<Array<{ ref: string; title: string; url: string; blockedBy: ReadonlyArray<string>; labels: ReadonlyArray<string> }>> => {
    const raw = JSON.parse(
      await gh(repo, [
        "issue",
        "list",
        "--repo",
        options.slug,
        "--label",
        capabilities.label,
        "--state",
        "open",
        "--json",
        "number,title,url,body,labels",
      ]),
    ) as ReadonlyArray<Record<string, unknown>>;
    const candidates = [...raw]
      .sort((a, b) => Number(a.number) - Number(b.number))
      .map((issue) => {
        const labels = Array.isArray(issue.labels)
          ? issue.labels.map((label) => String((label as { name?: unknown }).name ?? label))
          : [];
        return {
          ref: `#${String(issue.number)}`,
          title: String(issue.title ?? ""),
          url: String(issue.url ?? ""),
          blockedBy: blockedByOf(String(issue.body ?? ""), capabilities.blockedBy),
          labels,
        };
      })
      .filter((issue) => !hasBlockingLifecycleLabel(issue.labels, capabilities.labels))
      .map(async (issue) => ({ ...issue, blockedBy: await stillOpen(repo, issue.blockedBy) }));
    return Promise.all(candidates);
  };
  const listByLabel = async (repo: string, label: string): Promise<Array<InProgressTicket>> => {
    const raw = JSON.parse(
      await gh(repo, [
        "issue",
        "list",
        "--repo",
        options.slug,
        "--label",
        label,
        "--state",
        "open",
        "--json",
        "number,title,url,updatedAt",
      ]),
    ) as ReadonlyArray<Record<string, unknown>>;
    return [...raw]
      .sort((a, b) => Number(a.number) - Number(b.number))
      .map((issue) => {
        const url = typeof issue.url === "string" && issue.url !== "" ? issue.url : undefined;
        return {
          ref: `#${String(issue.number)}`,
          title: String(issue.title ?? ""),
          ...(url === undefined ? {} : { url }),
          ...(typeof issue.updatedAt === "string" && issue.updatedAt !== ""
            ? { labeledAt: issue.updatedAt }
            : {}),
        };
      });
  };
  /**
   * Dernière pose d'un label sur l'issue (timeline, 100 premiers événements) ; timeline illisible
   * ou absente : `fallback` (souvent `updatedAt`).
   */
  const lastLabeledAt = async (
    repo: string,
    issueNumber: number | string,
    label: string,
    fallback: string | undefined,
  ): Promise<string | undefined> => {
    let labeledAt = fallback;
    try {
      const events = JSON.parse(
        await gh(repo, ["api", `repos/${options.slug}/issues/${String(issueNumber)}/timeline?per_page=100`]),
      ) as unknown;
      if (Array.isArray(events)) {
        for (const event of events as ReadonlyArray<Record<string, unknown>>) {
          const eventLabel = event.label as { readonly name?: unknown } | undefined;
          if (
            event.event === "labeled" &&
            eventLabel?.name === label &&
            typeof event.created_at === "string" &&
            event.created_at !== ""
          ) {
            labeledAt = event.created_at;
          }
        }
      }
    } catch {
      // Timeline illisible : `fallback` reste la date retenue.
    }
    return labeledAt;
  };
  return {
    kind: "github",
    async listReady(repo) {
      return (await readyCandidates(repo))
        .filter((issue) => issue.blockedBy.length === 0)
        .map(({ ref, title, url, blockedBy, labels }) => ({ ref, title, url, blockedBy, labels }));
    },
    async listQueue(repo) {
      return (await readyCandidates(repo)).map(({ ref, title, url, blockedBy }) => ({
        ref,
        title,
        url,
        blockedBy,
      }));
    },
    async listEscalated(repo) {
      return {
        readyForHuman: await listByLabel(repo, READY_FOR_HUMAN_LABEL),
        failed: await listByLabel(repo, capabilities.labels.failed),
      };
    },
    async listInProgress(repo) {
      const raw = JSON.parse(
        await gh(repo, [
          "issue",
          "list",
          "--repo",
          options.slug,
          "--label",
          capabilities.labels.inProgress,
          "--state",
          "open",
          "--json",
          "number,title,url,updatedAt",
        ]),
      ) as ReadonlyArray<Record<string, unknown>>;
      const issues = [...raw].sort((a, b) => Number(a.number) - Number(b.number));
      const out: Array<InProgressTicket> = [];
      for (const issue of issues) {
        const number = issue.number;
        // Date de pose = dernière événement `labeled` du label en timeline ; illisible ou
        // absente, `updatedAt` (le `claim` est une édition) fait foi.
        const fallback =
          typeof issue.updatedAt === "string" && issue.updatedAt !== "" ? issue.updatedAt : undefined;
        const labeledAt = await lastLabeledAt(
          repo,
          String(number),
          capabilities.labels.inProgress,
          fallback,
        );
        const url = typeof issue.url === "string" && issue.url !== "" ? issue.url : undefined;
        out.push({
          ref: `#${String(number)}`,
          title: String(issue.title ?? ""),
          ...(url === undefined ? {} : { url }),
          ...(labeledAt === undefined ? {} : { labeledAt }),
        });
      }
      return out;
    },
    async listWaitingHuman(repo) {
      const labels: ReadonlyArray<{ readonly state: WaitingHumanState; readonly label: string }> = [
        { state: "failed", label: capabilities.labels.failed },
        { state: "ready-for-human", label: READY_FOR_HUMAN_LABEL },
      ];
      const out: Array<WaitingHumanTicket> = [];
      for (const { state, label } of labels) {
        const raw = JSON.parse(
          await gh(repo, [
            "issue",
            "list",
            "--repo",
            options.slug,
            "--label",
            label,
            "--state",
            "open",
            "--json",
            "number,title,url,updatedAt",
          ]),
        ) as ReadonlyArray<Record<string, unknown>>;
        const issues = [...raw].sort((a, b) => Number(a.number) - Number(b.number));
        for (const issue of issues) {
          const number = issue.number;
          const fallback =
            typeof issue.updatedAt === "string" && issue.updatedAt !== "" ? issue.updatedAt : undefined;
          const labeledAt = await lastLabeledAt(repo, String(number), label, fallback);
          const url = typeof issue.url === "string" && issue.url !== "" ? issue.url : undefined;
          out.push({
            ref: `#${String(number)}`,
            title: String(issue.title ?? ""),
            ...(url === undefined ? {} : { url }),
            state,
            label,
            ...(labeledAt === undefined ? {} : { labeledAt }),
          });
        }
      }
      return out.sort((a, b) => Number(a.ref.slice(1)) - Number(b.ref.slice(1)));
    },
    async fetch(repo, ref) {
      const issue = await view(repo, ref, "number,title,body,url,state,comments");
      const body = String(issue.body ?? "");
      return {
        ref: `#${String(issue.number)}`,
        title: String(issue.title ?? ""),
        body,
        url: String(issue.url ?? ""),
        status: String(issue.state ?? ""),
        blockedBy: blockedByOf(body, capabilities.blockedBy),
        comments: normalizeComments(
          issue.comments,
          capabilities.comments.associations,
          `issue ${ref}`,
        ),
      };
    },
    async isDone(repo, ticket) {
      const issue = await view(repo, ticket.ref, "state,stateReason");
      const state = String(issue.state).toUpperCase();
      const reason = String(issue.stateReason ?? "").toUpperCase();
      return state === "CLOSED" && reason !== "NOT_PLANNED";
    },
    async claim(repo, ticket) {
      await gh(repo, [
        "issue",
        "edit",
        issueNumber(ticket.ref),
        "--repo",
        options.slug,
        "--add-label",
        capabilities.labels.inProgress,
        "--remove-label",
        capabilities.label,
      ]);
    },
    async release(repo, ticket, _reason) {
      await gh(repo, [
        "issue",
        "edit",
        issueNumber(ticket.ref),
        "--repo",
        options.slug,
        "--remove-label",
        capabilities.labels.inProgress,
        "--add-label",
        capabilities.label,
      ]);
    },
    async linkPr(repo, ticket, url) {
      // Idempotent : le label agent:pr-open déjà posé vaut rattachement — aucune écriture ni
      // second commentaire, même si la clé locale `linked:<PR>` a disparu (#335).
      const current = await view(repo, ticket.ref, "labels");
      const labels = Array.isArray(current.labels)
        ? current.labels.map((label) => String((label as { name?: unknown }).name ?? label))
        : [];
      if (labels.includes(capabilities.labels.prOpen)) return;
      await gh(repo, [
        "issue",
        "edit",
        issueNumber(ticket.ref),
        "--repo",
        options.slug,
        "--add-label",
        capabilities.labels.prOpen,
        "--remove-label",
        capabilities.labels.inProgress,
        "--remove-label",
        capabilities.label,
      ]);
      await gh(repo, [
        "issue",
        "comment",
        issueNumber(ticket.ref),
        "--repo",
        options.slug,
        "--body",
        `PR : ${url}`,
      ]);
    },
    async fail(repo, ticket, reason) {
      // `agent:failed` remplace `agent:in-progress` ; `ready-for-agent` est retiré pour qu'un run
      // lancé sans claim ne reste pas dans la file. `listReady` écarte de toute façon `agent:failed`.
      await gh(repo, [
        "issue",
        "edit",
        issueNumber(ticket.ref),
        "--repo",
        options.slug,
        "--add-label",
        capabilities.labels.failed,
        "--remove-label",
        capabilities.labels.inProgress,
        "--remove-label",
        capabilities.label,
      ]);
      await gh(repo, [
        "issue",
        "comment",
        issueNumber(ticket.ref),
        "--repo",
        options.slug,
        "--body",
        reason,
      ]);
    },
    async reportHuman(repo, ticket, comment) {
      // `ready-for-human` remplace `agent:in-progress` ; `ready-for-agent` est retiré pour qu'un
      // run arrêté sur une décision humaine ne soit pas relancé par le dispatch suivant.
      await gh(repo, [
        "issue",
        "edit",
        issueNumber(ticket.ref),
        "--repo",
        options.slug,
        "--add-label",
        READY_FOR_HUMAN_LABEL,
        "--remove-label",
        capabilities.labels.inProgress,
        "--remove-label",
        capabilities.label,
        "--remove-label",
        capabilities.labels.failed,
      ]);
      await gh(repo, [
        "issue",
        "comment",
        issueNumber(ticket.ref),
        "--repo",
        options.slug,
        "--body",
        comment,
      ]);
    },
  };
};

// ── recipe ────────────────────────────────────────────────────────────────────

export interface RecipeTicketOptions {
  /** Runner shell ; par défaut `sh -c`, timeout 60 s. */
  readonly run?: (command: string, cwd: string) => Promise<CommandResult>;
  /** Racine des fichiers temporaires (tests) ; `tmpdir()` par défaut. */
  readonly tmpRoot?: string;
}

const shellRunner = (command: string, cwd: string): Promise<CommandResult> =>
  new Promise((done, fail) => {
    execFile(
      "sh",
      ["-c", command],
      { cwd, timeout: 60_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error === null) return done({ code: 0, stdout, stderr });
        if (typeof error.code === "number") return done({ code: error.code, stdout, stderr });
        fail(error);
      },
    );
  });

const quote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

const substitute = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(out|ref|reasonFile|url|sha)\}/g, (_match, key: string) =>
    quote(values[key] ?? ""),
  );

const withTempDir = async <T>(
  root: string | undefined,
  body: (dir: string) => Promise<T>,
): Promise<T> => {
  const dir = mkdtempSync(join(root ?? tmpdir(), "ticket-recipe-"));
  try {
    return await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseStringArray = (
  value: unknown,
  field: string,
  index: number,
): ReadonlyArray<string> => {
  if (!Array.isArray(value)) {
    throw new Error(`recette ticket (list) : élément #${index} "${field}" doit être un tableau de chaînes`);
  }
  const out: Array<string> = [];
  for (const entry of value) {
    if (typeof entry !== "string") {
      throw new Error(`recette ticket (list) : élément #${index} "${field}" doit être un tableau de chaînes`);
    }
    out.push(entry);
  }
  return out;
};

/** Valide la sortie JSON de `recipe.list` au point d'entrée (STD-011). */
const parseRecipeTicketList = (raw: unknown): ReadonlyArray<TicketRef> => {
  if (!Array.isArray(raw)) {
    throw new Error("recette ticket (list) : tableau JSON attendu");
  }
  return raw.map((item, index) => {
    if (!isRecord(item)) {
      throw new Error(`recette ticket (list) : élément #${index} doit être un objet`);
    }
    if (typeof item.ref !== "string" || item.ref.trim() === "") {
      throw new Error(`recette ticket (list) : élément #${index} "ref" doit être une chaîne non vide`);
    }
    if (typeof item.title !== "string") {
      throw new Error(`recette ticket (list) : élément #${index} "title" doit être une chaîne`);
    }
    const blockedBy =
      item.blockedBy === undefined ? [] : parseStringArray(item.blockedBy, "blockedBy", index);
    if (item.labels === undefined) {
      return { ref: item.ref, title: item.title, blockedBy };
    }
    return {
      ref: item.ref,
      title: item.title,
      blockedBy,
      labels: parseStringArray(item.labels, "labels", index),
    };
  });
};

export const recipeTicketPort = (
  capabilities: TicketsCapabilities,
  options: RecipeTicketOptions = {},
): TicketPort => {
  if (capabilities.kind !== "recipe") throw new Error("recipeTicketPort : kind recipe attendu");
  const recipe = capabilities.recipe;
  const run = options.run ?? shellRunner;
  const execute = async (
    repo: string,
    template: string,
    values: Record<string, string>,
  ): Promise<string> => {
    const result = await run(substitute(template, values), repo);
    if (result.code !== 0) throw new Error(`recette ticket → ${result.code}\n${result.stderr}`);
    return result.stdout;
  };
  const readJson = async <T>(
    repo: string,
    template: string,
    values: Record<string, string>,
  ): Promise<T> =>
    withTempDir(options.tmpRoot, async (dir) => {
      const out = join(dir, "out.json");
      await execute(repo, template, { ...values, out });
      if (!existsSync(out)) throw new Error(`recette ticket : sortie JSON absente (${out})`);
      return JSON.parse(readFileSync(out, "utf8")) as T;
    });
  return {
    kind: "recipe",
    async listReady(repo) {
      const raw = await readJson<unknown>(repo, recipe.list, {});
      return parseRecipeTicketList(raw).filter(
        (item) => !hasBlockingLifecycleLabel(item.labels ?? [], capabilities.labels),
      );
    },
    async listQueue(repo) {
      const raw = await readJson<unknown>(repo, recipe.list, {});
      return parseRecipeTicketList(raw)
        .filter((item) => !hasBlockingLifecycleLabel(item.labels ?? [], capabilities.labels))
        .map(({ ref, title, blockedBy }) => ({ ref, title, blockedBy }));
    },
    async fetch(repo, ref) {
      const raw = await readJson<{
        title: string;
        body: string;
        url?: string;
        comments?: unknown;
      }>(repo, recipe.fetch, { ref });
      return {
        ref,
        title: raw.title,
        body: raw.body,
        ...(raw.url === undefined ? {} : { url: raw.url }),
        status: "ready",
        blockedBy: blockedByOf(raw.body, capabilities.blockedBy),
        comments: normalizeComments(
          raw.comments,
          capabilities.comments.associations,
          `recette ${ref}`,
        ),
      };
    },
    async isDone(repo, ticket) {
      const raw = await readJson<{ done: boolean }>(repo, recipe.isDone, { ref: ticket.ref });
      return raw.done === true;
    },
    async claim(repo, ticket) {
      await execute(repo, recipe.claim, { ref: ticket.ref });
    },
    async release(repo, ticket, reason) {
      await withTempDir(options.tmpRoot, async (dir) => {
        const reasonFile = join(dir, "reason.txt");
        writeFileSync(reasonFile, reason);
        await execute(repo, recipe.release, { ref: ticket.ref, reasonFile });
      });
    },
    async linkPr(repo, ticket, url) {
      await execute(repo, recipe.linkPr, { ref: ticket.ref, url });
    },
    async fail(repo, ticket, reason) {
      const template = recipe.fail;
      if (template === undefined) {
        // Recette antérieure sans `fail` : l'échec reste visible dans le journal du run, sans
        // inventer une commande que le tracker ne fournit pas (AC-6).
        console.warn(
          `recette ticket (fail absente) : ${ticket.ref} n'est pas marqué en échec — ${reason}`,
        );
        return;
      }
      await withTempDir(options.tmpRoot, async (dir) => {
        const reasonFile = join(dir, "reason.txt");
        writeFileSync(reasonFile, reason);
        await execute(repo, template, { ref: ticket.ref, reasonFile });
      });
    },
    async reportHuman(repo, ticket, comment) {
      const template = recipe.reportHuman;
      if (template === undefined) {
        // Recette sans `reportHuman` : l'arrêt sur décision humaine reste visible dans le journal
        // du run, sans inventer une commande que le tracker ne fournit pas (même règle que `fail`).
        console.warn(
          `recette ticket (reportHuman absente) : ${ticket.ref} n'est pas passé à un humain — ${comment}`,
        );
        return;
      }
      await withTempDir(options.tmpRoot, async (dir) => {
        const reasonFile = join(dir, "reason.txt");
        writeFileSync(reasonFile, comment);
        await execute(repo, template, { ref: ticket.ref, reasonFile });
      });
    },
  };
};

// ── fabrique ──────────────────────────────────────────────────────────────────

export interface TicketPortOptions {
  /** `owner/repo` GitHub, requis pour `kind: github`. */
  readonly slug?: string;
  readonly run?: CommandRunner;
  readonly shell?: (command: string, cwd: string) => Promise<CommandResult>;
  readonly tmpRoot?: string;
}

/** Adaptateur du `kind` déclaré ; un kind sans adaptateur échoue explicitement (canary). */
export const ticketPort = (
  capabilities: TicketsCapabilities,
  options: TicketPortOptions = {},
): TicketPort => {
  switch (capabilities.kind) {
    case "files":
      return filesTicketPort(capabilities);
    case "github":
      if (!options.slug) throw new Error("ticketPort github : slug du dépôt requis");
      return githubTicketPort(capabilities, {
        slug: options.slug,
        ...(options.run === undefined ? {} : { run: options.run }),
      });
    case "recipe":
      return recipeTicketPort(capabilities, {
        ...(options.shell === undefined ? {} : { run: options.shell }),
        ...(options.tmpRoot === undefined ? {} : { tmpRoot: options.tmpRoot }),
      });
    default:
      throw new Error(
        `ticketPort : kind sans adaptateur : ${String((capabilities as { kind?: string }).kind)}`,
      );
  }
};
