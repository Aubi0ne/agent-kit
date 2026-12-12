// @effect-diagnostics effect/nodeBuiltinImport:off — le serveur HTTP de test n'a pas d'équivalent
// Effect (HttpClient est côté client) : même coupe motivée que dans src/server/main.ts.
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { DirectoryResponseError, InvalidUserIdError, httpDirectory } from "../index.ts";

// Adaptateur réel exercé contre un vrai serveur HTTP local éphémère (jamais un mock de fetch) :
// chaque test pose ses routes, le comportement observé est celui de httpDirectory.
const avecAnnuaire = async (
  routes: Readonly<Record<string, { readonly status: number; readonly body: string }>>,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> => {
  const server = createServer((request, response) => {
    const pathname = decodeURI(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    const route = Object.hasOwn(routes, pathname) ? routes[pathname] : undefined;
    response.writeHead(route?.status ?? 404, { "content-type": "application/json" });
    response.end(route?.body ?? "");
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("serveur de test sans adresse");
  }
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  }
};

it("lit le nom dans une réponse conforme, champs inconnus tolérés", async () => {
  await avecAnnuaire(
    { "/users/ada": { status: 200, body: JSON.stringify({ name: "Ada Lovelace", extra: 1 }) } },
    async (baseUrl) => {
      expect(await httpDirectory(baseUrl).displayName("ada")).toBe("Ada Lovelace");
    },
  );
});

it("encode l'identifiant dans l'URL", async () => {
  await avecAnnuaire(
    { "/users/ada lovelace": { status: 200, body: JSON.stringify({ name: "Ada Lovelace" }) } },
    async (baseUrl) => {
      expect(await httpDirectory(baseUrl).displayName("ada lovelace")).toBe("Ada Lovelace");
    },
  );
});

it("réponse malformée (nom non chaîne) : erreur nommée de l'annuaire", async () => {
  await avecAnnuaire({ "/users/ada": { status: 200, body: JSON.stringify({ name: 42 }) } }, async (baseUrl) => {
    let erreur: unknown;
    try {
      await httpDirectory(baseUrl).displayName("ada");
    } catch (caught) {
      erreur = caught;
    }
    expect(erreur).toBeInstanceOf(DirectoryResponseError);
    expect(erreur).toMatchObject({ name: "DirectoryResponseError", code: "invalid_directory_response" });
    expect(erreur instanceof Error ? erreur.message : "").toBe("annuaire : réponse inattendue pour /users/ada");
  });
});

it("réponse malformée (nom absent, tableau) : erreur nommée de l'annuaire", async () => {
  await avecAnnuaire(
    {
      "/users/vide": { status: 200, body: JSON.stringify({}) },
      "/users/tableau": { status: 200, body: JSON.stringify([]) },
    },
    async (baseUrl) => {
      await expect(httpDirectory(baseUrl).displayName("vide")).rejects.toThrow(DirectoryResponseError);
      await expect(httpDirectory(baseUrl).displayName("vide")).rejects.toThrow(
        "annuaire : réponse inattendue pour /users/vide",
      );
      await expect(httpDirectory(baseUrl).displayName("tableau")).rejects.toThrow(DirectoryResponseError);
    },
  );
});

it("utilisateur inconnu (404) : undefined, comme avant", async () => {
  await avecAnnuaire({}, async (baseUrl) => {
    expect(await httpDirectory(baseUrl).displayName("personne")).toBeUndefined();
  });
});

it("erreur serveur (500) : erreur inchangée, avec le statut", async () => {
  await avecAnnuaire({ "/users/ada": { status: 500, body: "" } }, async (baseUrl) => {
    await expect(httpDirectory(baseUrl).displayName("ada")).rejects.toThrow("annuaire : GET /users/ada → 500");
  });
});

it("identifiant vide : rejeté à la frontière avant tout appel", async () => {
  await avecAnnuaire({}, async (baseUrl) => {
    await expect(httpDirectory(baseUrl).displayName("")).rejects.toThrow(InvalidUserIdError);
    await expect(httpDirectory(baseUrl).displayName("")).rejects.toThrow(
      "identifiant utilisateur invalide : chaîne vide",
    );
  });
});
