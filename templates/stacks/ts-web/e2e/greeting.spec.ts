import { expect, test } from "@playwright/test";

test("salue la personne qui tape son nom", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading")).toHaveText("Bonjour, monde !");
  await page.getByLabel("Votre nom").fill("Ada");
  await expect(page.getByRole("heading")).toHaveText("Bonjour, Ada !");
  const shots = process.env["VERIFY_ARTIFACTS_DIR"];
  if (shots !== undefined) {
    await page.screenshot({ path: `${shots}/accueil.png`, fullPage: true });
  }
});
