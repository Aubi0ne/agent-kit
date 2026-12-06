import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHECK_RUN_PREFIX,
  checkRunId,
  isCheckRun,
  suiteToken,
} from "../lib/check-suite.mjs";

test("suite de vérification : deux invocations ne partagent jamais un runId", () => {
  const one = suiteToken({ pid: 1234, nonce: "aaaaaaaa-bbbb" });
  const two = suiteToken({ pid: 1234, nonce: "cccccccc-dddd" });
  assert.notEqual(one, two);
  assert.notEqual(checkRunId("loop", one), checkRunId("loop", two));
  assert.equal(checkRunId("loop", one), `${CHECK_RUN_PREFIX}1234-aaaaaaaa-loop`);
});

test("suite de vérification : les runId restent des étiquettes Docker valides", () => {
  const token = suiteToken({ pid: 1234567, nonce: "01234567-89ab" });
  for (const name of ["loop", "ssrf", "kill", "canary"]) {
    const id = checkRunId(name, token);
    assert.match(id, /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
    assert.equal(isCheckRun(id), true);
  }
  assert.equal(isCheckRun("agent/run-42"), false);
  assert.equal(isCheckRun("checkroom-run"), false);
});

test("suite de vérification : un nom hors motif est refusé", () => {
  assert.throws(() => checkRunId("loop; rm -rf /", "1234-abcd"), /nom/);
  assert.throws(() => checkRunId("loop", "1234 abcd"), /jeton/);
});
