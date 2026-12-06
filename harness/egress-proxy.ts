/**
 * Proxy de sortie des agents (#66) : la seule porte de l'environnement lié vers Internet.
 *
 * Il tourne HORS de la cage, sous un autre utilisateur que l'agent, et écoute sur un socket Unix
 * (activation systemd, ou `--listen <chemin>`). Dans la cage, `systemd-socket-proxyd` relaie
 * `127.0.0.1:<port>` vers ce socket ; les outils de l'agent le reçoivent par `HTTPS_PROXY`.
 *
 * Règles, toutes en échec fermé :
 *   - seule la méthode `CONNECT hôte:443` passe (pas de HTTP en clair, pas d'autre port) ;
 *   - l'hôte est un nom DNS : une IP littérale est refusée (elle contournerait la liste) ;
 *   - le proxy résout lui-même le nom, refuse si UNE des adresses est privée ou locale, puis se
 *     connecte à l'adresse vérifiée (pas de seconde résolution : pas de rebinding DNS) ;
 *   - mode `enforce` : seuls les hôtes de la liste passent ; une liste VIDE coupe tout ;
 *   - mode `observe` : tout hôte public passe, mais chaque hôte hors liste est journalisé
 *     (`would-deny`) pour construire la liste par observation. Les adresses privées restent refusées.
 *
 * Journal : une ligne JSON par demande sur la sortie standard (journald).
 * Les connexions simultanées sont bornées (`server.maxConnections`, défaut 64) : une cage ne peut
 * pas épuiser les descripteurs de l'hôte en ouvrant des tunnels.
 * Aucune dépendance : `node harness/egress-proxy.ts --policy <fichier.json> [--listen <socket>]`.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { readFileSync } from "node:fs";
import { BlockList, connect, createServer, isIP, type Server, type Socket } from "node:net";
import { networkInterfaces } from "node:os";

export type EgressMode = "observe" | "enforce";
export const EGRESS_MODES: ReadonlyArray<EgressMode> = ["observe", "enforce"];
export interface EgressPolicy {
  readonly mode: EgressMode;
  /** Noms exacts (`registry.npmjs.org`) ou suffixes (`*.opencode.ai`, qui n'inclut pas `opencode.ai`). */
  readonly allow: ReadonlyArray<string>;
}
export type Decision = "allow" | "would-deny" | "deny";
export interface EgressEvent {
  readonly host: string;
  readonly port: number;
  readonly decision: Decision;
  readonly reason: string;
  readonly address?: string;
}
export type Lookup = (host: string) => Promise<ReadonlyArray<{ readonly address: string; readonly family: number }>>;

/** Plages jamais joignables : loopback, RFC1918, CGNAT/Tailscale, link-local et métadonnées, multicast… */
const PRIVATE_V4 = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const;
/** IPv6 : non spécifiée, loopback, ULA (Tailscale fd7a:), link-local, multicast, et les plages qui embarquent une IPv4. */
const PRIVATE_V6 = [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64],
  ["2001::", 32], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const;

const privateRanges = (): BlockList => {
  const list = new BlockList();
  for (const [net, prefix] of PRIVATE_V4) list.addSubnet(net, prefix, "ipv4");
  for (const [net, prefix] of PRIVATE_V6) list.addSubnet(net, prefix, "ipv6");
  return list;
};
const PRIVATE = privateRanges();

/** Adresses des interfaces de l'hôte : son IP publique joint les services de l'humain. */
export const localAddresses = (): Array<string> =>
  Object.values(networkInterfaces())
    .flat()
    .filter((i) => i !== undefined)
    .map((i) => i!.address.split("%")[0]!.toLowerCase());

