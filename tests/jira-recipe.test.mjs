// Tests de la recette Jira Data Center (`tickets.kind: "recipe"`) : un faux serveur Jira local
// répond, aucune requête réseau réelle. Lancé par `just check-recipes`. Le certificat TLS du test
// est généré à l'exécution avec `openssl` (aucune clé privée versionnée).
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { validateProjectContract } from "../harness/capabilities.ts";
import { recipeTicketPort } from "../harness/tickets.ts";

const tests = dirname(fileURLToPath(import.meta.url));
const kit = join(tests, "..");
const recipe = join(kit, "templates/project-base/scripts/recipes/jira.mjs");
const fixtures = join(tests, "fixtures/jira");
const doc = join(kit, "templates/project-base/docs/agents/jira-recipe.md");
const TOKEN = "jeton-de-test-ne-doit-jamais-fuir";
const ENV_KEYS = [
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "ALL_PROXY",
  "all_proxy",
  "NO_PROXY",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "JIRA_URL",
  "JIRA_TOKEN",
  "JIRA_JQL",
  "JIRA_PROJECT",
  "JIRA_LABEL_READY",
  "JIRA_LABEL_IN_PROGRESS",
  "JIRA_LABEL_PR_OPEN",
  "JIRA_LABEL_FAILED",
  "JIRA_TRANSITION_IN_PROGRESS",
  "JIRA_TRANSITION_RELEASE",
];

/** Environnement du processus fils : variables Jira et proxy retirées, celles du test seules. */
const processEnv = (extra) => {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  return { ...env, ...extra };
};

const runProcess = (command, args, options = {}) =>
  new Promise((done) => {
    const child = spawn(command, args, { env: options.env ?? processEnv({}), cwd: options.cwd });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => done({ code, stdout, stderr }));
  });

const runRecipe = (args, env = {}) => runProcess(process.execPath, [recipe, ...args], { env: processEnv(env) });

const tempDir = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "jira-recipe-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const closeServer = (t, server, sockets) => {
  t.after(
    () =>
      new Promise((done) => {
        for (const socket of sockets ?? []) socket.destroy();
        server.closeAllConnections?.();
        server.close(() => done());
      }),
  );
};

const readBody = (req) =>
  new Promise((done, fail) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });

const sendJson = (res, status, value) => {
  const body = `${JSON.stringify(value)}\n`;
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
};

const fixtureIssues = () => JSON.parse(readFileSync(join(fixtures, "issues.json"), "utf8")).issues;

/** Certificat et clé jetables pour le test TLS : générés à l'exécution, jamais versionnés. */
const tlsMaterial = (t) => {
  const dir = tempDir(t);
  const key = join(dir, "server.key");
  const cert = join(dir, "server.crt");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "2",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-addext",
      "basicConstraints=critical,CA:TRUE",
    ],
    { stdio: "ignore" },
  );
  return { key, cert };
};

