#!/usr/bin/env node
/**
 * Recette Jira Data Center pour `tickets.kind: "recipe"` du harness.
 *
 * Chaque commande écrit le JSON du protocole dans le fichier `{out}` passé en argument ; stdout ne
 * porte qu'un journal humain. Authentification par Personal Access Token (`JIRA_TOKEN`, Bearer) sur
 * l'API REST v2 de Jira DC. Aucune dépendance, Node ≥ 22.18.
 *
 * Configuration par variables d'environnement (voir docs/agents/jira-recipe.md) :
 *   JIRA_URL (obligatoire), JIRA_TOKEN (obligatoire), JIRA_PROJECT ou JIRA_JQL,
 *   JIRA_LABEL_READY / JIRA_LABEL_IN_PROGRESS / JIRA_LABEL_PR_OPEN / JIRA_LABEL_FAILED,
 *   JIRA_TRANSITION_IN_PROGRESS / JIRA_TRANSITION_RELEASE (noms de transition, facultatifs),
 *   HTTPS_PROXY / HTTP_PROXY / NO_PROXY et NODE_EXTRA_CA_CERTS (proxy CONNECT et CA interne).
 *
 * Le jeton ne quitte jamais la mémoire du processus : ni journal, ni fichier, ni message d'erreur.
 */
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

const TIMEOUT_MS = 60_000;
const MAX_RESULTS = 50;
const DEFAULT_LABELS = {
  ready: "ready-for-agent",
  inProgress: "agent:in-progress",
  prOpen: "agent:pr-open",
  failed: "agent:failed",
};

class JiraRecipeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "JiraRecipeError";
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new JiraRecipeError(code, message);
};

const text = (value) => (typeof value === "string" ? value.trim() : "");

// ── Configuration ─────────────────────────────────────────────────────────────

const required = (env, name) => {
  const value = text(env[name]);
  if (value === "") fail("config", `${name} est obligatoire (environnement du runner)`);
  return value;
};

const baseUrl = (env) => {
  const raw = required(env, "JIRA_URL");
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail("config", `JIRA_URL invalide : ${raw} (URL http(s) attendue)`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    fail("config", `JIRA_URL doit être en http(s) : ${url.protocol}`);
  }
  if (url.username !== "" || url.password !== "") {
    fail("config", "JIRA_URL ne porte pas d'identifiants : utiliser JIRA_TOKEN");
  }
  if (url.search !== "" || url.hash !== "") {
    fail("config", "JIRA_URL ne porte ni requête ni fragment");
  }
  return url.href.replace(/\/+$/, "");
};

const token = (env) => required(env, "JIRA_TOKEN");

const labels = (env) => ({
  ready: text(env.JIRA_LABEL_READY) || DEFAULT_LABELS.ready,
  inProgress: text(env.JIRA_LABEL_IN_PROGRESS) || DEFAULT_LABELS.inProgress,
  prOpen: text(env.JIRA_LABEL_PR_OPEN) || DEFAULT_LABELS.prOpen,
  failed: text(env.JIRA_LABEL_FAILED) || DEFAULT_LABELS.failed,
});

const jqlQuote = (value) => {
  if (/["\\]/.test(value)) fail("config", `libellé JQL invalide : ${value}`);
  return `"${value}"`;
};

/** JQL par défaut : projet, label prêt, statut non terminé, FIFO. */
const defaultJql = (env) => {
  const project = text(env.JIRA_PROJECT);
  if (project === "") {
    fail("config", "JIRA_JQL ou JIRA_PROJECT est obligatoire pour sélectionner les tickets");
  }
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(project)) {
    fail("config", `JIRA_PROJECT invalide : ${project} (clé de projet Jira attendue)`);
  }
  return `project = ${project.toUpperCase()} AND labels = ${jqlQuote(labels(env).ready)} AND statusCategory != Done ORDER BY created ASC`;
};

const jqlOf = (env) => text(env.JIRA_JQL) || defaultJql(env);

const issueKey = (ref) => {
  const key = text(ref);
  if (!/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(key)) {
    fail("config", `référence Jira invalide : ${key} (attendu PROJ-123)`);
  }
  return key;
};

// ── Proxy et CA interne ───────────────────────────────────────────────────────

/** Un hôte est exclu du proxy si NO_PROXY liste `*`, ou son nom/suffixe (et son port éventuel). */
const noProxy = (hostname, port, value) => {
  const entries = text(value)
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  return entries.some((entry) => {
    if (entry === "*") return true;
    const separator = entry.lastIndexOf(":");
    const bracketed = entry.startsWith("[");
    const host = separator > 0 && !bracketed ? entry.slice(0, separator) : entry;
    const rawPort = separator > 0 && !bracketed ? entry.slice(separator + 1) : "";
    const suffix = host.replace(/^\./, "");
    const matches = hostname === suffix || hostname.endsWith(`.${suffix}`);
    return matches && (rawPort === "" || Number(rawPort) === port);
  });
};

const proxyOf = (target, env) => {
  if (noProxy(target.hostname, Number(target.port || (target.protocol === "https:" ? 443 : 80)), env.NO_PROXY ?? env.no_proxy)) {
    return undefined;
  }
  const raw =
    target.protocol === "https:"
      ? text(env.HTTPS_PROXY) || text(env.https_proxy) || text(env.ALL_PROXY) || text(env.all_proxy)
      : text(env.HTTP_PROXY) || text(env.http_proxy) || text(env.ALL_PROXY) || text(env.all_proxy);
  if (raw === "") return undefined;
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail("config", `proxy invalide : ${raw} (URL http attendue)`);
  }
  if (url.protocol !== "http:") {
    fail("config", `proxy non géré : ${url.protocol} (seul un proxy HTTP CONNECT est pris en charge)`);
  }
  return { host: url.hostname, port: Number(url.port || 80) };
};

