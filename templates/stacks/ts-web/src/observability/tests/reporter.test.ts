import { expect, it, vi } from "vitest";
import type { TelemetryEvent } from "../events.ts";
import { createReporter, traceparentFor } from "../reporter.ts";
import { isSampled } from "../sampling.ts";

const traceId = "0123456789abcdef0123456789abcdef";

const event = (overrides: Partial<TelemetryEvent> = {}): TelemetryEvent => ({
  name: "error",
  level: "error",
  occurredAt: "2026-12-12T00:00:00.000Z",
  sessionId: "session-test",
  pageLoadId: "page-load-test",
  release: "test-1",
  route: "/accueil",
  traceId,
  attrs: { message: "boom ada@example.com", secretDrop: "inconnue" },
  ...overrides,
});

const rejectingFetch = (): Promise<unknown> => Promise.reject(new Error("collecteur injoignable"));

const throwingFetch = (): Promise<unknown> => {
  throw new Error("fetch en panne");
};

const bodyOf = (init: RequestInit): string => {
  if (typeof init.body !== "string") {
    throw new Error("body absent");
  }
  return init.body;
};

it("sans endpoint : aucun appel réseau, aucune exception, rien n'est écrit", () => {
  const beacon = vi.fn<(url: string, body: Blob) => boolean>(() => true);
  const fetchFn = vi.fn<(url: string, init: RequestInit) => Promise<unknown>>(() => Promise.resolve({ ok: true }));
  const report = createReporter({ sampleRate: 1 }, { beacon, fetchFn });
  expect(() => report(event())).not.toThrow();
  expect(beacon).not.toHaveBeenCalled();
  expect(fetchFn).not.toHaveBeenCalled();
});

it("avec endpoint : le beacon reçoit le payload masqué et allowlisté", async () => {
  const seen: { url: string; body: Blob }[] = [];
  const beacon = (url: string, body: Blob): boolean => {
    seen.push({ url, body });
    return true;
  };
  const fetchFn = vi.fn<(url: string, init: RequestInit) => Promise<unknown>>(() => Promise.resolve({ ok: true }));
  const report = createReporter(
    { endpoint: "https://collecteur.invalid/telemetry", sampleRate: 1 },
    { beacon, fetchFn },
  );
  report(event());
  expect(fetchFn).not.toHaveBeenCalled();
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toBe("https://collecteur.invalid/telemetry");
  const raw = await (seen[0]?.body.text() ?? "");
  expect(raw).toContain(`"traceId":"${traceId}"`);
  expect(raw).toContain('"message":"boom [REDACTED]"');
  expect(raw).not.toContain("ada@example.com");
  expect(raw).not.toContain("secretDrop");
});

it("beacon refusé ou en panne : repli fetch keepalive, traceparent du même trace-id", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (url: string, init: RequestInit): Promise<unknown> => {
    calls.push({ url, init });
    return Promise.resolve({ ok: true });
  };
  for (const beacon of [
    () => false,
    () => {
      throw new Error("beacon en panne");
    },
  ]) {
    calls.length = 0;
    const report = createReporter(
      { endpoint: "https://collecteur.invalid/telemetry", sampleRate: 1 },
      { beacon, fetchFn },
    );
    report(event());
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.keepalive).toBe(true);
    expect(calls[0]?.init.headers).toMatchObject({ traceparent: traceparentFor(traceId) });
    const raw = bodyOf(calls[0]?.init ?? {});
    expect(raw).toContain(`"traceId":"${traceId}"`);
    expect(raw).toContain('"message":"boom [REDACTED]"');
  }
});

it("traceparent : format W3C 00-<traceId>-<spanId>-01, stable pour un même événement", () => {
  expect(traceparentFor(traceId)).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  expect(traceparentFor(traceId)).toBe(traceparentFor(traceId));
  expect(traceparentFor(traceId)).toContain(traceId);
});

it("échec d'envoi silencieux : ni throw synchrone ni rejet non géré", async () => {
  const report = createReporter(
    { endpoint: "https://collecteur.invalid/telemetry", sampleRate: 1 },
    { beacon: () => false, fetchFn: rejectingFetch },
  );
  expect(() => report(event())).not.toThrow();
  await Promise.resolve();
  await Promise.resolve();
  const report2 = createReporter(
    { endpoint: "https://collecteur.invalid/telemetry", sampleRate: 1 },
    { beacon: () => false, fetchFn: throwingFetch },
  );
  expect(() => report2(event())).not.toThrow();
});

it("échantillonnage : taux 0 ne envoie rien, taux 1 tout, taux intermédiaire stable par session", () => {
  const beacon = vi.fn<(url: string, body: Blob) => boolean>(() => true);
  createReporter({ endpoint: "https://collecteur.invalid/telemetry", sampleRate: 0 }, { beacon })(event());
  expect(beacon).not.toHaveBeenCalled();
  createReporter({ endpoint: "https://collecteur.invalid/telemetry", sampleRate: 1 }, { beacon })(event());
  expect(beacon).toHaveBeenCalledTimes(1);

  const candidates = ["session-a", "session-b", "session-c", "visite-1", "visite-2", "session-fixee"];
  const retained = candidates.find((s) => isSampled(s, 0.5));
  const dropped = candidates.find((s) => !isSampled(s, 0.5));
  expect(retained).toBeDefined();
  expect(dropped).toBeDefined();
  beacon.mockClear();
  const report = createReporter({ endpoint: "https://collecteur.invalid/telemetry", sampleRate: 0.5 }, { beacon });
  report(event({ sessionId: retained ?? "" }));
  report(event({ sessionId: dropped ?? "" }));
  report(event({ sessionId: retained ?? "" }));
  expect(beacon).toHaveBeenCalledTimes(2);
});
