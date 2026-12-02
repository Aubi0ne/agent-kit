import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";

// WCAG 2.1 niveaux A et AA : le socle attendu d'un parcours réel.
const WCAG_21_A_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

export async function assertNoA11yViolations(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_21_A_AA).analyze();
  const blocking = violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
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
    `${blocking.length} violation(s) d'accessibilité serious/critical (WCAG 2.1 A/AA) :\n${details.join("\n")}`,
  );
}
