#!/usr/bin/env node
// Veille des nouveautés (#397) : lit le journal local `after-merge` et complète avec les commits
// visibles du dépôt courant. Sans LLM, sans réseau, aucune écriture dans le dépôt ; le curseur
// « vu » par Projet vit dans l'état runtime du Home et n'avance qu'avec `--ack`.
import { readJournal, readRepoCommits, renderWhatsNewText, runWhatsNew } from "../harness/whats-new.ts";

const USAGE = "usage : just whats-new [--project <nom>] [--all] [--ack] [--json]";

const failUsage = (message) => {
  if (message) console.error(`FAIL whats-new : ${message}`);
  console.error(USAGE);
  process.exit(2);
};

const args = process.argv.slice(2);
let project;
let all = false;
let ack = false;
let json = false;
for (let index = 0; index < args.length; index++) {
  const arg = args[index];
  if (arg === "-h" || arg === "--help") {
    console.log(USAGE);
    process.exit(0);
  }
  if (arg === "--all") {
    all = true;
    continue;
  }
  if (arg === "--ack") {
    ack = true;
    continue;
  }
  if (arg === "--json") {
    json = true;
    continue;
  }
  if (arg === "--project") {
    const value = args[index + 1];
    if (value === undefined || value.trim() === "" || value.startsWith("-")) {
      failUsage("--project exige un nom de Projet");
    }
    project = value;
    index++;
    continue;
  }
  if (arg !== undefined && arg.startsWith("-")) failUsage(`option inconnue : ${arg}`);
  failUsage(`argument inattendu : ${arg ?? ""}`);
}

try {
  const journal = readJournal();
  const commits = readRepoCommits(process.cwd());
  const report = runWhatsNew({
    journal,
    commits,
    ...(project === undefined ? {} : { project }),
    all,
    ack,
  });
  if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else process.stdout.write(renderWhatsNewText(report));
  process.exit(report.state === "journal-absent" ? 3 : 0);
} catch (error) {
  console.error(`FAIL whats-new : ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
