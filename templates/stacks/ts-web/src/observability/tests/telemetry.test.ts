import { expect, it, vi } from "vitest";
import type { TelemetryEvent, VitalMetric } from "../events.ts";
import {
  createTelemetryContext,
  installErrorHandlers,
  installTelemetry,
  installVitals,
  type VitalRegistrar,
} from "../telemetry.ts";

const fixedContext = () =>
  createTelemetryContext("test-1", {
    now: () => "2026-12-12T00:00:00.000Z",
    newId: () => "id-fixee",
    newTraceId: () => "b".repeat(32),
  });

it("createTelemetryContext : session, pageLoad, release, route et horloge injectables", () => {
  const ctx = fixedContext();
  expect(ctx.sessionId).toBe("id-fixee");
  expect(ctx.pageLoadId).toBe("id-fixee");
  expect(ctx.release).toBe("test-1");
  expect(ctx.route()).toBe("/");
  expect(ctx.now()).toBe("2026-12-12T00:00:00.000Z");
  expect(ctx.newTraceId()).toBe("b".repeat(32));
});

it("createTelemetryContext : sessionId et pageLoadId sont deux identifiants distincts", () => {
  const ids = ["session-1", "chargement-1"];
  const ctx = createTelemetryContext("test-1", { newId: () => ids.shift() ?? "id-manquante" });
  expect(ctx.sessionId).toBe("session-1");
  expect(ctx.pageLoadId).toBe("chargement-1");
});

it("window.error produit un événement error masqué, sans URL complète", () => {
  const report = vi.fn<(event: TelemetryEvent) => void>();
  const remove = installErrorHandlers(report, fixedContext(), window);
  try {
    window.dispatchEvent(
      new ErrorEvent("error", { message: "boom https://exemple.invalid/?token=secret", error: undefined }),
    );
    expect(report).toHaveBeenCalledTimes(1);
    const event = report.mock.calls[0]?.[0];
    expect(event?.name).toBe("error");
    expect(event?.attrs["message"]).not.toContain("secret");
    expect(event?.route).toBe("/");
  } finally {
    remove();
  }
});

it("window.error avec un objet Error en prend le message, le nom et la pile", () => {
  const report = vi.fn<(event: TelemetryEvent) => void>();
  const remove = installErrorHandlers(report, fixedContext(), window);
  try {
    window.dispatchEvent(new ErrorEvent("error", { error: new TypeError("type invalide") }));
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0].attrs).toMatchObject({
      message: "type invalide",
      errorName: "TypeError",
    });
    expect(String(report.mock.calls[0]?.[0].attrs["stack"] ?? "")).toContain("TypeError");
  } finally {
    remove();
  }
});

it("unhandledrejection produit un événement error depuis la raison du rejet", () => {
  const report = vi.fn<(event: TelemetryEvent) => void>();
  const remove = installErrorHandlers(report, fixedContext(), window);
  try {
    const event = new Event("unhandledrejection");
    Object.defineProperty(event, "reason", { value: new Error("rejet pour ada@example.com") });
    window.dispatchEvent(event);
    expect(report).toHaveBeenCalledTimes(1);
    const reported = report.mock.calls[0]?.[0];
    expect(reported?.name).toBe("error");
    expect(reported?.attrs["message"]).toBe("rejet pour [REDACTED]");
  } finally {
    remove();
  }
});

it("popstate produit un événement navigation sur la route courante", () => {
  const report = vi.fn<(event: TelemetryEvent) => void>();
  const remove = installErrorHandlers(report, fixedContext(), window);
  try {
    window.dispatchEvent(new Event("popstate"));
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toMatchObject({ name: "navigation", route: "/" });
  } finally {
    remove();
  }
});

