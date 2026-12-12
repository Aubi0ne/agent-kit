import { expect, it } from "vitest";
import { InvalidEnvError, parseEnv } from "../env.ts";

it("sans variable : valeurs par défaut, l'optionnel est absent", () => {
  expect(parseEnv({})).toEqual({ VITE_APP_NAME: "app" });
});

it("lit les variables fournies", () => {
  expect(parseEnv({ VITE_APP_NAME: "Maison", VITE_DIRECTORY_URL: "https://annuaire.example.invalid" })).toEqual({
    VITE_APP_NAME: "Maison",
    VITE_DIRECTORY_URL: "https://annuaire.example.invalid",
  });
});

it("variable invalide : échec nommé avec le nom de la variable, jamais sa valeur", () => {
  expect(() => parseEnv({ VITE_APP_NAME: "" })).toThrow(InvalidEnvError);
  expect(() => parseEnv({ VITE_APP_NAME: "" })).toThrow(/VITE_APP_NAME/);
  expect(() => parseEnv({ VITE_DIRECTORY_URL: "pas une url" })).toThrow(/VITE_DIRECTORY_URL/);
});

it("deux variables invalides : les deux noms dans l'erreur, dans l'ordre du schéma", () => {
  let erreur: unknown;
  try {
    parseEnv({ VITE_APP_NAME: "", VITE_DIRECTORY_URL: "pas une url" });
  } catch (caught) {
    erreur = caught;
  }
  expect(erreur).toBeInstanceOf(InvalidEnvError);
  expect(erreur).toMatchObject({ name: "InvalidEnvError", code: "invalid_env" });
  expect(erreur instanceof InvalidEnvError ? erreur.variables : []).toEqual(["VITE_APP_NAME", "VITE_DIRECTORY_URL"]);
  expect(erreur instanceof InvalidEnvError ? erreur.message : "").toBe(
    "Variables d'environnement invalides : VITE_APP_NAME, VITE_DIRECTORY_URL",
  );
});

it("undefined explicite sur l'optionnel : refusé (exactOptional), absent ou chaîne valide acceptés", () => {
  expect(() => parseEnv({ VITE_DIRECTORY_URL: undefined })).toThrow(InvalidEnvError);
  expect(() => parseEnv({ VITE_DIRECTORY_URL: undefined })).toThrow(/VITE_DIRECTORY_URL/);
});

it("télémétrie : endpoint, taux d'échantillonnage et release lus et parsés une fois", () => {
  expect(
    parseEnv({
      VITE_TELEMETRY_ENDPOINT: "https://collecteur.example.invalid/telemetry",
      VITE_TELEMETRY_SAMPLE_RATE: "0.25",
      VITE_APP_RELEASE: "2026.12.1",
    }),
  ).toEqual({
    VITE_APP_NAME: "app",
    VITE_TELEMETRY_ENDPOINT: "https://collecteur.example.invalid/telemetry",
    VITE_TELEMETRY_SAMPLE_RATE: 0.25,
    VITE_APP_RELEASE: "2026.12.1",
  });
});

it("télémétrie : un endpoint ou un taux invalide nomme la variable, jamais sa valeur", () => {
  expect(() => parseEnv({ VITE_TELEMETRY_ENDPOINT: "pas une url" })).toThrow(/VITE_TELEMETRY_ENDPOINT/);
  expect(() => parseEnv({ VITE_TELEMETRY_SAMPLE_RATE: "abc" })).toThrow(/VITE_TELEMETRY_SAMPLE_RATE/);
  expect(() => parseEnv({ VITE_TELEMETRY_SAMPLE_RATE: "2" })).toThrow(/VITE_TELEMETRY_SAMPLE_RATE/);
  expect(() => parseEnv({ VITE_TELEMETRY_SAMPLE_RATE: "-0.5" })).toThrow(/VITE_TELEMETRY_SAMPLE_RATE/);
});
