import { assert, constantFrom, property, stringMatching, tuple } from "fast-check";
import { expect, it } from "vitest";
import { redact } from "../redact.ts";

// Loi (STD-039, AC-4) : aucun email, jeton, JWT, IBAN, cookie, X-Api-Key ni
// user:token@ ne survit à redact(), quel que soit le texte qui l'entoure.
// Graine fixe : un échec se rejoue tel quel (STD-032).
const runs = { seed: 288_2026, numRuns: 200 };

const secret = stringMatching(/^[A-Za-z0-9_-]{16,40}$/);
const email = stringMatching(/^[a-z0-9]+@[a-z0-9]+\.[a-z]{2,4}$/);
const ibanCompact = stringMatching(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{19}$/);
const ibanSpaced = tuple(
  stringMatching(/^[A-Z]{2}[0-9]{2}$/),
  stringMatching(/^[0-9]{4}$/),
  stringMatching(/^[0-9]{4}$/),
  stringMatching(/^[0-9]{4}$/),
  stringMatching(/^[0-9]{4}$/),
  stringMatching(/^[0-9]{3}$/),
);
const jwt = tuple(
  stringMatching(/^[A-Za-z0-9]{8,24}$/),
  stringMatching(/^[A-Za-z0-9]{8,24}$/),
  stringMatching(/^[A-Za-z0-9]{8,24}$/),
);
const word = stringMatching(/^[a-z]{3,8}$/);

const expectRedacted = (text: string, secretValue: string): void => {
  const result = redact(text);
  expect(result).not.toContain(secretValue);
  expect(result).toContain("[REDACTED]");
};

it("aucun email ne survit, quel que soit le contexte", () => {
  assert(
    property(email, word, word, (value, before, after) => {
      expectRedacted(`${before} ${value} ${after}`, value);
    }),
    runs,
  );
});

it("aucun jeton gh*, sk- ou Bearer ne survit", () => {
  assert(
    property(constantFrom("ghp_", "gho_", "ghs_", "github_pat_"), secret, (prefix, value) => {
      expectRedacted(`échec avec ${prefix}${value} en cause`, `${prefix}${value}`);
    }),
    runs,
  );
  assert(
    property(constantFrom("sk-", "sk-proj-"), secret, (prefix, value) => {
      expectRedacted(`clé ${prefix}${value} rejetée`, `${prefix}${value}`);
    }),
    runs,
  );
  assert(
    property(secret, (value) => {
      expectRedacted(`Authorization: Bearer ${value}`, value);
    }),
    runs,
  );
});

it("aucun JWT ne survit", () => {
  assert(
    property(jwt, (parts) => {
      const value = `eyJ${parts[0]}.${parts[1]}.${parts[2]}`;
      expectRedacted(`session ${value} expirée`, value);
    }),
    runs,
  );
});

it("aucun IBAN, compact ou espacé, ne survit", () => {
  assert(
    property(ibanCompact, (value) => {
      expectRedacted(`compte ${value} débité`, value);
    }),
    runs,
  );
  assert(
    property(ibanSpaced, (groups) => {
      const value = groups.join(" ");
      expectRedacted(`compte ${value} débité`, value);
    }),
    runs,
  );
});

it("aucun cookie ni X-Api-Key ne survit", () => {
  assert(
    property(secret, secret, (name, value) => {
      expectRedacted(`Cookie: ${name}=${value}`, value);
      expectRedacted(`X-Api-Key: ${value}`, value);
    }),
    runs,
  );
});

it("aucun user:token@ d'URL ne survit", () => {
  assert(
    property(stringMatching(/^[A-Za-z0-9]{4,12}$/), secret, (user, password) => {
      const result = redact(`https://${user}:${password}@exemple.invalid/chemin`);
      expect(result).not.toContain(password);
      expect(result).not.toContain(`${user}:`);
      expect(result).toBe("/chemin");
    }),
    runs,
  );
});
