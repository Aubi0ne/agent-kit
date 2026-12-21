#!/usr/bin/env node
// Rattache une PR GitHub ouverte à son ticket hors run (`just pr-link <pr> [--issue #N]`).
// Cœur pur : harness/pr-link.ts ; recette : justfile ; refus explicites en code non nul (#335).
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import { readCapabilities } from "../harness/capabilities.ts";
import { forgeOf, readProjects } from "../harness/core.ts";
import { linkPullRequest } from "../harness/pr-link.ts";
import { ticketPort } from "../harness/tickets.ts";

const USAGE = "usage : just pr-link <pr> [--issue #N]";

const failUsage = (message) => {
  if (message) console.error(`FAIL pr-link : ${message}`);
  console.error(USAGE);
  process.exit(1);
};

const args = process.argv.slice(2);
let pr;
let issue;
let repoOption;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "-h" || arg === "--help") {
    console.log(USAGE);
    process.exit(0);
  }
  if (arg === "--issue") {
    const value = args[i + 1];
    if (value === undefined || value.trim() === "" || value.startsWith("-")) failUsage("--issue exige #N");
    issue = value;
    i++;
    continue;
  }
  if (arg === "--repo") {
    const value = args[i + 1];
    if (value === undefined || value.trim() === "" || value.startsWith("-")) failUsage("--repo exige un chemin");
    repoOption = value;
    i++;
    continue;
  }
  if (arg.startsWith("-")) failUsage(`option inconnue : ${arg}`);
  if (pr !== undefined) failUsage(`argument inattendu : ${arg}`);
  pr = arg;
}
if (pr === undefined || pr.trim() === "") failUsage();

const git = (cwd, gitArgs) =>
  execFileSync("git", ["-C", cwd, ...gitArgs], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const findRepo = () => {
  if (repoOption !== undefined) return resolve(repoOption);
  try {
    return git(process.cwd(), ["rev-parse", "--show-toplevel"]);
  } catch {
    return resolve(process.cwd());
  }
};

const samePath = (a, b) => {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return resolve(a) === resolve(b);
  }
};

/** Projet du Home (nom + remote) par chemin réel ou par remote, sinon basename du dépôt. */
const resolveProject = (repo, remote) => {
  let projects = [];
  try {
    projects = readProjects();
  } catch {
    projects = [];
  }
  const byPath = projects.find((project) => samePath(project.path, repo));
  if (byPath !== undefined) return byPath;
  const forge = forgeOf(remote);
  if (forge?.kind === "github") {
    const byRemote = projects.find((project) => {
      const projectForge = forgeOf(project.remote);
      return projectForge?.kind === "github" && projectForge.slug.toLowerCase() === forge.slug.toLowerCase();
    });
    if (byRemote !== undefined) return byRemote;
  }
  return { name: basename(repo), remote };
};

try {
  const repo = findRepo();
  let remote = "";
  try {
    remote = git(repo, ["remote", "get-url", "origin"]);
  } catch {
    remote = "";
  }
  const project = resolveProject(repo, remote);
  remote = remote || project.remote;
  const forge = forgeOf(remote);
  if (forge?.kind !== "github") {
    throw new Error(`forge GitHub requise (remote : ${remote || "aucun"})`);
  }
  const contract = readCapabilities(repo);
  if (!contract.ok || contract.capabilities === undefined) {
    throw new Error(`contrat invalide : ${contract.errors.join(" ; ")}`);
  }
  const port = ticketPort(contract.capabilities.tickets, { slug: forge.slug });
  const result = await linkPullRequest({
    repo,
    project: project.name,
    slug: forge.slug,
    port,
    pr,
    ...(issue === undefined ? {} : { issue }),
  });
  console.log(result.message);
} catch (error) {
  console.error(`FAIL pr-link : ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
