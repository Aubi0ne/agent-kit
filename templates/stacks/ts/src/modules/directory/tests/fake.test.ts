import { describe } from "vitest";
import { fakeDirectory } from "../index.ts";
import { directoryContract } from "./directory.contract.ts";

describe("annuaire en mémoire", () => {
  directoryContract(() => ({ directory: fakeDirectory({ ada: "Ada Lovelace" }), known: { id: "ada", name: "Ada Lovelace" } }));
});
