import { Result, Schema } from "effect";
import type { Directory } from "./port.ts";
import { parseUserId } from "./user-id.ts";
import type { UserId } from "./user-id.ts";

// Réponse de l'annuaire lue par un schéma à la frontière (STD-011) : le type est déduit du schéma,
// jamais recopié à la main. Les champs inconnus sont ignorés. Même contrat que l'exemple zod du
// profil `ts`, en `effect/Schema`.
const userResponseSchema = Schema.Struct({ name: Schema.String });

/** Réponse malformée de l'annuaire : erreur nommée, code stable (STD-013). */
export class DirectoryResponseError extends Error {
  readonly code = "invalid_directory_response";

  constructor(id: UserId) {
    super(`annuaire : réponse inattendue pour /users/${id}`);
    this.name = "DirectoryResponseError";
  }
}

/** Adaptateur réel : `GET <baseUrl>/users/<id>` → `{ "name": string }`, 404 si inconnu. */
export const httpDirectory = (baseUrl: string): Directory => ({
  displayName: async (id) => {
    const userId = parseUserId(id);
    const response = await fetch(`${baseUrl}/users/${encodeURIComponent(userId)}`);
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`annuaire : GET /users/${userId} → ${response.status}`);
    const parsed = Schema.decodeUnknownResult(userResponseSchema)(await response.json());
    if (Result.isFailure(parsed)) throw new DirectoryResponseError(userId);
    return parsed.success.name;
  },
});
