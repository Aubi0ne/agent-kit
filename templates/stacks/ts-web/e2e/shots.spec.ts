import { expect, test } from "@playwright/test";

// Recette de captures pour la passe de design (#150, #296) : les écrans du gabarit en clair
// et en sombre, au viewport déclaré ici, avec les données de démonstration du gabarit
// (nom vide). Déterministe : même route, même viewport, animations coupées ; les PNG vont
// dans $SHOTS_DIR (défaut `shots/`, ignoré par git), que la Cage pose à
// /run/evidence/shots et récolte pour le relecteur de design.
test.use({ viewport: { width: 1280, height: 800 } });

const dir = process.env["SHOTS_DIR"] ?? "shots";

test("accueil en clair", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.getByRole("heading")).toHaveText("Bonjour, monde !");
  await page.screenshot({ path: `${dir}/accueil-light.png`, fullPage: true, animations: "disabled" });
});

test("accueil en sombre", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(page.getByRole("heading")).toHaveText("Bonjour, monde !");
  await page.screenshot({ path: `${dir}/accueil-dark.png`, fullPage: true, animations: "disabled" });
});