/** Faux Jira : REST API v2 (search, issue, labels, commentaires, transitions). */
const startJira = async (t, { secure = false, tls, issues: provided, pageSize, reportedTotal, emptyTransitionId = false } = {}) => {
  const issues = provided ?? fixtureIssues();
  const calls = { authorizations: [], searches: [], startAts: [], labels: [], comments: [], transitions: [] };
  const handler = async (req, res) => {
    const url = new URL(req.url, "http://jira.invalid");
    const body = await readBody(req);
    calls.authorizations.push(req.headers.authorization ?? "");
    const issuePath = /^\/rest\/api\/2\/issue\/([^/]+)(\/transitions|\/comment)?$/.exec(url.pathname);
    const key = issuePath?.[1];
    const sub = issuePath?.[2];
    const issue = () => issues.find((item) => item.key === key);

    if (req.method === "GET" && url.pathname === "/rest/api/2/search") {
      const jql = url.searchParams.get("jql") ?? "";
      calls.searches.push(jql);
      if (jql.includes("ECHOERR")) {
        return sendJson(res, 500, {
          errorMessages: ["échec simulé", req.headers.authorization ?? "", req.headers["proxy-authorization"] ?? ""],
        });
      }
      const startAt = Number(url.searchParams.get("startAt") ?? 0);
      const maxResults = Number(url.searchParams.get("maxResults") ?? 50);
      const size = Math.min(pageSize ?? maxResults, maxResults);
      calls.startAts.push(startAt);
      return sendJson(res, 200, {
        startAt,
        maxResults: size,
        total: reportedTotal ?? issues.length,
        issues: issues.slice(startAt, startAt + size),
      });
    }
    if (key !== undefined && req.method === "GET" && sub === "/transitions") {
      return sendJson(res, 200, {
        transitions: [
          { id: emptyTransitionId ? "" : "31", name: "In Progress" },
          { id: "41", name: "To Do" },
        ],
      });
    }
    if (key !== undefined && req.method === "GET" && sub === undefined) {
      const found = issue();
      return found === undefined ? sendJson(res, 404, { errorMessages: ["Issue does not exist"] }) : sendJson(res, 200, found);
    }
    if (key !== undefined && req.method === "PUT" && sub === undefined) {
      const found = issue();
      if (found === undefined) return sendJson(res, 404, { errorMessages: ["Issue does not exist"] });
      const labels = JSON.parse(body).fields?.labels ?? [];
      found.fields.labels = labels;
      calls.labels.push({ key, labels });
      res.writeHead(204);
      return res.end();
    }
    if (key !== undefined && req.method === "POST" && sub === "/comment") {
      calls.comments.push({ key, body: JSON.parse(body).body });
      return sendJson(res, 201, { id: "1" });
    }
    if (key !== undefined && req.method === "POST" && sub === "/transitions") {
      calls.transitions.push({ key, id: JSON.parse(body).transition?.id });
      res.writeHead(204);
      return res.end();
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end("{}\n");
  };
  const server = secure
    ? https.createServer(
        {
          key: readFileSync(tls.key),
          cert: readFileSync(tls.cert),
        },
        handler,
      )
    : http.createServer(handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  closeServer(t, server);
  const address = server.address();
  const scheme = secure ? "https" : "http";
  return { url: `${scheme}://127.0.0.1:${address.port}`, calls };
};

/** Faux proxy HTTP : accepte CONNECT et relaie les octets vers la cible. */
const startProxy = async (t) => {
  const connects = [];
  const auths = [];
  const sockets = new Set();
  const server = http.createServer((_req, res) => {
    res.writeHead(405);
    res.end();
  });
  server.on("connect", (req, client) => {
    connects.push(req.url ?? "");
    auths.push(req.headers["proxy-authorization"] ?? "");
    const [host, rawPort] = (req.url ?? "").split(":");
    const upstream = net.connect(Number(rawPort), host, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.pipe(client);
      client.pipe(upstream);
    });
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    }
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  closeServer(t, server, sockets);
  return { url: `http://127.0.0.1:${server.address().port}`, connects, auths };
};

/** Faux proxy minimal : refuse ou coupe la connexion CONNECT selon le scénario. */
const startBrokenProxy = async (t, scenario) => {
  const sockets = new Set();
  const server = http.createServer((_req, res) => {
    res.writeHead(405);
    res.end();
  });
  server.on("connect", (_req, client) => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    if (scenario === "refuse") {
      client.write("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
      client.end();
      return;
    }
    if (scenario === "extra") {
      // En-tête CONNECT et octets supplémentaires dans le même paquet TCP (cork = une seule écriture).
      const alert = Buffer.from("15030300020228", "hex");
      client.cork();
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      client.write(alert);
      client.uncork();
      return;
    }
    client.destroy();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  closeServer(t, server, sockets);
  return `http://127.0.0.1:${server.address().port}`;
};

/** Faux proxy HTTP simple : répond lui-même à la forme absolue et note la requête. */
const startPlainProxy = async (t) => {
  const seen = [];
  const issue = {
    key: "PROJ-1",
    fields: {
      summary: "Ticket via proxy HTTP",
      description: "",
      created: "2026-11-01T09:00:00.000+0000",
      labels: ["ready-for-agent"],
      status: { name: "To Do", statusCategory: { key: "new" } },
      issuelinks: [],
    },
  };
  const server = http.createServer((req, res) => {
    seen.push({
      url: req.url ?? "",
      host: req.headers.host ?? "",
      auth: req.headers["proxy-authorization"] ?? "",
    });
    sendJson(res, 200, { startAt: 0, maxResults: 50, total: 1, issues: [issue] });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  closeServer(t, server);
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
};

const jiraEnv = (url, extra = {}) => ({
  JIRA_URL: url,
  JIRA_TOKEN: TOKEN,
  JIRA_PROJECT: "PROJ",
  ...extra,
});

const withoutToken = (text) => !text.includes(TOKEN);

const filesUnder = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)],
  );

/** AC-4 : le jeton n'existe ni dans un fichier du dossier de travail ni dans une sortie. */
const assertNoTokenOnDisk = (dir) => {
  for (const file of filesUnder(dir)) {
    assert.ok(withoutToken(readFileSync(file, "utf8")), `le jeton ne doit pas être écrit sur disque : ${file}`);
  }
};

test("list : JQL par défaut (projet, label, non terminé, FIFO) et blockers « is blocked by » non résolus", async (t) => {
  const jira = await startJira(t);
  const dir = tempDir(t);
  const out = join(dir, "out.json");

  const result = await runRecipe(["list", out], jiraEnv(jira.url));
  assert.equal(result.code, 0, result.stderr);

  assert.deepEqual(jira.calls.authorizations.at(0), `Bearer ${TOKEN}`);
  assert.equal(jira.calls.searches.length, 1);
  const jql = jira.calls.searches[0];
  assert.match(jql, /project = PROJ\b/);
  assert.match(jql, /labels = "ready-for-agent"/);
  assert.match(jql, /statusCategory != Done/);
  assert.match(jql, /ORDER BY created ASC/);

  assert.deepEqual(JSON.parse(readFileSync(out, "utf8")), [
    { ref: "PROJ-1", title: "Premier ticket prêt", blockedBy: [] },
    { ref: "PROJ-2", title: "Deuxième ticket prêt", blockedBy: ["PROJ-1"] },
    { ref: "PROJ-3", title: "Troisième ticket prêt", blockedBy: [] },
  ]);
  assert.ok(withoutToken(result.stdout + result.stderr), "le jeton ne doit pas apparaître dans les sorties");
  assertNoTokenOnDisk(dir);
});

test("list : une issue dont la PR est ouverte n'est plus proposée, même sans claim", async (t) => {
  const issue = (key, labels) => ({
    key,
    fields: {
      summary: key,
      description: "",
      created: "2026-11-01T09:00:00.000+0000",
      labels,
      status: { name: "To Do", statusCategory: { key: "new" } },
      issuelinks: [],
    },
  });
  const jira = await startJira(t, {
    issues: [
      issue("PROJ-1", ["ready-for-agent"]),
      issue("PROJ-2", ["ready-for-agent", "agent:pr-open"]),
    ],
  });
  const dir = tempDir(t);
  const out = join(dir, "out.json");

  const result = await runRecipe(["list", out], jiraEnv(jira.url));
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(
    JSON.parse(readFileSync(out, "utf8")).map((ticket) => ticket.ref),
    ["PROJ-1"],
    "agent:pr-open écarte l'issue de la file de la recette (AC-3)",
  );
});

test("fetch et isDone : JSON du protocole (titre, corps, URL, état terminé)", async (t) => {
  const jira = await startJira(t);
  const dir = tempDir(t);

  const fetched = await runRecipe(["fetch", "PROJ-1", join(dir, "fetch.json")], jiraEnv(jira.url));
  assert.equal(fetched.code, 0, fetched.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "fetch.json"), "utf8")), {
    title: "Premier ticket prêt",
    body: "Contexte du ticket.\n\n- [ ] AC-1 : le premier critère est observable",
    url: `${jira.url}/browse/PROJ-1`,
  });

  const open = await runRecipe(["isDone", "PROJ-1", join(dir, "open.json")], jiraEnv(jira.url));
  const done = await runRecipe(["isDone", "PROJ-9", join(dir, "done.json")], jiraEnv(jira.url));
  assert.equal(open.code, 0, open.stderr);
  assert.equal(done.code, 0, done.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "open.json"), "utf8")), { done: false });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "done.json"), "utf8")), { done: true });
});

