import { expect, test } from "@playwright/test";
import { assertNoA11yViolations } from "./a11y.ts";

test("salue la personne qui tape son nom", async ({ page }) => {
  await page.goto("/");
  await assertNoA11yViolations(page);
  await expect(page.getByRole("heading")).toHaveText("Bonjour, monde !");
  await page.getByLabel("Votre nom").fill("Ada");
  await expect(page.getByRole("heading")).toHaveText("Bonjour, Ada !");
  await assertNoA11yViolations(page);
  const shots = process.env["VERIFY_ARTIFACTS_DIR"];
  if (shots !== undefined) {
    await page.screenshot({ path: `${shots}/accueil.png`, fullPage: true });
  }
});
