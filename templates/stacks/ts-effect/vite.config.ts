import { defineConfig } from "vite";

// Vite sert la page (Effect UI) et relaie /api vers le serveur Effect (`src/server/main.ts`) sur
// API_PORT (défaut 3001) ; `just dev` donne ce même port au serveur.
const api = { "/api": `http://127.0.0.1:${process.env["API_PORT"] ?? "3001"}` };

export default defineConfig({
  server: { host: "127.0.0.1", proxy: api },
  preview: { host: "127.0.0.1", proxy: api },
});
