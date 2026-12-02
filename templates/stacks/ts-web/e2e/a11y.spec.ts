import { expect, test } from "@playwright/test";
import { assertNoA11yViolations } from "./a11y.ts";

test("le contrôle d'accessibilité rejette un bouton sans nom accessible", async ({ page }) => {
  await page.setContent(
    '<!doctype html><html lang="fr"><head><title>Page inaccessible</title></head><body><main><button></button></main></body></html>',
  );
  await expect(assertNoA11yViolations(page)).rejects.toThrow(/button-name[\s\S]*cible : button/);
});
