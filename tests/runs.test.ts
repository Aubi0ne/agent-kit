// Runs observables (#287) : projection pure sur fixtures anonymisées + adapter CLI sur faux `t3`.
// Coutures publiques : `harness/runs.ts` (projection et rendu) et la CLI de `.t3/workflows/lib/t3-cli.ts`
// invoquée par `just runs` / `just run`. Aucun réseau, aucun vrai T3 : un faux binaire sur le `PATH`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import {
  EXPECTED_RUN_FIELDS,
  EXPECTED_STEP_FIELDS,
  formatDuration,
  parseSince,
  projectRuns,
  projectRunTimeline,
  renderRuns,
  renderRunTimeline,
  schemaGaps,
  stepRole,
  ticketRefOf,
  type RawRunDetail,
} from "../harness/runs.ts";

const root = resolve(import.meta.dirname, "..");
const fixturesDir = join(root, "tests/fixtures/runs");
const load = (name: string): RawRunDetail =>
  JSON.parse(readFileSync(join(fixturesDir, name), "utf8")) as RawRunDetail;
const complete = load("complete.json");
const failed = load("failed.json");
const cage = load("cage.json");
const noPr = load("no-pr.json");
const listRaw = JSON.parse(readFileSync(join(fixturesDir, "list.json"), "utf8")) as RawRunDetail["run"][];
const detailsById: Readonly<Record<string, RawRunDetail>> = {
  [complete.run.runId]: complete,
  [failed.run.runId]: failed,
  [cage.run.runId]: cage,
  [noPr.run.runId]: noPr,
};
// 2026-12-11T12:00:00Z : les fixtures du 1er au 10 décembre sont « récentes », celle du 1er novembre non.
const NOW = Date.parse("2026-12-11T12:00:00.000Z");

test("projection complète : issue depuis resolve (pas subject), PR depuis push-and-pr, étapes ordonnées (AC-2, AC-5)", () => {
  const timeline = projectRunTimeline(complete, { now: NOW, modelsByRole: { implement: "fixture/requested-model-1" } });
  assert.equal(timeline.issueUrl, "https://github.com/octo/projet/issues/42");
  assert.equal(timeline.prUrl, "https://github.com/octo/projet/pull/99");
  assert.equal(timeline.branch, "agent/issue-42-feat-aaaa1111");
  assert.equal(timeline.project, "projet");
  assert.equal(timeline.mode, "host");
  assert.equal(timeline.durationMs, 360_000);
  assert.deepEqual(
    timeline.steps.map((step) => [step.name, step.kind, step.status, step.attempts]),
    [
      ["@pool:ticket-to-pr", "queue", "completed", 1],
      ["resolve", "step", "completed", 1],
      ["worktree", "step", "completed", 1],
      ["implement/try", "agent", "completed", 1],
      ["gate/implement/0", "step", "completed", 1],
      ["record-findings", "step", "completed", 1],
      ["push-and-pr", "step", "completed", 1],
    ],
  );
  const implement = timeline.steps.find((step) => step.name === "implement/try");
  assert.equal(implement?.threadId, "workflow:thread-complete-1");
  assert.equal(implement?.durationMs, 180_000);
  assert.equal(implement?.modelRequested, "fixture/requested-model-1");
  assert.equal(implement?.modelActual, "fixture/actual-model-1");
  // Un step sans modèle mesuré dit « unmeasured », jamais 0 (AC-4).
  assert.equal(timeline.steps.find((step) => step.name === "resolve")?.modelActual, "unmeasured");
});

test("projection legacy : resolve.result sérialisé en chaîne reste lu (R1-1, AC-5)", () => {
  const legacy = load("legacy.json");
  assert.equal(typeof legacy.steps.find((step) => step.name === "resolve")?.result, "string");
  const timeline = projectRunTimeline(legacy, { now: NOW });
  assert.equal(timeline.issueUrl, "https://github.com/octo/projet/issues/46");
  assert.equal(timeline.project, "projet");
  assert.equal(timeline.prUrl, "https://github.com/octo/projet/pull/99");
});

