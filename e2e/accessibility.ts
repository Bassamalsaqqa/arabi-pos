import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";

export async function accessibilityFailures(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  return result.violations.flatMap(rule => rule.nodes.slice(0, 8).map(node => ({
    rule: rule.id,
    target: node.target.join(" "),
    issue: node.failureSummary,
  })));
}
