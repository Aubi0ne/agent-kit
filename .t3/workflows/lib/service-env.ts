/**
 * Variables de l'hôte lues depuis `~/.t3/service.env` (ou `T3CODE_SERVICE_ENV`), avec priorité à
 * l'environnement du processus. Adapter T3 uniquement : le cœur ne connaît pas ce fichier (ADR 0001).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const serviceEnvFile = (env: NodeJS.ProcessEnv = process.env): string =>
  env.T3CODE_SERVICE_ENV?.trim() || join(homedir(), ".t3/service.env");

const unquote = (value: string): string => {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && (trimmed.startsWith('"') && trimmed.endsWith('"') || trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

/** Variables du fichier `service.env` (commentaires et lignes vides ignorés), sans écraser l'environnement. */
export const readServiceEnv = (
  options: { readonly file?: string; readonly env?: Readonly<Record<string, string | undefined>> } = {},
): Record<string, string> => {
  const env = options.env ?? process.env;
  const out: Record<string, string> = {};
  let content = "";
  try {
    content = readFileSync(options.file ?? serviceEnvFile(env as NodeJS.ProcessEnv), "utf8");
  } catch {
    content = "";
  }
  for (const line of content.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (match === null || match[1] === undefined || match[2] === undefined) continue;
    out[match[1]] = unquote(match[2]);
  }
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
};

/** URL du sujet ntfy fournie par l'hôte (`NTFY_TOPIC_URL` ou `NTFY_URL`), ou `undefined`. */
export const ntfyTopicUrl = (
  options: { readonly file?: string; readonly env?: Readonly<Record<string, string | undefined>> } = {},
): string | undefined => {
  const env = readServiceEnv(options);
  const url = (env.NTFY_TOPIC_URL ?? env.NTFY_URL ?? "").trim();
  return url === "" ? undefined : url;
};

/** Jeton d'accès ntfy de l'hôte (`NTFY_ACCESS_TOKEN`), ou `undefined` (serveur sans auth). */
export const ntfyAccessToken = (
  options: { readonly file?: string; readonly env?: Readonly<Record<string, string | undefined>> } = {},
): string | undefined => {
  const env = readServiceEnv(options);
  const token = (env.NTFY_ACCESS_TOKEN ?? "").trim();
  return token === "" ? undefined : token;
};