test("claim, release et linkPr : labels du contrat, commentaires et transitions configurées par nom", async (t) => {
  const jira = await startJira(t);
  const dir = tempDir(t);
  const reasonFile = join(dir, "reason.txt");
  writeFileSync(reasonFile, "échec de démarrage du run");
  const env = jiraEnv(jira.url, {
    JIRA_TRANSITION_IN_PROGRESS: "In Progress",
    JIRA_TRANSITION_RELEASE: "To Do",
  });

  const claim = await runRecipe(["claim", "PROJ-1"], env);
  assert.equal(claim.code, 0, claim.stderr);
  assert.deepEqual(jira.calls.labels.at(-1), { key: "PROJ-1", labels: ["agent:in-progress"] });
  assert.deepEqual(jira.calls.transitions.at(-1), { key: "PROJ-1", id: "31" });

  const release = await runRecipe(["release", "PROJ-1", reasonFile], env);
  assert.equal(release.code, 0, release.stderr);
  assert.deepEqual(jira.calls.labels.at(-1), { key: "PROJ-1", labels: ["ready-for-agent"] });
  assert.deepEqual(jira.calls.transitions.at(-1), { key: "PROJ-1", id: "41" });
  assert.match(jira.calls.comments.at(-1).body, /échec de démarrage du run/);

  const link = await runRecipe(["linkPr", "PROJ-1", "https://forge.example/PROJ-1/pr/9"], env);
  assert.equal(link.code, 0, link.stderr);
  assert.deepEqual(jira.calls.labels.at(-1), {
    key: "PROJ-1",
    labels: ["agent:pr-open"],
  });
  assert.match(jira.calls.comments.at(-1).body, /https:\/\/forge\.example\/PROJ-1\/pr\/9/);

  assert.ok(
    withoutToken(claim.stdout + claim.stderr + release.stdout + release.stderr + link.stdout + link.stderr),
    "le jeton ne doit pas apparaître dans les sorties",
  );
  assertNoTokenOnDisk(dir);
});

