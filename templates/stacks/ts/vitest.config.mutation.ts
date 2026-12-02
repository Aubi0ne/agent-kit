import { defineConfig } from "vitest/config";
import base from "./vitest.config.ts";

// Mutation testing (just mutate) : seul le projet `unit` tue les mutants ; `integration` et `live`
// exigent des services que la mutation ne démarre pas.
const projects = (base.test?.projects ?? []).filter(
  (p) => typeof p === "object" && "test" in p && p.test.name === "unit",
);

export default defineConfig({ ...base, test: { ...base.test, projects } });
