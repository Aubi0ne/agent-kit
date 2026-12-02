import type { Directory } from "./port.ts";

/** Adaptateur réel : `GET <baseUrl>/users/<id>` → `{ "name": string }`, 404 si inconnu. */
export const httpDirectory = (baseUrl: string): Directory => ({
  displayName: async (id) => {
    const response = await fetch(`${baseUrl}/users/${encodeURIComponent(id)}`);
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`annuaire : GET /users/${id} → ${response.status}`);
    // Entrée externe validée au point d'entrée (STD-011).
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null || !("name" in body) || typeof body.name !== "string") {
      throw new Error(`annuaire : réponse inattendue pour /users/${id}`);
    }
    return body.name;
  },
});