test("projection : une étape verify-ui résout son rôle et projette le modèle demandé verify-ui (R1-1)", () => {
  const agentStep = complete.steps.find((step) => step.name === "implement/try");
  assert.ok(agentStep, "fixture complète : étape implement/try présente");
  const uiRun: RawRunDetail = {
    run: complete.run,
    steps: [
      ...complete.steps,
      { ...agentStep, name: "verify-ui/implement/1/try", result: null, threadId: null, modelActual: undefined },
    ],
  };
  assert.equal(stepRole("verify-ui/implement/1/try"), "verify-ui");
  const timeline = projectRunTimeline(uiRun, {
    now: NOW,
    modelsByRole: { verify: "fixture/text-verify", "verify-ui": "fixture/ui-verify" },
  });
  const step = timeline.steps.find((entry) => entry.name === "verify-ui/implement/1/try");
  assert.equal(step?.modelRequested, "fixture/ui-verify", "verify-ui n'emprunte pas le modèle demandé de verify");
  assert.match(
    renderRunTimeline(timeline),
    /verify-ui\/implement\/1\/try \[agent\][\s\S]*modèles : demandé=fixture\/ui-verify réel=unmeasured/,
  );
});

test("projection échec : étape en échec, tentatives et détail visibles, aucune PR (AC-3)", () => {
  const timeline = projectRunTimeline(failed, { now: NOW });
  assert.equal(timeline.status, "cancelled");
  assert.equal(timeline.prUrl, undefined);
  assert.equal(timeline.issueUrl, "https://github.com/octo/projet/issues/43");
  const broken = timeline.steps.find((step) => step.name === "implement/try");
  assert.deepEqual([broken?.status, broken?.attempts, broken?.detail], ["failed", 2, "the agent's turn was cut short: failed"]);
  const text = renderRunTimeline(timeline);
  assert.match(text, /implement\/try \[agent\] failed ×2/);
  assert.match(text, /cut short/);
});

