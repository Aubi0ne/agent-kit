/**
 * Récolte (ADR 0019, AC-6) : le dépôt sort par `git bundle base..HEAD`, vérifié puis récupéré sur
 * l'hôte ; les fichiers de preuve passent par une copie qui refuse liens symboliques, fichiers
 * spéciaux, `..` et dépassements de quota. L'hôte ne reçoit que du JSON validé, un bundle et des
 * fichiers réguliers.
 */
import { execFileSync } from "node:child_process";
import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { assertPinnedSha, shellQuote } from "./cage.mjs";

export class HarvestError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "HarvestError";
    this.code = code;
  }
}

const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const outside = (root, path) => path !== root && !path.startsWith(`${root}${sep}`);

const requestPath = (relative) => {
  if (typeof relative !== "string" || relative === "" || isAbsolute(relative)) {
    throw new HarvestError("ETRAVERSAL", `chemin de récolte refusé : ${JSON.stringify(relative)}`);
  }
  if (relative.split(/[\\/]/).includes("..")) {
    throw new HarvestError("ETRAVERSAL", `chemin de récolte remontant le dossier : ${JSON.stringify(relative)}`);
  }
  return relative === "." ? "." : relative.replace(/^\.\//, "");
};

/** Copie un fichier régulier, jamais un lien ni un fichier spécial. */
export const copyRegularFile = (source, dest) => {
  const stat = lstatSync(source);
  if (stat.isSymbolicLink()) throw new HarvestError("ESYMLINK", `lien symbolique refusé : ${source}`);
  if (!stat.isFile()) throw new HarvestError("ESPECIAL", `fichier spécial refusé : ${source}`);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(source, dest, constants.COPYFILE_EXCL);
  return stat.size;
};

export const safeHarvest = ({
  source,
  dest,
  paths = ["."],
  maxFiles = 200,
  maxBytes = 8 * 1024 * 1024,
  merge = false,
}) => {
  if (typeof source !== "string" || !isAbsolute(source)) throw new HarvestError("ESOURCE", "source de récolte absente ou relative");
  if (typeof dest !== "string" || !isAbsolute(dest)) throw new HarvestError("EDEST", "destination de récolte absente ou relative");
  if (!Number.isInteger(maxFiles) || maxFiles < 1) throw new HarvestError("ECOUNT", `quota de fichiers invalide : ${maxFiles}`);
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new HarvestError("ESIZE", `quota d'octets invalide : ${maxBytes}`);
  const root = lstatSync(source);
  if (root.isSymbolicLink()) throw new HarvestError("ESYMLINK", `source de récolte symbolique refusée : ${source}`);
  if (!root.isDirectory()) throw new HarvestError("ESOURCE", `source de récolte n'est pas un dossier : ${source}`);
  let destExisted = false;
  try {
    const stat = lstatSync(dest);
    destExisted = stat.isDirectory();
    if (!merge && stat.isDirectory() && readdirSync(dest).length > 0) {
      throw new HarvestError("EDEST", `destination de récolte non vide : ${dest}`);
    }
  } catch (error) {
    if (error instanceof HarvestError) throw error;
  }
  mkdirSync(dest, { recursive: true });
  const rootDest = resolve(dest);
  let files = 0;
  let bytes = 0;

  const targetStat = (target) => {
    try {
      return lstatSync(target);
    } catch {
      return undefined;
    }
  };

  const copy = (absolute, relative) => {
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new HarvestError("ESYMLINK", `lien symbolique refusé : ${relative}`);
    if (stat.isDirectory()) {
      const target = resolve(rootDest, relative);
      if (outside(rootDest, target)) throw new HarvestError("ETRAVERSAL", `destination hors du dossier : ${relative}`);
      const existing = targetStat(target);
      if (existing?.isSymbolicLink() === true) throw new HarvestError("ESYMLINK", `lien symbolique dans la destination : ${relative}`);
      if (existing !== undefined && !existing.isDirectory()) {
        throw new HarvestError("ESPECIAL", `destination non dossier pour ${relative}`);
      }
      mkdirSync(target, { recursive: true });
      for (const entry of readdirSync(absolute).sort()) copy(join(absolute, entry), join(relative, entry));
      return;
    }
    if (!stat.isFile()) throw new HarvestError("ESPECIAL", `fichier spécial refusé : ${relative}`);
    files += 1;
    bytes += stat.size;
    if (files > maxFiles) throw new HarvestError("ECOUNT", `quota de fichiers dépassé (${maxFiles})`);
    if (bytes > maxBytes) throw new HarvestError("ESIZE", `quota d'octets dépassé (${maxBytes})`);
    const target = resolve(rootDest, relative);
    if (outside(rootDest, target)) throw new HarvestError("ETRAVERSAL", `destination hors du dossier : ${relative}`);
    mkdirSync(dirname(target), { recursive: true });
    const existing = targetStat(target);
    if (existing?.isSymbolicLink() === true) throw new HarvestError("ESYMLINK", `lien symbolique dans la destination : ${relative}`);
    if (existing !== undefined && !existing.isFile()) {
      throw new HarvestError("ESPECIAL", `destination non fichier pour ${relative}`);
    }
    // Sans fusion, un doublon est une erreur ; en fusion, le fichier régulier existant est remplacé.
    copyFileSync(absolute, target, merge && existing !== undefined ? 0 : constants.COPYFILE_EXCL);
  };

  try {
    for (const requested of paths) {
      const relative = requestPath(requested);
      if (relative === ".") {
        for (const entry of readdirSync(source).sort()) copy(join(source, entry), entry);
      } else {
        copy(join(source, relative), relative);
      }
    }
  } catch (error) {
    // Une fusion dans un dossier pré-existant ne doit pas détruire les preuves déjà récoltées.
    if (!destExisted) rmSync(dest, { recursive: true, force: true });
    throw error;
  }
  return { files, bytes };
};

export const bundleCommand = (base, out) => {
  try {
    assertPinnedSha(base);
  } catch (error) {
    throw new HarvestError("EBASE", error.message);
  }
  if (typeof out !== "string" || !isAbsolute(out)) throw new HarvestError("EBUNDLE", `sortie de bundle invalide : ${JSON.stringify(out)}`);
  return `git bundle create ${shellQuote(out)} ${shellQuote(`${base}..HEAD`)}`;
};

export const bundleInCage = async ({ sandbox, base, out }) => {
  const command = bundleCommand(base, out);
  const result = await sandbox.exec(command);
  if (result.exitCode !== 0) {
    throw new HarvestError(
      "EBUNDLE",
      `git bundle a échoué (${result.exitCode}) : ${(result.stderr || result.stdout || "").trim()}`,
    );
  }
  return result;
};

// Hooks neutralisés : un `core.hooksPath` relatif du dépôt hôte exécuterait sinon un hook sur le
// fetch des refs venues de la Cage (AC-6, ADR 0019).
const git = (cwd, args) =>
  execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

export const importBundle = ({ bundle, hostRepo, branch, runId }) => {
  if (typeof branch !== "string" || !BRANCH.test(branch) || branch.includes("..") || branch.includes("//") || branch.endsWith("/")) {
    throw new HarvestError("EBRANCH", `branche invalide : ${JSON.stringify(branch)}`);
  }
  if (typeof runId !== "string" || !RUN_ID.test(runId)) throw new HarvestError("ERUNID", `runId invalide : ${JSON.stringify(runId)}`);
  try {
    git(hostRepo, ["bundle", "verify", bundle]);
  } catch (error) {
    throw new HarvestError("EBUNDLE", `git bundle verify a échoué : ${String(error.stderr ?? error.message).trim()}`);
  }
  const ref = `refs/agent-kit/${runId}/${branch}`;
  try {
    git(hostRepo, ["fetch", "--no-tags", bundle, `HEAD:${ref}`]);
    return { ref, head: git(hostRepo, ["rev-parse", ref]) };
  } catch (error) {
    throw new HarvestError("EFETCH", `git fetch du bundle a échoué : ${String(error.stderr ?? error.message).trim()}`);
  }
};

/** Fichier de bundle copié depuis le dossier de preuve monté (jamais un lien). */
export const copyBundle = (source, dest) => copyRegularFile(source, dest);