it("installVitals : LCP, CLS, INP et TTFB deviennent des événements vital de la visite", () => {
  const callbacks = new Map<string, (metric: VitalMetric) => void>();
  const registrar: VitalRegistrar = {
    onLCP: (cb) => callbacks.set("LCP", cb),
    onCLS: (cb) => callbacks.set("CLS", cb),
    onINP: (cb) => callbacks.set("INP", cb),
    onTTFB: (cb) => callbacks.set("TTFB", cb),
  };
  const report = vi.fn<(event: TelemetryEvent) => void>();
  installVitals(report, fixedContext(), registrar);
  expect([...callbacks.keys()]).toEqual(["LCP", "CLS", "INP", "TTFB"]);
  for (const name of ["LCP", "CLS", "INP", "TTFB"]) {
    callbacks.get(name)?.({ name, value: 42, rating: "good", delta: 42, id: `id-${name}` });
  }
  expect(report).toHaveBeenCalledTimes(4);
  expect(report.mock.calls.map(([event]) => event.attrs["vital"])).toEqual(["LCP", "CLS", "INP", "TTFB"]);
  expect(report.mock.calls[0]?.[0]).toMatchObject({ sessionId: "id-fixee", pageLoadId: "id-fixee" });
});

it("installTelemetry sans endpoint : le port est branché mais ne fait rien (AC-1)", () => {
  const beacon = vi.fn<(url: string, body: Blob) => boolean>(() => true);
  const fetchFn = vi.fn<(url: string, init: RequestInit) => Promise<unknown>>(() => Promise.resolve({ ok: true }));
  const remove = installTelemetry(
    { endpoint: undefined, sampleRate: 1, release: "test-1" },
    {
      beacon,
      fetchFn,
      newId: () => "id-fixee",
      newTraceId: () => "c".repeat(32),
      registerVitals: {
        onLCP: () => undefined,
        onCLS: () => undefined,
        onINP: () => undefined,
        onTTFB: () => undefined,
      },
    },
  );
  try {
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("boom") }));
    expect(beacon).not.toHaveBeenCalled();
    expect(fetchFn).not.toHaveBeenCalled();
  } finally {
    remove();
  }
});

it("installTelemetry avec reporter injecté : le port fourni reçoit l'erreur masquée, le beacon de base ne part pas", () => {
  const beacon = vi.fn<(url: string, body: Blob) => boolean>(() => true);
  const seen: TelemetryEvent[] = [];
  const remove = installTelemetry(
    { endpoint: undefined, sampleRate: 1, release: "test-1" },
    {
      beacon,
      reporter: (event) => {
        seen.push(event);
      },
      newId: () => "id-fixee",
      newTraceId: () => "d".repeat(32),
      registerVitals: {
        onLCP: () => undefined,
        onCLS: () => undefined,
        onINP: () => undefined,
        onTTFB: () => undefined,
      },
    },
  );
  try {
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("boom ada@example.com") }));
    expect(seen).toHaveLength(1);
    expect(seen[0]?.name).toBe("error");
    expect(seen[0]?.attrs["message"]).toBe("boom [REDACTED]");
    expect(seen[0]?.traceId).toBe("d".repeat(32));
    expect(beacon).not.toHaveBeenCalled();
  } finally {
    remove();
  }
});

it("installTelemetry avec endpoint : une erreur window produit le beacon masqué", async () => {
  const bodies: string[] = [];
  const beacon = (_url: string, body: Blob): boolean => {
    void body.text().then((text) => bodies.push(text));
    return true;
  };
  const remove = installTelemetry(
    { endpoint: "https://collecteur.invalid/telemetry", sampleRate: 1, release: "test-1" },
    {
      beacon,
      newId: () => "id-fixee",
      newTraceId: () => "c".repeat(32),
      registerVitals: {
        onLCP: () => undefined,
        onCLS: () => undefined,
        onINP: () => undefined,
        onTTFB: () => undefined,
      },
    },
  );
  try {
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("boom ada@example.com") }));
    await Promise.resolve();
    await Promise.resolve();
    expect(bodies).toHaveLength(1);
    const raw = bodies[0] ?? "";
    expect(raw).toContain('"name":"error"');
    expect(raw).toContain('"sessionId":"id-fixee"');
    expect(raw).not.toContain("ada@example.com");
    expect(raw).toContain("[REDACTED]");
  } finally {
    remove();
  }
});