test("claim : une transition absente échoue avec la liste des noms disponibles, sans secret", async (t) => {
  const jira = await startJira(t);

  const result = await runRecipe(["claim", "PROJ-1"], jiraEnv(jira.url, { JIRA_TRANSITION_IN_PROGRESS: "Inexistante" }));

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Inexistante/);
  assert.match(result.stderr, /In Progress, To Do/);
  assert.equal(jira.calls.labels.length, 0, "aucun label ne doit être modifié quand la transition est invalide");
  assert.ok(withoutToken(result.stdout + result.stderr), "le jeton ne doit pas apparaître dans les sorties");
});

test("JIRA_JQL remplace la sélection par défaut", async (t) => {
  const jira = await startJira(t);
  const out = join(tempDir(t), "out.json");

  const result = await runRecipe(["list", out], jiraEnv(jira.url, { JIRA_JQL: 'project = PROJ AND key = PROJ-1 ORDER BY key ASC' }));

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(jira.calls.searches, ['project = PROJ AND key = PROJ-1 ORDER BY key ASC']);
});

test("HTTPS : NODE_EXTRA_CA_CERTS et HTTPS_PROXY sont respectés", async (t) => {
  const tls = tlsMaterial(t);
  const jira = await startJira(t, { secure: true, tls });
  const proxy = await startProxy(t);
  const dir = tempDir(t);
  const cert = tls.cert;

  const viaProxy = await runRecipe(["list", join(dir, "proxy.json")], jiraEnv(jira.url, {
    HTTPS_PROXY: proxy.url,
    NODE_EXTRA_CA_CERTS: cert,
  }));
  assert.equal(viaProxy.code, 0, viaProxy.stderr);
  assert.deepEqual(proxy.connects, [`127.0.0.1:${new URL(jira.url).port}`]);
  assert.equal(JSON.parse(readFileSync(join(dir, "proxy.json"), "utf8")).length, 3);

  const noCa = await runRecipe(["list", join(dir, "no-ca.json")], jiraEnv(jira.url, { HTTPS_PROXY: proxy.url }));
  assert.notEqual(noCa.code, 0, "sans la CA de test, la poignée de main TLS doit échouer");
  assert.match(noCa.stderr, /certificate|self.signed|unable to verify/i);

  const direct = await runRecipe(["list", join(dir, "direct.json")], jiraEnv(jira.url, { NODE_EXTRA_CA_CERTS: cert }));
  assert.equal(direct.code, 0, direct.stderr);
  assert.ok(withoutToken(noCa.stdout + noCa.stderr), "le jeton ne doit pas apparaître dans les sorties");
  assertNoTokenOnDisk(dir);
});

