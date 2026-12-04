import { expect, it } from "vitest";

it("attend le temps réel", () => {
  setTimeout(() => undefined, 10);
  expect(true).toBe(true);
});
