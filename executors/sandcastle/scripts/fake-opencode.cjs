#!/usr/bin/env node
/**
 * Faux `opencode` des tests réels de `just check-executor` : il ne parle à aucun modèle, mais il
 * exerce le vrai CLI, les vraies sessions et les vrais commits dans la Cage. Il refuse tout
 * `--variant` (OpenCode 2.4) et exige le proxy vivant, ce qui prouve qu'il est relancé entre deux
 * tours.
 */
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const args = process.argv.slice(2);

const json = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const fail = (message) => {
  process.stderr.write(`${message}\n`);
  process.exit(2);
};

if (args[0] === "--version") {
  process.stdout.write("2.4.2\n");
  process.exit(0);
}

if (args[0] === "session" && args[1] === "export") {
  const id = args[2];
  json({ id, messages: [{ role: "assistant", content: "session de test" }] });
  process.exit(0);
}

if (args[0] === "session" && args[1] === "import") {
  const file = args[2];
  if (!fs.existsSync(file)) fail(`session import : fichier absent ${file}`);
  process.exit(0);
}

if (args[0] === "run") {
  const modelAt = args.indexOf("--model");
  const model = modelAt === -1 ? "" : args[modelAt + 1];
  if (args.includes("--variant")) fail("--variant refusé par OpenCode 2.4");
  const resume = args.includes("--session");
  const promptAt = args.indexOf("--");
  const prompt = promptAt === -1 ? "" : args.slice(promptAt + 1).join(" ");

  if (!fs.existsSync("/run/egress/proxy.sock")) fail("proxy absent : la Cage n'a pas de porte réseau");
  const repo = process.cwd();
  if (!fs.existsSync(path.join(repo, "src"))) fail(`dépôt absent dans la Cage : ${repo}`);

  const state = path.join(repo, "src/state.txt");
  const note = path.join(repo, "src/note.txt");
  const summary = { summary: "premier jet", model, resumed: resume };
  if (!resume) {
    fs.writeFileSync(state, "broken\n");
    fs.writeFileSync(note, "premier jet\n");
  } else if (prompt.includes("ask")) {
    summary.summary = "question humaine";
  } else {
    fs.writeFileSync(state, "fixed\n");
    summary.summary = "corrigé";
  }
  try {
    execFileSync("git", ["add", "-A"], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", `agent: ${summary.summary}`], {
      cwd: repo,
      stdio: "ignore",
    });
  } catch {
    // Rien à commiter (tour de question) : la session reste valide.
  }
  json({ type: "step_start", sessionID: "sess-check" });
  json({ type: "text", part: { type: "text", text: `<result>${JSON.stringify(summary)}</result>` } });
  process.exit(0);
}

fail(`arguments opencode inconnus : ${args.join(" ")}`);
