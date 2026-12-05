# Spike n° 2 — Seam C : Sandcastle appelé depuis un `step()` T3

**Statut :** spike terminé. Les **six tests à résultat oui/non sont verts**. Il reste quatre
contournements à porter dans l'exécuteur, plus une correction du premier spike (mémoire).
**Date :** 2026-12-05 (le même soir que le spike n° 1, `2026-12-05-sandcastle.md`)
**Versions :** `@ai-hero/sandcastle@0.19.0` (épinglé, sans `^`), `@opencode/cli@2.4.2`, modèle
**`opencode-go/deepseek-v4.1-flash#max`** (payant, avec une clé dédiée), T3 `0.1.14-nightly`
**Origine :** revue critique de Gemini sur le spike n° 1. Le seam C, la reprise de session entre
cages et `opencode-go` n'avaient pas été mesurés, et plusieurs angles morts de sécurité avaient été
relevés. Les arbitrages humains du 2026-12-05 :
- pas de vue en direct dans T3 pour les runs autonomes ;
- un clone jetable par run ;
- des images Docker plutôt que la cage systemd ;
- `wip: 1` pour maisonnee ;
- **Q8 strict** : le gate tourne hors réseau ;
- un adapter isolé avec une version figée.

## Montage (corrige le spike n° 1)

```text
step() T3 (adapter, sans dépendance)          ─ execFile(node runner.mjs) · JSON stdin → dernière ligne JSON stdout
  runner externe (package.json, sandcastle 0.19.0 épinglé)
    balayage : docker rm -f des conteneurs label agent-kit.run=<run>, agent-kit.step=<op>
    proxy de sortie SUR L'HÔTE (egress-proxy.ts tel quel) ─ socket Unix $XDG_RUNTIME_DIR/…/<run>/p.sock
    createSandbox(docker, network: none, capDrop ALL + CHOWN, no-new-privileges, --init, memory, pidsLimit, labels)
      montages ro : auth.json dédié (opencode-go seul), dossier du socket, relais
      relais dans la cage : 127.0.0.1:3128 → /run/egress/p.sock (seule porte réseau)
      run(opencode)  → balise <result>{json}</result> extraite et validée par le runner
      gate : proxy arrêté → just … (aucun réseau) → proxy relancé
      run(resumeSession, stderr du gate) → gate → …
    close() ; seul le clone jetable reste sur disque
  récolte : git bundle base..HEAD dans la cage → copie d'un fichier régulier (lstat) → git fetch <bundle> sur l'hôte
```

## Résultats