test("erreurs Jira : le jeton renvoyé par le serveur est masqué dans les logs", async (t) => {
  const jira = await startJira(t);
  const out = join(tempDir(t), "out.json");

  const result = await runRecipe(["list", out], jiraEnv(jira.url, { JIRA_JQL: "ECHOERR" }));

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /\[jeton masqué\]/);
  assert.ok(withoutToken(result.stdout + result.stderr), "le jeton ne doit jamais apparaître, même renvoyé par Jira");
});

test("commandes et entrées invalides : refus explicite, sans requête réseau", async (t) => {
  const jira = await startJira(t);
  const dir = tempDir(t);

  const prototype = await runRecipe(["toString", join(dir, "proto.json")], jiraEnv(jira.url));
  assert.equal(prototype.code, 2);
  assert.match(prototype.stderr, /usage/);

  const credentials = await runRecipe(["list", join(dir, "url.json")], {
    JIRA_URL: "https://user:secret@jira.example",
    JIRA_TOKEN: TOKEN,
    JIRA_PROJECT: "PROJ",
  });
  assert.equal(credentials.code, 1);
  assert.match(credentials.stderr, /identifiants/);
  assert.doesNotMatch(credentials.stderr, /secret/);

  const badRef = await runRecipe(["fetch", "pas une clé", join(dir, "ref.json")], jiraEnv(jira.url));
  assert.equal(badRef.code, 1);
  assert.match(badRef.stderr, /référence Jira invalide/);

  const noOut = await runRecipe(["list"], jiraEnv(jira.url));
  assert.equal(noOut.code, 1);
  assert.match(noOut.stderr, /usage/);

  assert.equal(jira.calls.searches.length, 0, "aucune requête Jira si la commande, la sortie ou l'entrée est invalide");
});

