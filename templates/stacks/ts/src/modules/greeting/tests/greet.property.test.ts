import { assert, constantFrom, property, string } from "fast-check";
import { expect, it } from "vitest";
import { greet } from "../index.ts";

// Invariants de greet sur des noms arbitraires (STD-039). Graine fixe : un échec se rejoue tel quel (STD-032).
const runs = { seed: 20_261_202, numRuns: 200 };
const blanks = string({ unit: constantFrom(" ", "\t", "\n") });

it("des blancs autour du nom ne changent pas la salutation", () => {
  assert(
    property(string(), blanks, blanks, (name, before, after) => {
      expect(greet(`${before}${name}${after}`)).toBe(greet(name));
    }),
    runs,
  );
});

it("toute salutation est une phrase complète, quel que soit le nom", () => {
  assert(
    property(string(), (name) => {
      expect(greet(name)).toMatch(/^Bonjour, \S[\s\S]* !$/);
    }),
    runs,
  );
});
