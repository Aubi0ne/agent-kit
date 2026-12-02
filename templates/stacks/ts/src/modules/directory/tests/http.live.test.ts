import { describe } from "vitest";
import { httpDirectory } from "../index.ts";
import { directoryContract } from "./directory.contract.ts";

// Projet Vitest `live` (just integration-live) : contre le vrai service ou sa sandbox. Jamais sauté :
// sans configuration, il échoue en disant quoi fournir.
const env = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} absent : just integration-live exige l'annuaire réel (DIRECTORY_URL, DIRECTORY_KNOWN_ID, DIRECTORY_KNOWN_NAME)`);
  return value;
};

describe("annuaire HTTP réel", () => {
  directoryContract(() => ({
    directory: httpDirectory(env("DIRECTORY_URL")),
    known: { id: env("DIRECTORY_KNOWN_ID"), name: env("DIRECTORY_KNOWN_NAME") },
  }));
});
