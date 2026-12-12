import { expect, it } from "vitest";
import { redact } from "../redact.ts";

it("masque un email mais garde le reste du message", () => {
  expect(redact("Ada <ada.lovelace@example.com> a échoué")).toBe("Ada <[REDACTED]> a échoué");
});

it("masque les jetons gh*, sk- et Bearer", () => {
  expect(redact("jeton ghp_1234567890abcdef en panne")).toBe("jeton [REDACTED] en panne");
  expect(redact("cle sk-proj-abcdef123456 rejetée")).toBe("cle [REDACTED] rejetée");
  expect(redact("Authorization: Bearer abc.def-123")).toBe("Authorization: [REDACTED]");
  expect(redact("Bearer abc.def-123")).toBe("Bearer [REDACTED]");
});

it("masque un JWT", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturepart";
  expect(redact(`session ${jwt} expirée`)).toBe("session [REDACTED] expirée");
});

it("masque un IBAN espacé et compact", () => {
  expect(redact("compte FR14 2004 1010 0505 0001 3M02 606")).toBe("compte [REDACTED]");
  expect(redact("compte FR1420041010050500013M02606")).toBe("compte [REDACTED]");
});

it("masque un cookie, un X-Api-Key et les identifiants d'URL", () => {
  expect(redact("Cookie: session=abc123; theme=sombre")).toBe("Cookie: [REDACTED]");
  expect(redact("X-Api-Key: cle-api-123")).toBe("X-Api-Key: [REDACTED]");
  expect(redact("https://utilisateur:motdepasse@example.com/chemin")).toBe("/chemin");
});

it("une URL complète ne garde que son chemin : ni hôte, ni requête", () => {
  expect(redact("échec sur https://annuaire.example.invalid:8443/fiches/42?vue=complete#haut")).toBe(
    "échec sur /fiches/42",
  );
});

it("masque les paramètres de requête sensibles et garde les autres", () => {
  expect(redact("/recherche?q=observabilite&token=abc123&page=2")).toBe(
    "/recherche?q=observabilite&token=[REDACTED]&page=2",
  );
});

it("ne touche pas un texte sans secret", () => {
  expect(redact("Erreur réseau après 3 tentatives sur /accueil")).toBe("Erreur réseau après 3 tentatives sur /accueil");
});

it("est idempotent : masquer deux fois ne change rien", () => {
  const uneFois = redact("Bearer abc123 pour ada@example.com");
  expect(redact(uneFois)).toBe(uneFois);
});
