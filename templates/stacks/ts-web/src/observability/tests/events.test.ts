import { expect, it } from "vitest";
import { errorEvent, navigationEvent, sanitizeEvent, type TelemetryContext, vitalEvent } from "../events.ts";

const ctx: TelemetryContext = {
  sessionId: "session-test",
  pageLoadId: "page-load-test",
  release: "test-1",
  route: () => "/accueil?token=secret-token#fragment",
  now: () => "2026-12-12T00:00:00.000Z",
  newTraceId: () => "a".repeat(32),
};

it("errorEvent : message, nom, pile tronquée, route sans URL complète ni secret", () => {
  const event = errorEvent(ctx, new Error("boom pour ada@example.com"));
  expect(event).toMatchObject({
    name: "error",
    level: "error",
    occurredAt: "2026-12-12T00:00:00.000Z",
    sessionId: "session-test",
    pageLoadId: "page-load-test",
    release: "test-1",
    route: "/accueil",
    traceId: "a".repeat(32),
  });
  expect(event.attrs).toMatchObject({ errorName: "Error" });
  expect(event.attrs["message"]).toContain("boom");
  expect(event.attrs["message"]).not.toContain("ada@example.com");
  expect(String(event.attrs["message"])).not.toContain("secret-token");
  expect(String(event.attrs["stack"] ?? "")).toContain("Error");
});

it("errorEvent : une cause non-Error (rejet) produit quand même message et nom", () => {
  const event = errorEvent(ctx, "promesse rejetée");
  expect(event.attrs["message"]).toBe("promesse rejetée");
  expect(event.attrs["errorName"]).toBe("NonError");
  expect(errorEvent(ctx, { message: "objet plat", name: "CustomError" }).attrs).toMatchObject({
    message: "objet plat",
    errorName: "CustomError",
  });
});

it("errorEvent : message et pile sont tronqués, jamais l'événement rejeté", () => {
  const event = errorEvent(ctx, new Error("x".repeat(5000)));
  expect(String(event.attrs["message"])).toHaveLength(512);
  expect(String(event.attrs["stack"])).toHaveLength(2048);
});

it("vitalEvent : un événement vital par métrique, avec sessionId et pageLoadId", () => {
  const event = vitalEvent(ctx, { name: "LCP", value: 1234.5, rating: "good", delta: 1234.5, id: "m1" });
  expect(event.name).toBe("vital");
  expect(event.attrs).toEqual({ vital: "LCP", value: 1234.5, rating: "good", delta: 1234.5 });
  expect(event.sessionId).toBe("session-test");
  expect(event.pageLoadId).toBe("page-load-test");
});

it("navigationEvent : la route seule, sans requête ni fragment", () => {
  const event = navigationEvent(ctx);
  expect(event.name).toBe("navigation");
  expect(event.route).toBe("/accueil");
  expect(event.attrs).toEqual({});
});

it("sanitizeEvent : les clés d'attrs sont allowlistées par événement, les valeurs masquées", () => {
  const event = sanitizeEvent({
    ...errorEvent(ctx, new Error("boom")),
    attrs: { message: "voir ada@example.com", inconnu: "valeur", password: "motdepasse" },
  });
  expect(event.attrs).toEqual({ message: "voir [REDACTED]" });
});

it("sanitizeEvent : un nombre non fini est retiré, la route et la release sont masquées", () => {
  const event = sanitizeEvent({
    ...vitalEvent(ctx, { name: "CLS", value: Number.NaN, rating: "good", delta: 0, id: "m2" }),
    route: "/users/ada@example.com?session=abc",
    release: "test ada@example.com",
  });
  expect(event.attrs).toEqual({ vital: "CLS", rating: "good", delta: 0 });
  expect(event.route).toBe("/users/[REDACTED]");
  expect(event.release).toBe("test [REDACTED]");
});
