import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";

// Référentiel vérifié : WCAG 2.1 A/AA + SC 2.5.8 (target-size), la seule règle WCAG 2.2 AA qu'axe
// 4.14.1 sait jouer (wcag22a est vide) ; 2.4.11, 2.5.7 et 3.3.8 restent hors d'axe.
const REFERENTIEL_WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

// Règles bloquantes quel que soit leur impact déclaré. meta-viewport (zoom bloqué, SC 1.4.4) sort en
// `moderate` dans axe 4.14.1 : un filtre sur le seul impact le laisserait passer.
const TOUJOURS_BLOQUANTES = new Set(["meta-viewport"]);

export async function assertNoA11yViolations(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(REFERENTIEL_WCAG).analyze();
  const blocking = violations.filter(
    (violation) =>
      TOUJOURS_BLOQUANTES.has(violation.id) || violation.impact === "serious" || violation.impact === "critical",
  );
  if (blocking.length === 0) {
    return;
  }
  const details = blocking.map((violation) =>
    [
      `- ${violation.id} (${violation.impact}) : ${violation.help}`,
      ...violation.nodes.map((node) => `  cible : ${node.target.join(" ")}`),
    ].join("\n"),
  );
  throw new Error(
    `${blocking.length} violation(s) d'accessibilité bloquante(s) (WCAG 2.1 A/AA + SC 2.5.8 (target-size)) :\n${details.join("\n")}`,
  );
}
