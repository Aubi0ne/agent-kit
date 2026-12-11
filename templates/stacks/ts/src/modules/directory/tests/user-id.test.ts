import { expect, expectTypeOf, it } from "vitest";
import { InvalidUserIdError, parseUserId, userIdSchema } from "../index.ts";
import type { UserId } from "../index.ts";

it("parseUserId ne produit un UserId qu'à partir d'une chaîne non vide", () => {
  expect(parseUserId("ada")).toBe("ada");
  expect(userIdSchema.parse("ada")).toBe("ada");
});

it("parseUserId refuse la chaîne vide par une erreur nommée", () => {
  let erreur: unknown;
  try {
    parseUserId("");
  } catch (caught) {
    erreur = caught;
  }
  expect(erreur).toBeInstanceOf(InvalidUserIdError);
  expect(erreur).toMatchObject({ name: "InvalidUserIdError", code: "invalid_user_id" });
  expect(erreur instanceof Error ? erreur.message : "").toBe("identifiant utilisateur invalide : chaîne vide");
  expect(userIdSchema.safeParse("").success).toBe(false);
});

it("une string brute n'est pas un UserId au typecheck (seul le parse en produit)", () => {
  // Preuve de types, sans suppression inline : si la marque disparaît, ces assertions
  // font échouer `just typecheck` — une string brute ne peut pas être assignée à un UserId.
  expectTypeOf<string>().not.toEqualTypeOf<UserId>();
  expectTypeOf<UserId>().toExtend<string>();
  expectTypeOf(parseUserId("ada")).toEqualTypeOf<UserId>();
});
