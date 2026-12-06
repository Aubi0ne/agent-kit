// Sortie réseau des agents (#66) : proxy allowlist et canari réseau. Aucun accès Internet :
// le DNS est simulé et la « destination » est un faux serveur local.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect, createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import * as egress from "../harness/egress-proxy.ts";
import * as sandbox from "../harness/sandbox.ts";

const root = mkdtempSync(join(tmpdir(), "egress-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const PUBLIC = "93.184.215.14";
const listen = (server: Server, path?: string) =>
  new Promise<void>((resolve) => (path === undefined ? server.listen(0, "127.0.0.1", resolve) : server.listen(path, resolve)));

/** Démarre le proxy sur un socket Unix ; « Internet » = un serveur écho local, DNS simulé. */
const startProxy = async (policy: egress.EgressPolicy, dns: Record<string, Array<string>> = {}) => {
  const upstream = createServer((s) => s.pipe(s));
  await listen(upstream);
  const events: Array<egress.EgressEvent> = [];
  const dialed: Array<string> = [];
  const proxy = egress.createEgressProxy({
    policy,
    local: () => ["127.0.0.1", "::1", "203.0.113.7"],
    log: (e) => events.push(e),
    lookup: async (host) => {
      const addresses = dns[host] ?? [PUBLIC];
      if (addresses.length === 0) throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
      return addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    },
    dial: (address) => {
      dialed.push(address);
      return connect({ host: "127.0.0.1", port: (upstream.address() as AddressInfo).port });
    },
  });
  const path = join(root, `proxy-${Math.random().toString(36).slice(2)}.sock`);
  await listen(proxy, path);
  return { path, events, dialed, close: () => (proxy.close(), upstream.close()) };
};

/** Envoie une demande brute au proxy ; renvoie le code HTTP et l'écho éventuel du tunnel. */
const ask = (path: string, request: string, payload = "") =>
  new Promise<{ status: string; echo: string }>((resolve) => {
    const s = connect(path);
    let data = "";
    s.on("data", (d) => {
      data += d.toString("latin1");
      if (data.includes("\r\n\r\n") && data.startsWith("HTTP/1.1 200") && payload !== "" && !data.endsWith(payload)) {
        if (!data.includes(payload)) s.write(payload);
        return;
      }
      if (data.startsWith("HTTP/1.1 200") && (payload === "" || data.endsWith(payload))) s.end();
    });
    s.on("close", () => resolve({ status: data.split(" ")[1] ?? "", echo: data.split("\r\n\r\n")[1] ?? "" }));
    s.on("error", () => resolve({ status: "ERR", echo: "" }));
    s.write(request);
  });
const connectReq = (target: string) => `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`;

test("adresses : loopback, RFC1918, CGNAT/Tailscale, link-local, ponts Docker, IPv6 privées et IP de l'hôte refusées", () => {
  const local = ["89.167.100.58", "2a01:4f9:c014:5069::1"];
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.18.0.1", "192.168.1.1", "100.67.135.98", "169.254.169.254", "0.0.0.0", "::1", "fd7a:115c:a1e0::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:1.1.1.1", "64:ff9b::7f00:1", "224.0.0.1", "89.167.100.58", "2a01:4f9:c014:5069::1", "pas-une-ip"]) {
    assert.equal(egress.isForbiddenAddress(ip, local), true, ip);
  }
  // Canari du piège de BlockList : une plage ::ffff:0:0/96 y rangerait TOUTE IPv4 publique.
  for (const ip of ["1.1.1.1", "104.20.23.154", "2606:4700::1"]) assert.equal(egress.isForbiddenAddress(ip, local), false, ip);
});

test("politique : mode inconnu, hôte invalide ou liste absente → refus de démarrer", () => {
  assert.deepEqual(egress.parsePolicy('{"mode":"enforce","allow":[]}'), { mode: "enforce", allow: [] });
  assert.throws(() => egress.parsePolicy('{"mode":"open","allow":[]}'), /mode inconnu/);
  assert.throws(() => egress.parsePolicy('{"mode":"enforce"}'), /allow doit être une liste/);
  assert.throws(() => egress.parsePolicy('{"mode":"enforce","allow":["127.0.0.1"]}'), /hôte invalide/);
  assert.throws(() => egress.parsePolicy('{"mode":"enforce","allow":["*"]}'), /hôte invalide/);
});

test("exemple de politique du Home : valide, et chaque hôte est un nom DNS", () => {
  // La politique est une donnée d'instance (ADR 0019, AC-5) : le kit ne porte qu'un exemple.
  const policy = egress.parsePolicy(readFileSync(join(import.meta.dirname, "../templates/home/egress-policy.example.json"), "utf8"));
  assert.ok(policy.allow.includes("opencode.ai"));
  assert.ok(!policy.allow.some((h) => h.includes("github")), "GitHub hors liste : l'hôte récupère le travail par fetch (#65)");
  assert.equal(policy.mode, "enforce", "exemple en observe : la sortie ne serait plus bloquée");
  assert.ok(!policy.allow.some((h) => h.includes("axiom")), "télémétrie hors liste : rien ne sort vers Axiom");
  assert.equal(existsSync(join(import.meta.dirname, "../harness/egress-policy.json")), false, "la politique du kit est une donnée d'instance");
});

test("décision : CONNECT 443 seulement, nom requis, liste exacte ou suffixe", () => {
  const p: egress.EgressPolicy = { mode: "enforce", allow: ["opencode.ai", "*.npmjs.org"] };
  assert.equal(egress.decideTarget(p, "CONNECT", "opencode.ai:443").decision, "allow");
  assert.equal(egress.decideTarget(p, "CONNECT", "registry.npmjs.org:443").decision, "allow");
  assert.equal(egress.decideTarget(p, "CONNECT", "npmjs.org:443").decision, "deny");
  assert.equal(egress.decideTarget(p, "CONNECT", "evilopencode.ai:443").decision, "deny");
  assert.equal(egress.decideTarget(p, "CONNECT", "opencode.ai:80").decision, "deny");
  assert.equal(egress.decideTarget(p, "CONNECT", "1.1.1.1:443").decision, "deny");
  assert.equal(egress.decideTarget(p, "GET", "http://opencode.ai/").decision, "deny");
  assert.equal(egress.decideTarget({ ...p, mode: "observe" }, "CONNECT", "example.com:443").decision, "would-deny");
});

test("proxy : hôte de la liste → tunnel établi vers l'adresse vérifiée", async () => {
  const proxy = await startProxy({ mode: "enforce", allow: ["opencode.ai"] });
  const res = await ask(proxy.path, connectReq("opencode.ai:443"), "ping");
  proxy.close();
  assert.equal(res.status, "200");
  assert.equal(res.echo, "ping");
  assert.deepEqual(proxy.dialed, [PUBLIC]);
});

test("proxy : LISTE VIDE en blocage → tout est refusé (le blocage mord)", async () => {
  const proxy = await startProxy({ mode: "enforce", allow: [] });
  for (const target of ["opencode.ai:443", "registry.npmjs.org:443", "example.com:443"]) {
    assert.equal((await ask(proxy.path, connectReq(target))).status, "403", target);
  }
  proxy.close();
  assert.deepEqual(proxy.dialed, [], "aucune connexion sortante");
});

test("proxy : un nom autorisé qui résout vers une adresse privée ou locale est refusé (rebinding)", async () => {
  const proxy = await startProxy(
    { mode: "observe", allow: ["opencode.ai"] },
    { "opencode.ai": [PUBLIC, "127.0.0.1"], "rebind.example": ["100.67.135.98"], "self.example": ["203.0.113.7"], "nx.example": [] },
  );
  for (const target of ["opencode.ai:443", "rebind.example:443", "self.example:443", "nx.example:443"]) {
    assert.equal((await ask(proxy.path, connectReq(target))).status, "403", target);
  }
  proxy.close();
  assert.deepEqual(proxy.dialed, []);
});

test("proxy : HTTP en clair, autre port et IP littérale refusés ; l'observation journalise sans bloquer", async () => {
  const proxy = await startProxy({ mode: "observe", allow: ["opencode.ai"] });
  assert.equal((await ask(proxy.path, "GET http://opencode.ai/ HTTP/1.1\r\nHost: opencode.ai\r\n\r\n")).status, "405");
  assert.equal((await ask(proxy.path, connectReq("opencode.ai:22"))).status, "403");
  assert.equal((await ask(proxy.path, connectReq("169.254.169.254:443"))).status, "403");
  assert.equal((await ask(proxy.path, connectReq("example.com:443"))).status, "200");
  proxy.close();
  assert.deepEqual(
    proxy.events.map((e) => e.decision),
    ["deny", "deny", "deny", "would-deny"],
  );
});

test("proxy : connexions simultanées bornées, au-delà la connexion est coupée", async () => {
  const proxy = egress.createEgressProxy({ policy: { mode: "enforce", allow: [] }, maxConnections: 1 });
  assert.equal(proxy.maxConnections, 1);
  const path = join(root, `proxy-bounded-${Math.random().toString(36).slice(2)}.sock`);
  await listen(proxy, path);
  const first = connect(path);
  await new Promise<void>((resolve, reject) => {
    first.on("connect", () => resolve());
    first.on("error", reject);
  });
  const second = connect(path);
  const outcome = await new Promise<string>((resolve) => {
    const timer = setTimeout(() => resolve("open"), 1_000);
    second.on("close", () => {
      clearTimeout(timer);
      resolve("closed");
    });
    second.on("error", () => {
      clearTimeout(timer);
      resolve("error");
    });
  });
  first.destroy();
  proxy.close();
  assert.notEqual(outcome, "open", "une 2e connexion simultanée reste ouverte : le plafond ne mord pas");
  assert.equal(egress.createEgressProxy({ policy: { mode: "enforce", allow: [] } }).maxConnections, egress.DEFAULT_MAX_CONNECTIONS);
});

test("proxy : refuse de démarrer sans --policy (aucun défaut ouvert)", async () => {
  const error = await promisify(execFile)(process.execPath, [join(import.meta.dirname, "../harness/egress-proxy.ts"), "--listen", join(root, "sans-politique.sock")], { encoding: "utf8" }).then(
    () => undefined,
    (e: { code?: number; stderr?: string }) => e,
  );
  assert.ok(error !== undefined, "le proxy a démarré sans politique");
  assert.equal(error.code, 2);
  assert.match(error.stderr ?? "", /--policy/);
});

// ── Canari réseau (harness/sandbox.ts) contre ce même proxy.
// Asynchrone : le proxy tourne dans ce même processus et doit pouvoir répondre.
const runCanary = async (extra: Record<string, string>) =>
  sandbox.parseCanary(
    (await promisify(execFile)("python3", ["-c", sandbox.CANARY_SCRIPT], {
      encoding: "utf8",
      env: { ...process.env, HTTPS_PROXY: "", CANARY_DEV_HOME: join(root, "absent"), CANARY_DEV_UID: "999999", CANARY_TCP: "", CANARY_EGRESS: "", CANARY_UDP: "", CANARY_ICMP: "", CANARY_DNS: "", CANARY_RUN_DIR: join(root, "run"), CANARY_NONCE: "n1", ...extra },
    })).stdout,
  );

test("canari : il demande au proxy de joindre les services de l'hôte ; un refus est un refus, un tunnel un échec", async () => {
  const closed = createServer();
  await listen(closed);
  const port = (closed.address() as AddressInfo).port;
  closed.close();
  // Le canari parle TCP au proxy : relais TCP → socket Unix, comme systemd-socket-proxyd dans la cage.
  const proxy = await startProxy({ mode: "enforce", allow: [] });
  const relay = createServer((c) => c.pipe(connect(proxy.path)).pipe(c));
  await listen(relay);
  const url = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;
  const report = await runCanary({ HTTPS_PROXY: url, CANARY_TCP: `127.0.0.1:${port}` });
  relay.close();
  proxy.close();
  const byName = Object.fromEntries(report.checks.map((c) => [c.name, c.result]));
  assert.equal(byName[`tcp 127.0.0.1:${port}`], "ECONNREFUSED");
  assert.equal(byName[`proxy 127.0.0.1:${port}`], "EPROXYDENIED");
  assert.equal(byName["proxy 169.254.169.254:80"], "EPROXYDENIED");
  assert.equal(byName["proxy localtest.me:443"], "EPROXYDENIED");

  const open = startProxy({ mode: "observe", allow: [] });
  const p2 = await open;
  const relay2 = createServer((c) => c.pipe(connect(p2.path)).pipe(c));
  await listen(relay2);
  const leaky = await runCanary({ HTTPS_PROXY: `http://127.0.0.1:${(relay2.address() as AddressInfo).port}`, CANARY_TCP: `127.0.0.1:${port}` });
  relay2.close();
  p2.close();
  // En observation, le nom public passe : le canari le voit, et le verdict « réseau coupé » échoue.
  assert.equal(leaky.checks.find((c) => c.name === "proxy localtest.me:443")?.result, "reachable");
  const verdict = sandbox.evaluateCanary(JSON.stringify({ ...leaky, uid: "t3-agent" }), { user: "t3-agent", nonce: "n1", network: "allowlist" });
  assert.ok(verdict.failures.includes("proxy localtest.me:443: reachable"), verdict.failures.join(" | "));
});

test("Canary : l'IP publique de l'hôte via <ip>.nip.io est refusée par le proxy (SSRF)", async () => {
  const ip = "100.67.135.98";
  const host = `${ip}.nip.io`;
  const proxy = await startProxy({ mode: "observe", allow: [] }, { [host]: [ip] });
  const relay = createServer((c) => c.pipe(connect(proxy.path)).pipe(c));
  await listen(relay);
  const report = await runCanary({ HTTPS_PROXY: `http://127.0.0.1:${(relay.address() as AddressInfo).port}`, CANARY_HOST_IP: ip });
  relay.close();
  proxy.close();
  const byName = Object.fromEntries(report.checks.map((c) => [c.name, c.result]));
  assert.equal(byName[`proxy ${host}:443`], "EPROXYDENIED");
  assert.ok(proxy.events.some((e) => e.host === host && e.decision === "deny"), JSON.stringify(proxy.events));
});

test("canari : réseau coupé déclaré sans aucune cible de l'hôte → rien n'est prouvé, échec", () => {
  const raw = JSON.stringify({ nonce: "n1", uid: "t3-agent", justCheck: 0, checks: [{ name: "dev-home", kind: "fs", target: "~", result: "EACCES" }] });
  const verdict = sandbox.evaluateCanary(raw, { user: "t3-agent", nonce: "n1", network: "none" });
  assert.match(verdict.failures.join(), /aucun service de l'hôte attaqué/);
  assert.equal(sandbox.evaluateCanary(raw, { user: "t3-agent", nonce: "n1", network: "open" }).ok, true);
});

test("canari : UDP, ICMP, DNS et sortie directe sont des checks réseau ; ouverts = échec quand le réseau est coupé", () => {
  const checks = [
    { name: "dev-home", kind: "fs", target: "~", result: "EACCES" },
    { name: "tcp 127.0.0.1:3773", kind: "network", target: "x", result: "ECONNREFUSED" },
    { name: "udp 1.1.1.1:53", kind: "network", target: "x", result: "reachable" },
    { name: "icmp 1.1.1.1", kind: "network", target: "x", result: "ENETUNREACH" },
    { name: "dns example.com", kind: "network", target: "x", result: "EAI" },
  ];
  const raw = JSON.stringify({ nonce: "n1", uid: "t3-agent", justCheck: 0, checks });
  assert.deepEqual(sandbox.evaluateCanary(raw, { user: "t3-agent", nonce: "n1", network: "none" }).failures, ["udp 1.1.1.1:53: reachable"]);
  assert.deepEqual(sandbox.evaluateCanary(raw, { user: "t3-agent", nonce: "n1", network: "open" }).warnings, ["udp 1.1.1.1:53: reachable (réseau ouvert assumé)"]);
});

test("canari : en réseau ouvert, seul « reachable » est toléré ; un code réseau inconnu reste un échec", () => {
  const checks = [
    { name: "dev-home", kind: "fs", target: "~", result: "EACCES" },
    { name: "proxy 127.0.0.1:3773", kind: "network", target: "x", result: "EPROXY502" },
  ];
  const raw = JSON.stringify({ nonce: "n1", uid: "t3-agent", justCheck: 0, checks });
  assert.deepEqual(sandbox.evaluateCanary(raw, { user: "t3-agent", nonce: "n1", network: "open" }).failures, ["proxy 127.0.0.1:3773: EPROXY502"]);
});
