import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // React Compiler : l'option `compiler` fait passer le transform oxc sur les composants
  // et hooks (mémoïsation automatique). Le bundle compilé est prouvé par
  // e2e/react-compiler.spec.ts ; Vitest reste hors compilateur (ADR 0006).
  plugins: [react({ compiler: true })],
  build: { outDir: "dist" },
});