/** Vrai si l'adresse ne doit jamais être jointe (privée, locale, mal formée). */
export const isForbiddenAddress = (address: string, local: ReadonlyArray<string> = []): boolean => {
  const ip = address.toLowerCase();
  const family = isIP(ip);
  if (family === 0) return true;
  if (local.includes(ip)) return true;
  // ::ffff:a.b.c.d (IPv4 mappée) : refusée en bloc. Pas dans la BlockList, qui y rangerait toute IPv4.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped !== null) return true;
  return PRIVATE.check(ip, family === 4 ? "ipv4" : "ipv6");
};

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Un nom DNS valide en minuscules, sans point final, et pas une IP. */
export const isHostname = (host: string): boolean => HOSTNAME.test(host) && isIP(host) === 0 && !/^[0-9.]+$/.test(host);

/** Liste : `a.b` = exact ; `*.b` = tout sous-domaine de `b` (pas `b` lui-même). */
export const hostAllowed = (host: string, allow: ReadonlyArray<string>): boolean =>
  allow.some((rule) => {
    const r = rule.toLowerCase();
    return r.startsWith("*.") ? host.endsWith(r.slice(1)) && host.length > r.length - 1 : host === r;
  });

/** Valide une politique lue sur disque ; une politique douteuse est une erreur, jamais « tout ouvert ». */
export const parsePolicy = (raw: string): EgressPolicy => {
  const parsed = JSON.parse(raw) as { mode?: unknown; allow?: unknown };
  if (!EGRESS_MODES.includes(parsed.mode as EgressMode)) throw new Error(`mode inconnu : ${JSON.stringify(parsed.mode)} (attendu ${EGRESS_MODES.join(" | ")})`);
  if (!Array.isArray(parsed.allow)) throw new Error("allow doit être une liste");
  for (const rule of parsed.allow) {
    const name = typeof rule === "string" && rule.startsWith("*.") ? rule.slice(2) : rule;
    if (typeof name !== "string" || !isHostname(name)) throw new Error(`hôte invalide dans allow : ${JSON.stringify(rule)}`);
  }
  return { mode: parsed.mode as EgressMode, allow: parsed.allow as Array<string> };
};

/** Décide d'une demande AVANT résolution : méthode, port, forme du nom, liste. */
export const decideTarget = (policy: EgressPolicy, method: string, target: string): EgressEvent => {
  const m = /^([^:\s]+):(\d{1,5})$/.exec(target);
  const host = (m?.[1] ?? target).toLowerCase();
  const port = Number(m?.[2] ?? 0);
  const deny = (reason: string): EgressEvent => ({ host, port, decision: "deny", reason });
  if (method !== "CONNECT") return deny(`méthode ${method} refusée (CONNECT seulement)`);
  if (m === null) return deny("cible mal formée");
  if (port !== 443) return deny(`port ${port} refusé (443 seulement)`);
  if (!isHostname(host)) return deny("nom d'hôte requis (IP littérale ou nom invalide)");
  if (hostAllowed(host, policy.allow)) return { host, port, decision: "allow", reason: "liste" };
  if (policy.mode === "observe") return { host, port, decision: "would-deny", reason: "hors liste (observation)" };
  return deny("hors liste");
};

/** Résout et choisit l'adresse à joindre ; refuse si une seule adresse est interdite. */
export const resolveTarget = async (host: string, lookup: Lookup, local: ReadonlyArray<string>): Promise<{ address?: string; reason?: string }> => {
  let addresses: ReadonlyArray<{ address: string }>;
  try {
    addresses = await lookup(host);
  } catch (error) {
    return { reason: `résolution impossible (${(error as NodeJS.ErrnoException).code ?? "?"})` };
  }
  if (addresses.length === 0) return { reason: "aucune adresse" };
  const bad = addresses.find((a) => isForbiddenAddress(a.address, local));
  if (bad !== undefined) return { reason: `adresse privée ou locale : ${bad.address}` };
  return { address: addresses[0]!.address };
};

export interface ProxyOptions {
  readonly policy: EgressPolicy;
  readonly lookup?: Lookup;
  readonly local?: () => ReadonlyArray<string>;
  readonly log?: (event: EgressEvent) => void;
  /** Ouvre la connexion vers l'adresse vérifiée (tests : un faux serveur local). */
  readonly dial?: (address: string, port: number) => Socket;
  /** Connexions simultanées ; au-delà, la nouvelle connexion est coupée. */
  readonly maxConnections?: number;
}

