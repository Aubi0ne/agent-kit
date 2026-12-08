import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkDocsIndex } from "../scripts/check-docs-index.mjs";

const write = (root, path, text) => {
  const abs = join(root, path);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
};

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "docs-index-"));
  write(root, "README.md", "[docs](docs/README.md)\n");
  write(root, "AGENTS.md", "[docs](docs/README.md)\n");
  write(root, "docs/ARCHITECTURE.md", "# Architecture\n");
  write(root, "docs/adr/README.md", "# ADR\n");
  write(root, "docs/agents/workflows.md", "# Workflows\n");
  write(root, "docs/features/ui.md", "# UI\n");
  write(
    root,
    "docs/README.md",
    ["[Architecture](ARCHITECTURE.md)", "[ADR](adr/README.md)", "[workflows](agents/workflows.md)", "[ui](features/ui.md)", ""].join("\n"),
  );
  return root;
};

test("un index complet passe", () => {
  const root = fixture();
  try {
    assert.deepEqual(checkDocsIndex(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un doc agent non indexé échoue", () => {
  const root = fixture();
  try {
    write(root, "docs/agents/models.md", "# Models\n");
    assert.match(checkDocsIndex(root).join("\n"), /docs\/agents\/models\.md/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un lien cassé échoue", () => {
  const root = fixture();
  try {
    write(root, "docs/README.md", "[manquant](missing.md)\n");
    assert.match(checkDocsIndex(root).join("\n"), /lien cassé/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("un pointeur racine manquant échoue", () => {
  const root = fixture();
  try {
    write(root, "AGENTS.md", "# sans lien\n");
    assert.match(checkDocsIndex(root).join("\n"), /AGENTS\.md ne pointe pas/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