/** Agent HTTPS qui ouvre un tunnel CONNECT sur le proxy puis négocie TLS avec la cible. */
class ConnectProxyAgent extends https.Agent {
  constructor(proxy) {
    super({ keepAlive: false });
    this.proxy = proxy;
  }

  createConnection(options, callback) {
    const targetHost = options.host;
    const targetPort = Number(options.port || 443);
    const socket = net.connect({ host: this.proxy.host, port: this.proxy.port });
    let settled = false;
    const abort = (error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      callback(error);
    };
    socket.setTimeout(TIMEOUT_MS, () => abort(new JiraRecipeError("network", "proxy : délai dépassé pendant CONNECT")));
    socket.once("error", abort);
    socket.once("connect", () => {
      socket.write(`CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n\r\n`);
    });
    let received = Buffer.alloc(0);
    const onData = (chunk) => {
      received = Buffer.concat([received, chunk]);
      const end = received.indexOf("\r\n\r\n");
      if (end === -1) return;
      socket.removeListener("data", onData);
      socket.removeListener("error", abort);
      socket.setTimeout(0);
      const head = received.subarray(0, end).toString("latin1");
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1] ?? 0);
      if (status !== 200) {
        abort(new JiraRecipeError("network", `proxy : CONNECT refusé (${head.split("\r\n")[0] ?? "réponse vide"})`));
        return;
      }
      const secure = tls.connect({
        socket,
        host: targetHost,
        ...(net.isIP(targetHost) ? {} : { servername: targetHost }),
      });
      const extra = received.subarray(end + 4);
      if (extra.length > 0) secure.unshift(extra);
      // L'agent attend un socket déjà connecté : la poignée de main TLS doit être terminée.
      secure.once("error", abort);
      secure.once("secureConnect", () => {
        if (settled) return;
        settled = true;
        secure.removeListener("error", abort);
        callback(null, secure);
      });
    };
    socket.on("data", onData);
  }
}

// ── Transport HTTP ────────────────────────────────────────────────────────────

const request = (url, { method = "GET", headers = {}, body } = {}, env) =>
  new Promise((done, reject) => {
    const target = new URL(url);
    const proxy = proxyOf(target, env);
    const payload = body === undefined ? undefined : Buffer.from(body);
    const sent = { Accept: "application/json", ...headers };
    if (payload !== undefined) {
      sent["Content-Type"] = "application/json";
      sent["Content-Length"] = String(payload.length);
    }
    const onResponse = (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () =>
        done({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }),
      );
      response.on("error", reject);
    };
    let outgoing;
    if (target.protocol === "https:") {
      const options = { method, headers: sent, timeout: TIMEOUT_MS };
      if (proxy !== undefined) options.agent = new ConnectProxyAgent(proxy);
      outgoing = https.request(target, options, onResponse);
    } else if (proxy !== undefined) {
      // Forme absolue : le proxy HTTP relaie la requête vers la cible.
      outgoing = http.request(
        {
          host: proxy.host,
          port: proxy.port,
          method,
          path: target.href,
          headers: { ...sent, Host: target.host },
          timeout: TIMEOUT_MS,
        },
        onResponse,
      );
    } else {
      outgoing = http.request(target, { method, headers: sent, timeout: TIMEOUT_MS }, onResponse);
    }
    outgoing.on("timeout", () =>
      outgoing.destroy(new JiraRecipeError("network", `Jira : délai dépassé après ${TIMEOUT_MS} ms (${target.pathname})`)),
    );
    outgoing.on("error", reject);
    if (payload !== undefined) outgoing.write(payload);
    outgoing.end();
  });

