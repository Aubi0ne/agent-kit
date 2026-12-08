import { test } from "node:test";
import assert from "node:assert/strict";
import { findDuplicateErrors, parseAdr, renderIndex } from "../scripts/adr-index.mjs";

test("parseAdr lit numéro, titre et statut", () => {
  const adr = parseAdr("0001-a.md", "# Une décision\n\nStatus: accepted\n");
  assert.deepEqual(adr, { file: "0001-a.md", number: "0001", title: "Une décision", status: "accepted" });
});

test("parseAdr accepte un statut en gras", () => {
  const adr = parseAdr("0002-b.md", "# B\n\n**Statut :** validé\n");
  assert.equal(adr?.status, "validé");
});

test("renderIndex trie et échappe les cellules", () => {
  const text = renderIndex([
    { file: "0002-b.md", number: "0002", title: "B | C", status: "—", date: "2026-01-02" },
    { file: "0001-a.md", number: "0001", title: "A", status: "accepted", date: "2026-01-01" },
  ]);
  assert.match(text, /\| 0001 \| \[A\]\(0001-a\.md\) \| accepted \| 2026-01-01 \|/);
  assert.match(text, /\| 0002 \| \[B \\\| C\]\(0002-b\.md\) \| — \| 2026-01-02 \|/);
  assert.ok(text.indexOf("0001") < text.indexOf("0002"));
});

test("tout doublon d'ADR échoue, y compris l'ancien couple 0022", () => {
  assert.equal(
    findDuplicateErrors([
      { file: "0022-fallback-quota-a-l-execution.md", number: "0022" },
      { file: "0022-workflows-servis-depuis-un-snapshot-immuable.md", number: "0022" },
    ]).length,
    1,
    "l'exception 0022 est levée : le doublon est renuméroté en 0024",
  );
  assert.equal(
    findDuplicateErrors([
      { file: "0003-a.md", number: "0003" },
      { file: "0003-b.md", number: "0003" },
    ]).length,
    1,
  );
  assert.deepEqual(findDuplicateErrors([{ file: "0001-a.md", number: "0001" }]), []);
});
