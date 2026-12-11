import { z } from "zod";

/**
 * Identifiant utilisateur : une chaîne non vide, marquée (`.brand()`).
 * Le type marqué n'est produit que par le parse à la frontière (`userIdSchema` sur une entrée
 * inconnue, `parseUserId` sur une chaîne déjà typée) — jamais par une assertion `as` (STD-011).
 */
export const userIdSchema = z.string().min(1).brand<"UserId">();

/** Un identifiant utilisateur validé : assignable à `string`, jamais l'inverse. */
export type UserId = z.infer<typeof userIdSchema>;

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
  const parsed = userIdSchema.safeParse(value);
  if (!parsed.success) throw new InvalidUserIdError();
  return parsed.data;
};