test("projection reprise : l'étape courante prime sur un échec passé (AC-1)", () => {
  const retried: RawRunDetail = {
    run: { ...failed.run, status: "waiting", result: null },
    steps: [
      ...failed.steps,
      { ...failed.steps[2], name: "implement/try/again", status: "running", endedAt: null },
    ],
  };
  const [run] = projectRuns([retried.run], { [retried.run.runId as string]: retried }, { now: NOW });
  assert.equal(run?.currentStep?.name, "implement/try/again");
  assert.match(renderRuns([run as NonNullable<typeof run>]), /implement\/try\/again \(en cours/);
});

test("projection Cage : pas de threadId, session Sandcastle visible, modèle réel non mesuré (AC-3, AC-4)", () => {
  const timeline = projectRunTimeline(cage, { now: NOW });
  assert.equal(timeline.mode, "cage");
  assert.equal(timeline.status, "waiting");
  const implement = timeline.steps.find((step) => step.name === "implement");
  assert.equal(implement?.threadId, null);
  assert.equal(implement?.sessionId, "sess-cage-42");
  assert.equal(implement?.modelActual, "unmeasured");
  const text = renderRunTimeline(timeline);
  assert.match(text, /sess-cage-42/);
  assert.match(text, /unmeasured/);
  assert.doesNotMatch(text, /modelActual: 0|modèle réel : 0/);
});

test("projection sans PR : la branche reste visible, l'URL de PR est absente (AC-5)", () => {
  const timeline = projectRunTimeline(noPr, { now: NOW });
  assert.equal(timeline.status, "stopped");
  assert.equal(timeline.prUrl, undefined);
  assert.equal(timeline.branch, "agent/issue-45-feat-dddd4444");
  assert.equal(timeline.issueUrl, "https://github.com/octo/projet/issues/45");
});

test("liste : tri décroissant, filtres projet/péri workflow, étape courante ou en échec et tentatives (AC-1)", () => {
  const since = parseSince("7d", NOW);
  const runs = projectRuns(listRaw, detailsById, { project: "projet", sinceMs: since, workflow: "ticket-to-pr", now: NOW });
  assert.deepEqual(
    runs.map((run) => run.runId),
    [cage.run.runId, noPr.run.runId, failed.run.runId],
  );
  const waiting = runs.find((run) => run.runId === cage.run.runId);
  assert.equal(waiting?.status, "waiting");
  assert.equal(waiting?.currentStep?.name, "gate/implement/0");
  const broken = runs.find((run) => run.runId === failed.run.runId);
  assert.equal(broken?.failedStep?.name, "implement/try");
  assert.equal(broken?.attempts, 5);
  assert.equal(broken?.issueUrl, "https://github.com/octo/projet/issues/43");
  const text = renderRuns(runs);
  assert.match(text, /waiting/);
  assert.match(text, /gate\/implement\/0/);
  assert.match(text, /#43/);
  assert.match(renderRuns([]), /aucun run/);
});

test("parseSince et formatDuration : bornes explicites, jamais silencieux (AC-1, AC-4)", () => {
  assert.equal(parseSince("7d", NOW), NOW - 7 * 24 * 3_600_000);
  assert.equal(parseSince("24h", NOW), NOW - 24 * 3_600_000);
  assert.equal(parseSince("30m", NOW), NOW - 30 * 60_000);
  assert.throws(() => parseSince("bientot", NOW), /durée invalide/);
  assert.throws(() => parseSince("", NOW), /durée invalide/);
  assert.equal(formatDuration(5_000), "5s");
  assert.equal(formatDuration(90_000), "1m30s");
  assert.equal(formatDuration(3_900_000), "1h05m");
  assert.equal(formatDuration(null), "unmeasured");
});

test("canary de schéma : un champ attendu disparu est nommé (AC-7)", () => {
  assert.deepEqual(schemaGaps(complete.run, EXPECTED_RUN_FIELDS), []);
  for (const step of complete.steps) assert.deepEqual(schemaGaps(step, EXPECTED_STEP_FIELDS), []);
  const broken: Record<string, unknown> = { ...(complete.run as Record<string, unknown>) };
  delete broken["startedAt"];
  assert.deepEqual(schemaGaps(broken, EXPECTED_RUN_FIELDS), ["startedAt"]);
});

// ── Adapter CLI sur faux `t3` : arguments, tag, limite 500, erreur, canary (AC-6, AC-7) ─────────
const sandbox = mkdtempSync(join(tmpdir(), "runs-test-"));
after(() => rmSync(sandbox, { recursive: true, force: true }));

interface FakeWorld {
  readonly bin: string;
  readonly state: string;
  readonly calls: string;
}

const fakeT3 = (extraEnv: Record<string, string> = {}): FakeWorld => {
  const bin = join(sandbox, `bin-${Object.keys(extraEnv).length}-${Math.random()}`);
  const state = join(sandbox, `state-${Math.random()}`);
  mkdirSync(bin, { recursive: true });
  mkdirSync(state, { recursive: true });
  const calls = join(state, "calls.log");
  writeFileSync(calls, "");
  writeFileSync(
    join(bin, "t3"),
    [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      'printf "%s\\n" "$*" >> "${FAKE_T3_CALLS:?}"',
      'if [ "${FAKE_T3_FAIL:-}" = 1 ]; then echo "faux t3 : panne simulée" >&2; exit 3; fi',
      'case "${1:-} ${2:-}" in',
      '  "workflow list")',
      "    tag=",
      "    prev=",
      '    for arg in "$@"; do [ "$prev" = "--tag" ] && tag=$arg; prev=$arg; done',
      '    file="${FAKE_T3_STATE:?}/list-${tag}.json"',
      '    [ -f "$file" ] && cat "$file" || printf "[]\\n"',
      "    ;;",
      '  "workflow show")',
      '    file="${FAKE_T3_STATE:?}/show-${3:-}.json"',
      '    [ -f "$file" ] && cat "$file" || { echo "faux t3 : run inconnu : ${3:-}" >&2; exit 1; }',
      "    ;;",
      '  "thread show")',
      '    printf \'{"thread":{"model":"fixture/actual-model-9","providerInstanceId":"opencode"}}\\n\'',
      "    ;;",
      '  *) echo "faux t3 : commande inattendue : $*" >&2; exit 1 ;;',
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "t3"), 0o755);
  // État par défaut : les fixtures anonymisées (liste + détails), dates réelles gardées.
  writeFileSync(join(state, "list-ticket-to-pr.json"), JSON.stringify(listRaw));
  for (const [name, detail] of [
    ["complete", complete],
    ["failed", failed],
    ["cage", cage],
    ["no-pr", noPr],
  ] as const) {
    void name;
    writeFileSync(join(state, `show-${detail.run.runId}.json`), JSON.stringify(detail));
  }
  return { bin, state, calls };
};

const cli = (world: FakeWorld, args: ReadonlyArray<string>, extraEnv: Record<string, string> = {}) => {
  const env: Record<string, string> = { ...process.env, ...extraEnv };
  delete env.AGENT_HOME; // routage non résolu : le modèle demandé vaut alors « unmeasured »
  const run = spawnSync(process.execPath, [join(root, ".t3/workflows/lib/t3-cli.ts"), ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...env, PATH: `${world.bin}:${process.env.PATH ?? ""}`, FAKE_T3_STATE: world.state, FAKE_T3_CALLS: world.calls },
  });
  return { code: run.status, out: `${run.stdout}${run.stderr}`, stdout: run.stdout, stderr: run.stderr };
};

test("adapter `runs --json` : tag ticket-to-pr par défaut, show par run filtré, tri et filtres (AC-1, AC-6)", () => {
  const world = fakeT3();
  // Liste « livrée » par le faux t3 avec des dates proches du maintenant réel pour --since 7d.
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
  const recent = (source: RawRunDetail["run"], hoursAgo: number) => ({
    ...source,
    startedAt: iso(hoursAgo * 3_600_000),
    updatedAt: iso(hoursAgo * 3_600_000),
    endedAt: source.endedAt === null ? null : iso(hoursAgo * 3_600_000 - 60_000),
  });
  const shiftedList = [recent(complete.run, 30), recent(cage.run, 5), recent(failed.run, 10)];
  writeFileSync(join(world.state, "list-ticket-to-pr.json"), JSON.stringify(shiftedList));
  // Les détails servis par `show` portent les mêmes runIds ; leurs dates internes comptent pour la durée.
  const { code, out, stdout } = cli(world, ["runs", "--project", "projet", "--since", "7d", "--workflow", "ticket-to-pr", "--json"]);
  assert.equal(code, 0, out);
  const runs = JSON.parse(stdout) as Array<{ runId: string; status: string; issueUrl?: string }>;
  assert.deepEqual(runs.map((run) => run.runId), [shiftedList[1].runId, shiftedList[2].runId, shiftedList[0].runId]);
  assert.equal(runs[2].issueUrl, "https://github.com/octo/projet/issues/42");
  const calls = readFileSync(world.calls, "utf8");
  assert.match(calls, /workflow list --tag ticket-to-pr --json/);
  assert.match(calls, new RegExp(`workflow show ${cage.run.runId} --json`));
});

test("adapter `run --json` : chronologie, modèle réel via thread show, demandé « unmeasured » sans routage (AC-2, AC-4)", () => {
  const world = fakeT3();
  const { code, out, stdout } = cli(world, ["run", complete.run.runId, "--json"]);
  assert.equal(code, 0, out);
  const timeline = JSON.parse(stdout) as {
    issueUrl?: string;
    prUrl?: string;
    steps: Array<{ name: string; modelRequested: string; modelActual: string }>;
  };
  assert.equal(timeline.issueUrl, "https://github.com/octo/projet/issues/42");
  assert.equal(timeline.prUrl, "https://github.com/octo/projet/pull/99");
  const implement = timeline.steps.find((step) => step.name === "implement/try");
  assert.equal(implement?.modelActual, "fixture/actual-model-9");
  assert.equal(implement?.modelRequested, "unmeasured");
  const calls = readFileSync(world.calls, "utf8");
  assert.match(calls, /workflow show .* --json/);
  assert.match(calls, /thread show workflow:thread-complete-1 --json/);
});

test("adapter : limite de 500 atteinte sur la liste = avertissement explicite (AC-6)", () => {
  const world = fakeT3();
  const base = complete.run;
  const many = Array.from({ length: 500 }, (_, i) => ({
    ...base,
    runId: complete.run.runId,
    startedAt: new Date(Date.now() - i * 60_000).toISOString(),
    updatedAt: new Date(Date.now() - i * 60_000).toISOString(),
    endedAt: new Date(Date.now() - i * 60_000 + 30_000).toISOString(),
    // même runId servi par le show fixture : la projection garde les 500 entrées de la liste
  }));
  writeFileSync(join(world.state, "list-ticket-to-pr.json"), JSON.stringify(many));
  const { code, out, stdout, stderr } = cli(world, ["runs", "--project", "projet", "--json"]);
  assert.equal(code, 0, out);
  const runs = JSON.parse(stdout) as Array<unknown>;
  assert.equal(runs.length, 500);
  assert.match(stderr, /500/);
});

test("adapter : T3 en panne = erreur explicite et code non nul, jamais une liste vide (AC-6)", () => {
  const world = fakeT3();
  const { code, out, stdout } = cli(world, ["runs", "--json"], { FAKE_T3_FAIL: "1" });
  assert.notEqual(code, 0, out);
  assert.match(out, /panne simulée|→ 3/);
  assert.equal(stdout.trim(), "");
});

test("ticketRefOf : titre en file, resolve.ticketFile (objet ou chaîne tronquée), sujet d'issue — jamais le numéro de PR (AC-1)", () => {
  assert.equal(ticketRefOf(complete.run, complete.steps), "#42", "resolve.ticketFile prime sur le sujet PR écrasé");
  assert.equal(
    ticketRefOf({ runId: "q", workflow: "ticket-to-pr", title: "ticket-to-pr projet/#7~2" }, []),
    "#7",
    "titre en file, suffixe de rejeu retiré",
  );
  assert.equal(
    ticketRefOf({ runId: "q", workflow: "ticket-to-pr", title: "projet · feat(x)" }, [
      {
        name: "resolve",
        kind: "step",
        status: "completed",
        result: '{"outcome":"done","value":{"name":"projet","ticketFile":"docs/tickets/0007-x.md","ticket":"corps tronqué…',
      },
    ]),
    "docs/tickets/0007-x.md",
    "résultat sérialisé tronqué : le champ reste lisible",
  );
  assert.equal(
    ticketRefOf(
      { runId: "s", workflow: "ticket-to-pr", title: "projet · feat(x)", subject: { url: "https://github.com/o/r/issues/45" } },
      [],
    ),
    "#45",
    "sujet d'issue sans étape resolve montée",
  );
  assert.equal(
    ticketRefOf(
      { runId: "s", workflow: "ticket-to-pr", title: "projet · feat(x)", subject: { url: "https://github.com/o/r/pull/99" } },
      [],
    ),
    undefined,
    "un sujet PR ne devient jamais une référence de ticket",
  );
  assert.equal(
    ticketRefOf({ runId: "r", workflow: "ratchet", title: "projet · ratchet", subject: { url: "https://github.com/o/r/issues/45" } }, []),
    undefined,
    "un autre workflow n'a pas de ticket",
  );
});

test("adapter : le canary refuse une liste sans champ attendu (AC-7)", () => {
  const world = fakeT3();
  const broken = listRaw.map((run) => {
    const copy: Record<string, unknown> = { ...(run as Record<string, unknown>) };
    delete copy["startedAt"];
    return copy;
  });
  writeFileSync(join(world.state, "list-ticket-to-pr.json"), JSON.stringify(broken));
  const { code, out } = cli(world, ["runs", "--json"]);
  assert.notEqual(code, 0, out);
  assert.match(out, /startedAt/);
});

test("recettes just : `runs`, `run` et `check-runs` existent et délèguent (AC-1, AC-2, AC-8)", () => {
  const summary = spawnSync("just", ["--summary"], { cwd: root, encoding: "utf8" });
  assert.equal(summary.status, 0, summary.stderr);
  for (const recipe of ["runs", "run", "check-runs"]) assert.match(summary.stdout, new RegExp(`(^| )${recipe}( |$)`));
  const world = fakeT3();
  const env: Record<string, string> = { ...process.env };
  delete env.AGENT_HOME;
  const run = spawnSync("just", ["run", complete.run.runId, "--json"], {
    cwd: root,
    encoding: "utf8",
    env: { ...env, PATH: `${world.bin}:${process.env.PATH ?? ""}`, FAKE_T3_STATE: world.state, FAKE_T3_CALLS: world.calls },
  });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  const timeline = JSON.parse(run.stdout) as { runId: string };
  assert.equal(timeline.runId, complete.run.runId);
});
