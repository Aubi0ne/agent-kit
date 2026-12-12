import { expect, test } from "@playwright/test";

type Captured = {
  readonly traceparent: string | undefined;
  readonly raw: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const field = (payload: unknown, key: string): unknown => (isRecord(payload) ? payload[key] : undefined);

/**
 * AC-5 : le spec intercepte le beacon réel de l'application construite (endpoint injecté au build
 * par `playwright.config.ts`). `sendBeacon` est retiré avant le chargement pour forcer le repli
 * `fetch` keepalive — seul chemin capable de porter l'en-tête `traceparent` — puis le payload
 * massé et la corrélation trace-id sont vérifiés sur la requête interceptée.
 */
test("une erreur window part masquée et le traceparent porte le trace-id de l'événement", async ({ page }) => {
  const captured: Captured[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "sendBeacon", { value: undefined });
  });
  await page.route("**/telemetry", async (route) => {
    captured.push({
      traceparent: route.request().headers()["traceparent"],
      raw: route.request().postData() ?? "",
    });
    await route.fulfill({ contentType: "application/json", body: "{}" });
  });
  await page.goto("/");
  await page.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent("error", {
        error: new Error("boom pour ada@example.com, IBAN FR14 2004 1010 0505 0001 3M02 606"),
      }),
    );
  });

  await expect
    .poll(() => captured.some((entry) => field(JSON.parse(entry.raw) as unknown, "name") === "error"))
    .toBe(true);

  const errorEntry = captured.find((entry) => field(JSON.parse(entry.raw) as unknown, "name") === "error");
  expect(errorEntry).toBeDefined();
  const payload: unknown = JSON.parse(errorEntry?.raw ?? "") as unknown;
  expect(field(payload, "route")).toBe("/");
  expect(typeof field(payload, "sessionId")).toBe("string");
  expect(typeof field(payload, "pageLoadId")).toBe("string");
  expect(field(payload, "traceId")).toEqual(expect.stringMatching(/^[0-9a-f]{32}$/));
  expect(errorEntry?.raw).not.toContain("ada@example.com");
  expect(errorEntry?.raw).not.toContain("FR14");
  expect(errorEntry?.raw).toContain("[REDACTED]");
  expect(errorEntry?.traceparent).toContain(String(field(payload, "traceId")));
  expect(errorEntry?.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
});
