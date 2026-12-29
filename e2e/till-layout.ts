import { expect, type Page } from "@playwright/test";

export async function checkTill(page: Page) {
  // Wait for the till's ResizeObserver before choosing the single-pane control.
  await expect.poll(() => page.locator(".pos-canvas").evaluate(till =>
    till.getAttribute("data-single") === String(innerWidth < 864 || till.clientHeight < 472),
  )).toBe(true);
  const show = page.getByTestId("show-ticket");
  if (await show.isVisible()) await show.click();
  const rows = page.getByTestId("ticket-lines");
  const cash = page.locator("#cash-received");
  await expect(rows).toBeVisible();
  await expect(cash).toBeVisible();
  const inspect = async () => {
    const issues = await page.evaluate(() => {
      const failures: string[] = [];
      const check = (selector: string, height: number, count: number) => {
        const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
        if (nodes.length !== count) failures.push(selector + " count " + nodes.length);
        for (const el of nodes) {
          const rect = el.getBoundingClientRect();
          let l = 0, t = 0, r = innerWidth, b = innerHeight;
          for (let parent = el.parentElement; parent; parent = parent.parentElement) {
            const style = getComputedStyle(parent), box = parent.getBoundingClientRect();
            if (style.overflowX !== "visible") {l=Math.max(l,box.left);r=Math.min(r,box.right);}
            if (style.overflowY !== "visible") {t=Math.max(t,box.top);b=Math.min(b,box.bottom);}
          }
          if (rect.left < l-1 || rect.right > r+1 || rect.top < t-1 || rect.bottom > b+1 ||
            rect.width < 44 || rect.height < height-1) failures.push(selector + " clipped or small " + JSON.stringify(rect.toJSON()));
          if (selector.includes("action") && !el.matches(":disabled")) {
            const hit = document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
            if (!hit || !el.contains(hit)) failures.push(selector + " obstructed by " + hit?.outerHTML.slice(0, 120));
          }
        }
      };
      check("[data-testid=ticket-lines]",88,1);
      check("#cash-received",44,1);
      check(".till-actions .pos-action-primary",48,1);
      check(".till-actions .pos-action-secondary",44,3);
      if (document.documentElement.scrollWidth > innerWidth+1) failures.push("horizontal document overflow");
      return failures;
    });
    expect(issues).toEqual([]);
  };
  await inspect();
  await cash.fill("");
  await cash.pressSequentially("1.05");
  await expect(cash).toHaveValue("1.05");
  await expect(cash).toBeFocused();
  await inspect();
  await cash.fill("١٫٠٥");
  await expect(cash).toHaveValue("1.05");
  await cash.fill("1.059");
  await expect(cash).toHaveAttribute("aria-invalid","true");
  await expect(page.locator(".till-actions .pos-action-primary")).toBeDisabled();
  await cash.fill("");
}