test("proxy : refus CONNECT et fermeture prématurée rendent une erreur de réseau", async (t) => {
  const refused = await startBrokenProxy(t, "refuse");
  const closed = await startBrokenProxy(t, "close");
  const dir = tempDir(t);

  const refusal = await runRecipe(["list", join(dir, "refuse.json")], {
    ...jiraEnv("https://127.0.0.1:9"),
    HTTPS_PROXY: refused,
  });
  assert.equal(refusal.code, 1);
  assert.match(refusal.stderr, /CONNECT refusé \(HTTP\/1\.1 407/);

  const cut = await runRecipe(["list", join(dir, "close.json")], {
    ...jiraEnv("https://127.0.0.1:9"),
    HTTPS_PROXY: closed,
  });
  assert.equal(cut.code, 1);
  assert.match(cut.stderr, /connexion fermée pendant CONNECT|socket hang up|ECONNRESET/i);
  assert.ok(withoutToken(refusal.stdout + refusal.stderr + cut.stdout + cut.stderr));
});

test("proxy : NO_PROXY contourne le proxy et les identifiants partent en Basic", async (t) => {
  const tls = tlsMaterial(t);
  const jira = await startJira(t, { secure: true, tls });
  const proxy = await startProxy(t);
  const dir = tempDir(t);

  const bypass = await runRecipe(["list", join(dir, "bypass.json")], jiraEnv(jira.url, {
    HTTPS_PROXY: "http://127.0.0.1:9",
    NO_PROXY: "127.0.0.1",
    NODE_EXTRA_CA_CERTS: tls.cert,
  }));
  assert.equal(bypass.code, 0, bypass.stderr);

  const bypassLower = await runRecipe(["list", join(dir, "bypass-lower.json")], jiraEnv(jira.url, {
    HTTPS_PROXY: "http://127.0.0.1:9",
    no_proxy: `127.0.0.1:${new URL(jira.url).port}`,
    NODE_EXTRA_CA_CERTS: tls.cert,
  }));
  assert.equal(bypassLower.code, 0, bypassLower.stderr);

  const authenticated = await runRecipe(["list", join(dir, "auth.json")], jiraEnv(jira.url, {
    HTTPS_PROXY: `http://user:p%40ss@127.0.0.1:${new URL(proxy.url).port}`,
    NODE_EXTRA_CA_CERTS: tls.cert,
  }));
  assert.equal(authenticated.code, 0, authenticated.stderr);
  assert.deepEqual(proxy.auths, [`Basic ${Buffer.from("user:p@ss").toString("base64")}`]);
});

test("proxy HTTP en clair : forme absolue et authentification Basic", async (t) => {
  const proxy = await startPlainProxy(t);
  const out = join(tempDir(t), "out.json");

  const result = await runRecipe(["list", out], {
    JIRA_URL: "http://127.0.0.1:9",
    JIRA_TOKEN: TOKEN,
    JIRA_PROJECT: "PROJ",
    HTTP_PROXY: `http://user:p%40ss@127.0.0.1:${new URL(proxy.url).port}`,
  });

  assert.equal(result.code, 0, result.stderr);
  assert.equal(proxy.seen.length, 1);
  assert.match(proxy.seen[0].url, /^http:\/\/127\.0\.0\.1:9\/rest\/api\/2\/search\?/);
  assert.equal(proxy.seen[0].host, "127.0.0.1:9");
  assert.equal(proxy.seen[0].auth, `Basic ${Buffer.from("user:p@ss").toString("base64")}`);
  assert.equal(JSON.parse(readFileSync(out, "utf8"))[0].ref, "PROJ-1");
  const outputs = result.stdout + result.stderr;
  assert.ok(!outputs.includes("p@ss") && !outputs.includes("p%40ss"), "les identifiants du proxy ne fuitent pas");
});

test("proxy : des octets inattendus après le CONNECT sont refusés, sans attente du timeout", async (t) => {
  const proxy = await startBrokenProxy(t, "extra");
  const started = Date.now();

  const result = await runRecipe(["list", join(tempDir(t), "extra.json")], {
    ...jiraEnv("https://127.0.0.1:9"),
    HTTPS_PROXY: proxy,
  });

  assert.equal(result.code, 1);
  assert.match(result.stderr, /octets inattendus après le CONNECT/);
  assert.ok(Date.now() - started < 15_000, "le refus doit être immédiat, pas un timeout de 60 s");
});

test("list pagine la recherche et avertit au plafond de pages", async (t) => {
  const paginated = await startJira(t, { pageSize: 2 });
  const dir = tempDir(t);

  const result = await runRecipe(["list", join(dir, "pages.json")], jiraEnv(paginated.url));
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(paginated.calls.startAts, [0, 2, 4]);
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, "pages.json"), "utf8")).map((ticket) => ticket.ref),
    ["PROJ-1", "PROJ-2", "PROJ-3"],
  );

  const many = Array.from({ length: 600 }, (_, index) => ({
    key: `PROJ-${100 + index}`,
    fields: {
      summary: `Ticket ${index}`,
      description: "",
      created: "2026-11-01T09:00:00.000+0000",
      labels: ["ready-for-agent"],
      status: { name: "To Do", statusCategory: { key: "new" } },
      issuelinks: [],
    },
  }));
  const capped = await startJira(t, { issues: many, pageSize: 50, reportedTotal: 10_000 });
  const truncated = await runRecipe(["list", join(dir, "cap.json")], jiraEnv(capped.url));
  assert.equal(truncated.code, 0, truncated.stderr);
  assert.equal(capped.calls.startAts.length, 10);
  assert.match(truncated.stderr, /ne sont pas lus/);
});

