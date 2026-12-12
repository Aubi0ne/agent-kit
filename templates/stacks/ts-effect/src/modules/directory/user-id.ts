import { Result, Schema } from "effect";

/**
 * Identifiant utilisateur : une chaîne non vide, marquée (`Schema.brand`).
 * Même contrat que l'exemple zod du profil `ts`, en `effect/Schema` : le type marqué n'est produit
 * que par le parse à la frontière (`userIdSchema` sur une entrée inconnue, `parseUserId` sur une
 * chaîne déjà typée) — jamais par une assertion de type (STD-011).
 */
export const userIdSchema = Schema.brand("UserId")(Schema.String.check(Schema.isMinLength(1)));

/** Un identifiant utilisateur validé : assignable à `string`, jamais l'inverse. */
export type UserId = Schema.Schema.Type<typeof userIdSchema>;

/** Identifiant invalide à la frontière : erreur nommée, code stable (STD-013). */
export class InvalidUserIdError extends Error {
  readonly code = "invalid_user_id";

  constructor() {
    super("identifiant utilisateur invalide : chaîne vide");
    this.name = "InvalidUserIdError";
  }
}

/** Parse une chaîne à la frontière et produit le `UserId` marqué, ou lève `InvalidUserIdError`. */
export const parseUserId = (value: string): UserId => {
  const parsed = Schema.decodeUnknownResult(userIdSchema)(value);
  if (Result.isFailure(parsed)) throw new InvalidUserIdError();
  return parsed.success;
};
