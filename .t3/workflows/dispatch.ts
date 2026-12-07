/**
 * dispatch — adapter T3. Toutes les minutes, démarre les tickets prêts des projets listés dans la
 * section `## Dispatch` du home, selon leur `harness.json` (cadence et WIP) et le plafond machine
 * du Home (`machine.json`). La décision est dans `harness/dispatch.ts` ; ce fichier ne fait que
 * lire le contrat, compter et lancer les runs.
 *
 * `every("1 minute")` est le minimum T3 ; la cadence réelle de chaque dépôt (`dispatch.every`) est
 * vérifiée via `dispatch.dispatchDue` et l'état local (`core.lastDispatch` / `recordDispatch`).
 */
import * as core from "../../harness/core.ts";
import * as capabilities from "../../harness/capabilities.ts";
import * as tickets from "../../harness/tickets.ts";
import * as dispatch from "../../harness/dispatch.ts";
import * as machine from "../../harness/machine.ts";
import * as t3cli from "./lib/t3-cli.ts";
import { POOL_CONCURRENCY } from "../../harness/pool.ts";
import { io } from "./lib/schemas.ts";

const { workflow, step, every, title, tags, skip, Tick } = T3;

const ProjectReport = Schema.Struct({
  project: Schema.String,
  started: Schema.Array(Schema.String),
  skipped: Schema.Array(Schema.String),
  failed: Schema.Array(Schema.String),
  reason: Schema.optional(Schema.String),
});
const Report = Schema.Array(ProjectReport);

export default workflow(
  "dispatch",
  { version: 6, payload: Tick, concurrency: 1, triggers: [every("1 minute")] },
  Effect.fn(function* (tick) {
    // Pause posée (drainage, maintenance) : aucun run ne démarre, aucune lecture T3 n'est faite.
    const pause = core.readDispatchPause();
    if (pause !== undefined) return yield* skip(`dispatch en pause : ${pause.reason}`);

    yield* title(`Dispatch ${tick.scheduledAt.slice(0, 16).replace("T", " ")}`);

    const report = yield* step(
      "dispatch",
      {
        returns: Report,
        retry: { times: 1, schedule: Schedule.exponential("30 seconds") },
      },
      io(async () => {
        const home = core.agentHome();
        const machineCheck = machine.readMachineConfig(home);
        if (!machineCheck.ok) throw new Error(machineCheck.errors.join("\n"));
        const maxRuns = machineCheck.config?.maxRuns;
        // Une seule capacité pour tous les projets : les runs qui tiennent déjà une place sont
        // déduits une fois par tick, puis consommés projet après projet. Le pool compte les gates,
        // le plafond machine non : un run qui attend un humain ne consomme pas de RAM.
        const slots = await t3cli.runsHoldingSlots();
        let poolFree = Math.max(0, POOL_CONCURRENCY - slots.pool);
        let machineFree =
          maxRuns === undefined ? Number.POSITIVE_INFINITY : Math.max(0, maxRuns - slots.machine);
        const out: Array<{
          project: string;
          started: Array<string>;
          skipped: Array<string>;
          failed: Array<string>;
          reason?: string;
        }> = [];

        for (const name of core.readDispatchProjects(home)) {
          try {
            const project = core.resolveProject(name, home);
            const contract = capabilities.readCapabilities(project.path);
            if (!contract.ok || contract.capabilities === undefined) {
              out.push({
                project: name,
                started: [],
                skipped: [],
                failed: contract.errors,
                reason: "contrat invalide",
              });
              continue;
            }
            const caps = contract.capabilities;
            if (caps.dispatch === undefined) {
              out.push({
                project: name,
                started: [],
                skipped: [],
                failed: [],
                reason: "dispatch manuel",
              });
              continue;
            }
            if (!dispatch.dispatchDue(core.lastDispatch(name), caps.dispatch.every, tick.scheduledAt)) {
              out.push({
                project: name,
                started: [],
                skipped: [],
                failed: [],
                reason: `pas dû (${caps.dispatch.every})`,
              });
              continue;
            }

            const forge = core.forgeOf(project.remote);
            const port = tickets.ticketPort(
              caps.tickets,
              forge?.kind === "github" ? { slug: forge.slug } : {},
            );
            const candidates = await port.listReady(project.path);
            const plan = dispatch.planDispatch(caps.dispatch, candidates, {
              activeRuns: await t3cli.activeDispatchRuns(name),
              openAgentPrs: await core.openAgentPrs(project.path, project.remote),
              running: [],
              pool: { free: poolFree, size: POOL_CONCURRENCY },
              ...(maxRuns === undefined ? {} : { machine: { free: machineFree, limit: maxRuns } }),
            });
            poolFree = plan.poolFree;
            machineFree = plan.machineFree;
            const fetched = new Map<string, tickets.Ticket>();
            const execution = await dispatch.executeDispatch(plan, {
              claim: async (ticket) => {
                const full = await port.fetch(project.path, ticket.ref);
                fetched.set(ticket.ref, full);
                await port.claim(project.path, full);
              },
              start: async (ticket) => {
                try {
                  // Le label humain `allow-guard-changes` suit le ticket : sans lui, aucune levée.
                  const label = caps.tickets.labels.allowGuardChanges ?? "allow-guard-changes";
                  const lift = (ticket.labels ?? []).includes(label);
                  await t3cli.startTicketRun(name, ticket.ref, home, lift);
                } catch (error) {
                  const full = fetched.get(ticket.ref);
                  if (full !== undefined) {
                    await port.release(
                      project.path,
                      full,
                      error instanceof Error ? error.message : String(error),
                    );
                  }
                  throw error;
                }
              },
            });
            core.recordDispatch(name, tick.scheduledAt);
            out.push({
              project: name,
              started: [...execution.started],
              skipped: plan.skipped.map((skip) => `${skip.ref}: ${skip.reason}`),
              failed: execution.failed.map(
                (failure) => `${failure.ref} (${failure.step}): ${failure.error}`,
              ),
            });
          } catch (error) {
            out.push({
              project: name,
              started: [],
              skipped: [],
              failed: [error instanceof Error ? error.message : String(error)],
              reason: "erreur",
            });
          }
        }
        return out;
      }),
    );

    yield* tags(["dispatch"]);
    const idle = dispatch.dispatchIdleReason(report);
    if (idle !== undefined) return yield* skip(idle);
    return report;
  }),
);