/** Plafond par défaut : assez pour un run, borné pour qu'une cage ne tarisse pas l'hôte. */
export const DEFAULT_MAX_CONNECTIONS = 64;
const MAX_HEAD = 8 * 1024;
const defaultLookup: Lookup = (host) => dnsLookup(host, { all: true, verbatim: true });

const reply = (socket: Socket, status: string) => {
  socket.end(`HTTP/1.1 ${status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
};

export const createEgressProxy = (options: ProxyOptions): Server => {
  const lookup = options.lookup ?? defaultLookup;
  const local = options.local ?? localAddresses;
  const dial = options.dial ?? ((host: string, port: number) => connect({ host, port }));
  const log = options.log ?? ((e: EgressEvent) => console.log(JSON.stringify({ t: new Date().toISOString(), ...e })));
  const server = createServer((client) => {
    client.setTimeout(30_000, () => client.destroy());
    client.on("error", () => client.destroy());
    let head = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) {
        if (head.length > MAX_HEAD) reply(client, "431 Request Header Fields Too Large");
        return;
      }
      client.off("data", onData);
      client.pause();
      const [method = "", target = ""] = head.subarray(0, head.indexOf("\r\n")).toString("latin1").split(" ");
      const rest = head.subarray(end + 4);
      void handle(method, target, rest);
    };
    const handle = async (method: string, target: string, rest: Buffer) => {
      const first = decideTarget(options.policy, method, target);
      if (first.decision === "deny") {
        log(first);
        return reply(client, method === "CONNECT" ? "403 Forbidden" : "405 Method Not Allowed");
      }
      const { address, reason } = await resolveTarget(first.host, lookup, local());
      if (address === undefined) {
        log({ ...first, decision: "deny", reason: reason ?? "?" });
        return reply(client, "403 Forbidden");
      }
      log({ ...first, address });
      const upstream = dial(address, first.port);
      upstream.setTimeout(10_000, () => upstream.destroy(new Error("timeout")));
      let connected = false;
      upstream.once("connect", () => {
        connected = true;
        upstream.setTimeout(0);
        client.setTimeout(0);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (rest.length > 0) upstream.write(rest);
        client.pipe(upstream).pipe(client);
        client.resume();
      });
      upstream.on("error", () => {
        if (!connected) reply(client, "502 Bad Gateway");
        else client.destroy();
      });
      client.on("close", () => upstream.destroy());
      upstream.on("close", () => client.destroy());
    };
    client.on("data", onData);
  });
  server.maxConnections = options.maxConnections ?? DEFAULT_MAX_CONNECTIONS;
  return server;
};

/** Point d'entrée : `--policy <fichier>` obligatoire ; écoute le socket systemd (LISTEN_FDS) ou `--listen`. */
const main = () => {
  const args = process.argv.slice(2);
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
  };
  const policyPath = opt("--policy");
  if (policyPath === undefined) {
    console.error("usage : egress-proxy.ts --policy <fichier.json> [--listen <socket|127.0.0.1:port>]");
    process.exit(2);
  }
  const policy = parsePolicy(readFileSync(policyPath, "utf8"));
  const server = createEgressProxy({ policy });
  const listen = opt("--listen");
  if (process.env.LISTEN_FDS === "1" && process.env.LISTEN_PID === String(process.pid)) server.listen({ fd: 3 });
  else if (listen?.includes(":") === true) server.listen(Number(listen.split(":")[1]), listen.split(":")[0]);
  else if (listen !== undefined) server.listen(listen);
  else {
    console.error("aucun socket : ni activation systemd ni --listen");
    process.exit(2);
  }
  server.on("listening", () => console.error(`egress-proxy prêt : mode ${policy.mode}, ${policy.allow.length} hôte(s) autorisé(s)`));
};

if (import.meta.main) main();
