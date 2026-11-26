import { expect, it } from "vitest";
import { greet } from "../index.ts";

it("salue une personne par son nom", () => {
  expect(greet("Ada")).toBe("Bonjour, Ada !");
});

it("salue le monde quand le nom est vide", () => {
  expect(greet("  ")).toBe("Bonjour, monde !");
});