| # | Test | Résultat |
| :--- | :--- | :--- |
| 1 | **Un `step()` T3 réel** appelle le runner : implement → **gate rouge forcé** → correction (même session) → gate vert → récolte | ✅ Run `spike2-sandcastle` **completed en 43 s**. La sortie `{base, head, sessionId, attempts[], output{summary, files}}` est validée par le schéma T3 du step. Le workflow a été pris en compte **sans redémarrer T3** (nouveau nom). |
| 1b | Sortie structurée sans `output` (absent de `sandbox.run()`) | ✅ Le runner extrait la dernière balise `<result>` et valide son schéma. Si elle est invalide, une correction est demandée dans la même session. |
| 2 | **Reprise de session après `close()`** et une nouvelle cage sur le même clone | ✅ L'agent cite le fichier, ses deux lignes et la cause de l'échec du premier gate, sans relire le dépôt (`Resuming session` apparaît dans le log de Sandcastle). |
| 3 | **Modèle `opencode-go` payant**, `auth.json` dédié (clé `opencode-go` seule, 0600, en lecture seule) | ✅ Il n'a fallu que `models.opencode.ai` et `opencode.ai` : la politique `enforce` actuelle suffit. Les 3 autres fournisseurs du fichier personnel ne sont plus exposés. |
| 4 | **Récolte par `git bundle`** | ✅ Bundle en 2,0 s (733 octets), puis `git bundle verify` et `git fetch <bundle>` en 57 ms dans un dépôt hôte simulé. L'hôte n'exécute jamais git dans le `.git` du clone. |
| 5a | **Gate hors réseau (Q8 strict)** | ✅ Pendant le gate, le CONNECT via le relais échoue (`ECONNRESET`) et le DNS aussi (`EAI_AGAIN`). `just check` complet d'agent-kit est vert hors réseau en 64 s. |
| 5b | **`risk.mjs` dans la cage** (maisonnee) | ✅ `{"risk":"low","autoMerge":true,…}` hors réseau. Le trou M6 de `blastRadius` est fermé. |
| 5c | **SSRF vers l'hôte** via le proxy désormais sur l'hôte, en mode `observe` | ✅ Refusés : `89.167.100.58.nip.io` (IP publique de l'hôte), `100.67.135.98.nip.io` (Tailnet), `172-17-0-1.nip.io` (docker0), l'IP littérale et le port 22. Seul un hôte public non listé passe, en `would-deny` (mode observation). |
| 5d | **Isolation entre cages** | ✅ Par construction : `network: none` sur chaque cage, donc pas de réseau commun, ni de passerelle, ni de trafic entre cages. Les orphelins sont gérés : après un `SIGKILL` du runner, la relance du même (run, étape) supprime le conteneur restant. Aucun proxy orphelin n'est resté. |
| 6 | **RAM, 2 gates agent-kit en parallèle** | ⚠️ **Pic cumulé d'environ 1,6 Go**, échantillonné toutes les ~1 s par label. Le chiffre de **260 Mo du spike n° 1 était faux** (échantillonnage trop lâche). Il faut donc compter environ 0,8 Go par gate agent-kit et environ 1,5 Go par `verify` maisonnee. |

Image : **1,36 Go** sur une base `node:24-bookworm-slim` (3,0 Go au spike n° 1).

## Contournements à porter dans l'exécuteur (découverts en route)

1. **`--variant` refusé par OpenCode 2.4.2.** Le provider `opencode()` de Sandcastle 0.19.0 passe
   `--variant`, et `opencode run` répond `Unrecognized flag: --variant`. Il faut passer la variante
   dans le modèle : `provider/model#max`. Ce n'est pas l'API attendue : un test du runner doit
   l'épingler.
2. **`capDrop: ["ALL"]` casse la création de la cage.** Sandcastle fait un `chown` en root sur les
   dossiers de montage. Il faut ajouter `--cap-add CHOWN`. L'agent tourne en uid 1000 avec
   `no-new-privileges`, donc les capacités restantes ne lui sont pas effectives.
3. **Le chemin du socket Unix doit faire moins de 108 octets.** Le socket va dans
   `$XDG_RUNTIME_DIR/<…>/<run>/` et non dans le dossier du run.
4. **Sandcastle écrit ses bannières (`[Agent] Started…`) sur stdout.** Le contrat du runner doit
   être « la dernière ligne est le JSON ». Un appelant naïf a lu un `sessionId` vide, et la reprise
   est partie sans session.

Et pour les montages : un fichier ne peut être monté que sous le home de la cage (`/home/agent`),
sauf si le dossier parent existe dans l'image.

## Ce qui n'est toujours pas mesuré

- Une **question humaine (`T3.ask`) entre deux étapes**. La reprise entre cages, prouvée au test 2,
  en est la brique, mais le parcours complet n'a pas tourné.
- **Un crash de T3 au milieu d'un `step()`** (seul un crash du runner a été testé).
- **`verify` et `mutate` de maisonnee** via le runner. Les commandes sont prouvées dans la cage au
  spike n° 1, mais pas encore hors réseau ni via le runner.
- **Le relais tourne dans la cage sous l'uid de l'agent.** L'agent peut le tuer, ce qui ne coupe que
  lui-même, ou ouvrir directement le socket monté. Ça ne lui donne rien de plus que le proxy, qui
  reste le point de contrôle.

## Annexe — runner du spike (extrait)

```js
const mkCage = (step) => createSandbox({
  branch: req.branch, cwd: req.clone,
  sandbox: docker({
    imageName: req.image, network: "none", capDrop: ["ALL"], memory: req.memory ?? "1500m", pidsLimit: 512,
    runArgs: ["--security-opt", "no-new-privileges", "--init", "--cap-add", "CHOWN",
              "--label", `agent-kit.run=${req.runId}`, "--label", `agent-kit.step=${step}`],
    env: { HTTPS_PROXY: "http://127.0.0.1:3128", HTTP_PROXY: "http://127.0.0.1:3128", /* identité git */ },
    mounts: [
      { hostPath: req.authFile, sandboxPath: "/home/agent/.local/share/opencode/auth.json", readonly: true },
      { hostPath: egressDir, sandboxPath: "/run/egress", readonly: true },
      { hostPath: join(HERE, "relay.cjs"), sandboxPath: "/home/agent/relay.cjs", readonly: true },
    ],
  }),
  hooks: { sandbox: { onSandboxReady: [{ command: "setsid nohup node /home/agent/relay.cjs /run/egress/p.sock >/tmp/relay.log 2>&1 &" }] } },
});
const agent = opencode("opencode-go/deepseek-v4.1-flash#max", { sessionStorage: { hostSessionsDir: sessions } });
// boucle : run → extract(<result>) → gateOffline() → run({ resumeSession, prompt: stderr du gate }) …
const gateOffline = async (sb) => { await proxyDown(); const g = await sb.exec(`${req.gate} …`); await proxyUp(); return g; };
```

Relais (dans la cage) :

```js
const net = require("node:net");
net.createServer((c) => { const u = net.connect(process.argv[2]); c.pipe(u).pipe(c); u.on("error", () => c.destroy()); c.on("error", () => u.destroy()); })
  .listen(3128, "127.0.0.1");
```

Step T3 (adapter sans dépendance) :

```ts
const call = (req) => Effect.tryPromise({ try: () => new Promise((resolve, reject) => {
  const p = execFile("node", [RUNNER], { maxBuffer: 16 << 20, timeout: 30 * 60_000 }, (err, stdout) => {
    const last = stdout.trim().split("\n").pop() ?? ""; if (err && !last.startsWith("{")) return reject(err); resolve(last); });
  p.stdin?.end(JSON.stringify(req)); }), catch: (e) => (e instanceof Error ? e : new Error(String(e))) });
const loop = yield* step("sandcastle-loop", { returns: Loop }, Effect.map(call(req), parseOrThrow));
```

## Nettoyage

Fait :
- la copie de la clé est détruite (`shred`) ;
- le workflow jetable est retiré de `~/.t3/workflows/` ;
- l'image, les conteneurs, les clones et les sockets sont supprimés.
