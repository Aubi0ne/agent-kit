import { z } from "zod";

// Propriétaire unique des variables d'environnement (STD-025) : `import.meta.env` est parsé ici,
// une seule fois au démarrage, jamais lu ailleurs. Exemple à adapter : déclarez vos variables,
// gardez les noms `VITE_*` exposés au navigateur, ne mettez aucun secret côté client.
const envSchema = z.object({
  VITE_APP_NAME: z.string().min(1).default("app"),
  // Optionnel strict : absent ou URL valide ; un `undefined` explicite est refusé
  // (`.exactOptional()`, `exactOptionalPropertyTypes`).
  VITE_DIRECTORY_URL: z.url().exactOptional(),
});

/** Environnement parsé au démarrage : le type est inféré du schéma. */
export type Env = z.infer<typeof envSchema>;

/** Environnement invalide au démarrage : erreur nommée, noms des variables fautives (STD-013). */
export class InvalidEnvError extends Error {
  readonly code = "invalid_env";
  readonly variables: readonly string[];

  constructor(variables: readonly string[]) {
    super(`Variables d'environnement invalides : ${variables.join(", ")}`);
    this.name = "InvalidEnvError";
    this.variables = variables;
  }
}

/** Parse une source d'environnement ; lève `InvalidEnvError` nommant chaque variable invalide. */
export const parseEnv = (source: Readonly<Record<string, unknown>>): Env => {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new InvalidEnvError(parsed.error.issues.map((issue) => issue.path.join(".")));
  }
  return parsed.data;
};

/** L'environnement de l'application, parsé au démarrage : invalide, l'app ne démarre pas. */
export const env: Env = parseEnv(import.meta.env);