const redact = (message, secret) => (secret === "" ? message : message.split(secret).join("[jeton masqué]"));

const errorDetail = (body) => {
  try {
    const parsed = JSON.parse(body);
    const messages = [
      ...(Array.isArray(parsed.errorMessages) ? parsed.errorMessages : []),
      ...(parsed.errors !== null && typeof parsed.errors === "object" ? Object.values(parsed.errors) : []),
    ].filter((value) => typeof value === "string" && value.trim() !== "");
    return messages.length === 0 ? "" : ` : ${messages.join(" ; ").slice(0, 300)}`;
  } catch {
    return "";
  }
};

const api = async (env, method, path, body) => {
  const secret = token(env);
  const url = `${baseUrl(env)}${path}`;
  let response;
  try {
    response = await request(
      url,
      {
        method,
        headers: { Authorization: `Bearer ${secret}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      env,
    );
  } catch (error) {
    if (error instanceof JiraRecipeError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new JiraRecipeError("network", `Jira ${method} ${path.split("?")[0]} : ${redact(message, secret)}`);
  }
  if (response.status < 200 || response.status >= 300) {
    fail("http", `Jira ${method} ${path.split("?")[0]} → ${response.status}${errorDetail(response.body)}`);
  }
  if (response.body.trim() === "") return undefined;
  try {
    return JSON.parse(response.body);
  } catch {
    fail("contract", `Jira ${method} ${path.split("?")[0]} : réponse JSON illisible`);
  }
};

// ── Lecture des tickets ───────────────────────────────────────────────────────

const fieldsOf = (issue) => {
  if (issue === null || typeof issue !== "object" || issue.fields === null || typeof issue.fields !== "object") {
    fail("contract", "Jira : ticket sans « fields »");
  }
  return issue.fields;
};

const doneOf = (fields) => {
  const category = fields.status?.statusCategory?.key;
  const name = text(fields.status?.name).toLowerCase();
  return category === "done" || name === "done" || name === "terminé" || name === "closed";
};

const blockedByOf = (fields) => {
  const links = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
  const blockers = [];
  for (const link of links) {
    if (link === null || typeof link !== "object") continue;
    const type = link.type ?? {};
    const inward = text(type.inward).toLowerCase();
    const blocked = inward === "is blocked by" || (inward === "" && text(type.name).toLowerCase() === "blocks");
    const source = link.inwardIssue;
    if (!blocked || source === null || typeof source !== "object" || typeof source.key !== "string") continue;
    const category = source.fields?.status?.statusCategory?.key;
    if (category === "done") continue;
    if (!blockers.includes(source.key)) blockers.push(source.key);
  }
  return blockers;
};

const normalize = (issue) => {
  if (issue === null || typeof issue !== "object" || typeof issue.key !== "string") {
    fail("contract", "Jira : ticket sans clé");
  }
  const fields = fieldsOf(issue);
  return {
    ref: issue.key,
    title: typeof fields.summary === "string" ? fields.summary : "",
    blockedBy: blockedByOf(fields),
    labels: Array.isArray(fields.labels) ? fields.labels.filter((label) => typeof label === "string") : [],
    done: doneOf(fields),
    body: typeof fields.description === "string" ? fields.description : "",
  };
};

const search = async (env) => {
  const query = new URLSearchParams({
    jql: jqlOf(env),
    maxResults: String(MAX_RESULTS),
    fields: "summary,description,status,labels,issuelinks",
  });
  const data = await api(env, "GET", `/rest/api/2/search?${query.toString()}`);
  if (data === null || typeof data !== "object" || !Array.isArray(data.issues)) {
    fail("contract", "Jira : réponse de recherche sans « issues »");
  }
  return data.issues.map(normalize);
};

const readIssue = async (env, ref, fields) => {
  const key = issueKey(ref);
  const data = await api(env, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}?fields=${fields}`);
  if (data === null || typeof data !== "object") fail("contract", `Jira : ticket ${key} introuvable`);
  return { key, data };
};

const isDone = async (env, ref) => {
  const { data } = await readIssue(env, ref, "status");
  return doneOf(fieldsOf(data));
};

// ── Écriture des tickets ──────────────────────────────────────────────────────

const updateLabels = async (env, key, add, remove) => {
  const added = new Set(add);
  const removed = new Set(remove);
  const { data } = await readIssue(env, key, "labels");
  const fields = fieldsOf(data);
  const current = Array.isArray(fields.labels) ? fields.labels.filter((label) => typeof label === "string") : [];
  const next = current.filter((label) => !removed.has(label));
  for (const label of added) if (!next.includes(label)) next.push(label);
  await api(env, "PUT", `/rest/api/2/issue/${encodeURIComponent(key)}`, { fields: { labels: next } });
  return next;
};

const transition = async (env, key, name) => {
  if (name === "") return;
  const data = await api(env, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`);
  const available = Array.isArray(data?.transitions) ? data.transitions : [];
  const wanted = available.find((item) => text(item.name).toLowerCase() === name.toLowerCase());
  if (wanted === undefined) {
    const names = available.map((item) => text(item.name)).filter((item) => item !== "").join(", ") || "aucune";
    fail("transition", `transition « ${name} » absente pour ${key} (disponibles : ${names})`);
  }
  await api(env, "POST", `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`, {
    transition: { id: String(wanted.id) },
  });
};

const comment = (env, key, body) =>
  api(env, "POST", `/rest/api/2/issue/${encodeURIComponent(key)}/comment`, { body });

// ── Commandes du protocole ────────────────────────────────────────────────────

const usage = "usage : jira.mjs <list|fetch|isDone|claim|release|linkPr> …";

const writeOut = (path, value) => {
  if (text(path) === "") fail("usage", usage);
  writeFileSync(path, `${JSON.stringify(value)}\n`);
};

const commands = {
  async list([out], env) {
    const ready = labels(env);
    const skipped = new Set([ready.inProgress, ready.failed]);
    const tickets = (await search(env))
      .filter((ticket) => !ticket.done)
      .filter((ticket) => !ticket.labels.some((label) => skipped.has(label)))
      .map(({ ref, title, blockedBy }) => ({ ref, title, blockedBy }));
    writeOut(out, tickets);
    console.log(`jira : ${tickets.length} ticket(s) prêt(s)`);
  },

  async fetch([ref, out], env) {
    const { key, data } = await readIssue(env, ref, "summary,description,status,labels,issuelinks");
    const ticket = normalize({ ...data, key });
    writeOut(out, { title: ticket.title, body: ticket.body, url: `${baseUrl(env)}/browse/${encodeURIComponent(key)}` });
    console.log(`jira : fetch ${key}`);
  },

  async isDone([ref, out], env) {
    const done = await isDone(env, ref);
    writeOut(out, { done });
    console.log(`jira : ${issueKey(ref)} ${done ? "terminé" : "ouvert"}`);
  },

  async claim([ref], env) {
    const key = issueKey(ref);
    const names = labels(env);
    const next = await updateLabels(env, key, [names.inProgress], [names.ready]);
    await transition(env, key, text(env.JIRA_TRANSITION_IN_PROGRESS));
    console.log(`jira : claim ${key} (labels : ${next.join(", ")})`);
  },

  async release([ref, reasonFile], env) {
    const key = issueKey(ref);
    if (text(reasonFile) === "") fail("usage", usage);
    const reason = text(readFileSync(reasonFile, "utf8"));
    const names = labels(env);
    const next = await updateLabels(env, key, [names.ready], [names.inProgress]);
    await transition(env, key, text(env.JIRA_TRANSITION_RELEASE));
    await comment(env, key, `Libéré par l'agent : ${reason || "raison non fournie"}`);
    console.log(`jira : release ${key} (labels : ${next.join(", ")})`);
  },

  async linkPr([ref, url], env) {
    const key = issueKey(ref);
    if (!/^https?:\/\/\S+$/.test(text(url))) fail("usage", `URL de PR invalide : ${text(url)}`);
    const next = await updateLabels(env, key, [labels(env).prOpen], []);
    await comment(env, key, `PR : ${text(url)}`);
    console.log(`jira : linkPr ${key} (labels : ${next.join(", ")})`);
  },
};

const [command, ...args] = process.argv.slice(2);
const handler = commands[command];
if (handler === undefined) {
  console.error(usage);
  process.exit(2);
}
try {
  await handler(args, process.env);
} catch (error) {
  const secret = text(process.env.JIRA_TOKEN);
  const code = error instanceof JiraRecipeError ? error.code : "interne";
  const message = error instanceof Error ? error.message : String(error);
  console.error(`jira : ${code} : ${redact(message, secret)}`);
  process.exit(1);
}
