import { expect, it } from "vitest";
import type { Directory } from "../index.ts";

/** Ce que tout annuaire garantit. Un utilisateur connu de l'annuaire testé est fourni par l'appelant. */
export interface DirectoryUnderTest {
  readonly directory: Directory;
  readonly known: { readonly id: string; readonly name: string };
}

// Suite partagée, non découverte seule (pas de suffixe .test) : appelée par le test du fake (just unit)
// et par celui de l'adaptateur réel (just integration-live).
export const directoryContract = (make: () => DirectoryUnderTest): void => {
  it("donne le nom affiché d'un utilisateur connu", async () => {
    const { directory, known } = make();
    expect(await directory.displayName(known.id)).toBe(known.name);
  });

  it("ne connaît pas un utilisateur absent", async () => {
    const { directory } = make();
    expect(await directory.displayName("utilisateur-inexistant-0000")).toBeUndefined();
  });
};