test("entrées invalides : URL malformée sans fuite, transition sans id, release bloquée avant mutation", async (t) => {
  const dir = tempDir(t);

  const malformed = await runRecipe(["list", join(dir, "bad.json")], {
    JIRA_URL: "http://[::1",
    JIRA_TOKEN: TOKEN,
    JIRA_PROJECT: "PROJ",
  });
  assert.equal(malformed.code, 1);
  assert.match(malformed.stderr, /JIRA_URL invalide/);
  assert.doesNotMatch(malformed.stderr, /\[::1/);

  const badProxy = await runRecipe(["list", join(dir, "bad-proxy.json")], {
    ...jiraEnv("https://127.0.0.1:9"),
    HTTPS_PROXY: "http://user:p%40ss@[::1",
  });
  assert.equal(badProxy.code, 1);
  assert.match(badProxy.stderr, /proxy invalide/);
  assert.doesNotMatch(badProxy.stderr, /p%40ss|p@ss/);

  const empty = await startJira(t, { emptyTransitionId: true });
  const noId = await runRecipe(["claim", "PROJ-1"], jiraEnv(empty.url, { JIRA_TRANSITION_IN_PROGRESS: "In Progress" }));
  assert.equal(noId.code, 1);
  assert.match(noId.stderr, /sans identifiant/);
  assert.equal(empty.calls.labels.length, 0, "pas de mutation sans identifiant de transition");

  const jira = await startJira(t);
  const reasonFile = join(dir, "reason.txt");
  writeFileSync(reasonFile, "raison de libération");
  const release = await runRecipe(["release", "PROJ-1", reasonFile], jiraEnv(jira.url, { JIRA_TRANSITION_RELEASE: "Inexistante" }));
  assert.equal(release.code, 1);
  assert.equal(jira.calls.labels.length, 0, "pas de mutation de label avant validation de la transition");
  assert.equal(jira.calls.comments.length, 0, "pas de commentaire si la transition est refusée");
});

test("recipeTicketPort : les recettes just tickets-* exécutent la recette de bout en bout", async (t) => {
  const jira = await startJira(t);
  const repo = tempDir(t);
  cpSync(join(kit, "templates/project-base"), repo, { recursive: true, verbatimSymlinks: true });
  const capabilities = {
    kind: "recipe",
    label: "ready-for-agent",
    blockedBy: "Bloqué par :",
    labels: { inProgress: "agent:in-progress", prOpen: "agent:pr-open", failed: "agent:failed" },
    comments: { associations: ["OWNER", "MEMBER", "COLLABORATOR"] },
    recipe: {
      list: "just tickets-list {out}",
      fetch: "just tickets-fetch {ref} {out}",
      isDone: "just tickets-is-done {ref} {out}",
      claim: "just tickets-claim {ref}",
      release: "just tickets-release {ref} {reasonFile}",
      linkPr: "just tickets-link-pr {ref} {url}",
    },
  };
  const env = jiraEnv(jira.url);
  const saved = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, env);
  try {
    const port = recipeTicketPort(capabilities);
    assert.deepEqual(
      (await port.listReady(repo)).map((ticket) => ticket.ref),
      ["PROJ-1", "PROJ-2", "PROJ-3"],
    );
    const ticket = await port.fetch(repo, "PROJ-1");
    assert.equal(ticket.title, "Premier ticket prêt");
    assert.equal(ticket.url, `${jira.url}/browse/PROJ-1`);
    assert.equal(await port.isDone(repo, ticket), false);
    await port.claim(repo, ticket);
    assert.deepEqual(jira.calls.labels.at(-1).labels, ["agent:in-progress"]);
    await port.release(repo, ticket, "raison du port");
    assert.deepEqual(jira.calls.labels.at(-1).labels, ["ready-for-agent"]);
    assert.match(jira.calls.comments.at(-1).body, /raison du port/);
    await port.linkPr(repo, ticket, "https://forge.example/PROJ-1/pr/9");
    assert.deepEqual(jira.calls.labels.at(-1).labels, ["agent:pr-open"]);
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("AC-5 : l'exemple documenté de harness.json passe just check-contract sur le socle", async (t) => {
  const repo = tempDir(t);
  cpSync(join(kit, "templates/project-base"), repo, { recursive: true, verbatimSymlinks: true });

  const markdown = readFileSync(doc, "utf8");
  const example = /```json\n([\s\S]*?)```/.exec(markdown)?.[1];
  assert.ok(example, "la documentation doit contenir un bloc ```json pour harness.json");
  writeFileSync(join(repo, "harness.json"), example);

  const contract = await validateProjectContract(repo);
  assert.deepEqual(contract.errors, []);
  assert.equal(contract.ok, true);

  const just = await runProcess("just", ["check-contract", repo], { cwd: kit });
  assert.equal(just.code, 0, just.stderr);
  assert.match(just.stdout, /ok\s+contract/);
});

test("linkPr : retire agent:in-progress et ready-for-agent en posant agent:pr-open, même sans claim (AC-3)", async (t) => {
  const issue = (key, labels) => ({
    key,
    fields: {
      summary: key,
      description: "",
      created: "2026-11-01T09:00:00.000+0000",
      labels,
      status: { name: "To Do", statusCategory: { key: "new" } },
      issuelinks: [],
    },
  });
  const jira = await startJira(t, {
    issues: [
      issue("PROJ-1", ["ready-for-agent", "backend"]),
      issue("PROJ-2", ["agent:in-progress", "backend"]),
    ],
  });
  const env = jiraEnv(jira.url);

  const withoutClaim = await runRecipe(["linkPr", "PROJ-1", "https://forge.example/PROJ-1/pr/1"], env);
  assert.equal(withoutClaim.code, 0, withoutClaim.stderr);
  assert.deepEqual(jira.calls.labels.at(-1), {
    key: "PROJ-1",
    labels: ["backend", "agent:pr-open"],
  });

  const afterClaim = await runRecipe(["linkPr", "PROJ-2", "https://forge.example/PROJ-2/pr/2"], env);
  assert.equal(afterClaim.code, 0, afterClaim.stderr);
  assert.deepEqual(jira.calls.labels.at(-1), {
    key: "PROJ-2",
    labels: ["backend", "agent:pr-open"],
  });
});
