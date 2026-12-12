import { expect, it } from "vitest";
import { isSampled } from "../sampling.ts";

it("taux 0 : rien n'est échantillonné, taux 1 : tout l'est", () => {
  for (const sessionId of ["", "session-a", "session-b", "visite-2026-12-09"]) {
    expect(isSampled(sessionId, 0)).toBe(false);
    expect(isSampled(sessionId, 1)).toBe(true);
  }
});

it("déterministe à sessionId fixe (graine de test rejouable)", () => {
  expect(isSampled("session-fixee-pour-test", 0.5)).toBe(isSampled("session-fixee-pour-test", 0.5));
});

it("valeurs épinglées : la graine fixe donne la décision attendue, taux par taux", () => {
  // Oracle indépendant de l'implémentation : hachage FNV-1a de la session, ratio dans [0, 1).
  expect(isSampled("meme-visite", 0.25)).toBe(true);
  expect(isSampled("session-a", 0.25)).toBe(false);
  expect(isSampled("session-a", 0.5)).toBe(false);
  expect(isSampled("session-a", 0.75)).toBe(true);
  expect(isSampled("visite-2026-12-09", 0.5)).toBe(false);
  expect(isSampled("visite-2026-12-09", 0.75)).toBe(true);
});

it("stable dans une visite : tous les événements d'une session partagent la décision", () => {
  for (const rate of [0.1, 0.25, 0.5, 0.9]) {
    const decisions = Array.from({ length: 20 }, () => isSampled("meme-visite", rate));
    expect(new Set(decisions).size).toBe(1);
  }
});

it("monotone : augmenter le taux ne retire jamais une session déjà retenue", () => {
  let previous = false;
  for (const rate of [0, 0.01, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99, 1]) {
    const current = isSampled("session-monotone", rate);
    expect(current || !previous).toBe(true);
    previous = current;
  }
});

it("hors bornes : un taux négatif retient rien, un taux supérieur à 1 retient tout", () => {
  expect(isSampled("session-fixee-pour-test", -1)).toBe(false);
  expect(isSampled("session-fixee-pour-test", 2)).toBe(true);
  expect(isSampled("session-fixee-pour-test", Number.NaN)).toBe(false);
});
