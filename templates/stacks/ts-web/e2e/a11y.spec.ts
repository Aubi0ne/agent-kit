import { expect, test } from "@playwright/test";
import { assertNoA11yViolations } from "./a11y.ts";

test("le contrôle d'accessibilité rejette un bouton sans nom accessible", async ({ page }) => {
  await page.setContent(
    '<!doctype html><html lang="fr"><head><title>Page inaccessible</title></head><body><main><button></button></main></body></html>',
  );
  await expect(assertNoA11yViolations(page)).rejects.toThrow(/button-name[\s\S]*cible : button/);
});

test("le contrôle d'accessibilité rejette deux cibles trop petites et collées (SC 2.5.8)", async ({ page }) => {
  await page.setContent(
    '<!doctype html><html lang="fr"><head><title>Cibles trop petites</title></head><body><main><button style="width:10px;height:10px;padding:0;border:0;margin:0;font-size:0">A</button><button style="width:10px;height:10px;padding:0;border:0;margin:0;font-size:0">B</button></main></body></html>',
  );
  await expect(assertNoA11yViolations(page)).rejects.toThrow(/target-size[\s\S]*cible : button/);
});

test("le contrôle d'accessibilité rejette un zoom bloqué même quand axe le classe moderate", async ({ page }) => {
  await page.setContent(
    '<!doctype html><html lang="fr"><head><title>Zoom bloqué</title><meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no"></head><body><main><h1>Zoom bloqué</h1></main></body></html>',
  );
  await expect(assertNoA11yViolations(page)).rejects.toThrow(/meta-viewport \(moderate\)[\s\S]*cible : meta/);
});
