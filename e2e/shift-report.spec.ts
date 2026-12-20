import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  for (const paperWidth of ["58mm", "80mm"] as const) {
    test(`closed shift in ${locale} fits a phone and ${paperWidth} paper`, async ({ page, request }) => {
      const ar = locale === "ar";
      const { session, headers } = await shop(request, "blank");
      const settings = (await (await request.get(base + "/store/settings", { headers })).json()).data;
      settings.receipt.paperWidth = paperWidth;
      settings.localization.timezone = "Asia/Hebron";
      const saved = await request.patch(base + "/store/settings", { headers, data: { settings } });
      expect(saved.ok(), await saved.text()).toBeTruthy();
      const opened = await request.post(base + "/cash-sessions", {
        headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 135 },
      });
      expect(opened.ok(), await opened.text()).toBeTruthy();
      const drawer = (await opened.json()).data;
      await page.setViewportSize({ width: 320, height: 568 });
      await visit(page, session.token, "/cash-sessions", locale);
      const close = ar ? "إغلاق الجلسة" : "Close session";
      await page.getByRole("button", { name: close, exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.locator("#closing-amount").fill(ar ? "١٣٤٫٥٠" : "134.50");
      const reason = ar ? "عجز بعد إعادة العد" : "Short after recount";
      await dialog.locator("#variance-reason").fill(reason);
      await dialog.getByRole("button", { name: close, exact: true }).click();

      const paper = dialog.locator("[data-receipt]");
      const title = ar ? "تقرير الوردية" : "Shift report";
      const branch = ar ? "رام الله" : "Ramallah";
      const print = dialog.getByRole("button", { name: ar ? "طباعة التقرير" : "Print report", exact: true });
      await expect(paper).toHaveAttribute("data-receipt", paperWidth);
      await expect(dialog).toHaveAccessibleName(title);
      await expect(dialog.getByText(title, { exact: true }).and(dialog.locator(":visible"))).toHaveCount(1);
      await expect(paper.getByText(branch, { exact: true })).toBeVisible();
      await expect(paper).not.toContainText(ar ? "Ramallah" : "رام الله");
      await expect(paper.getByText(drawer.id.slice(-8), { exact: true })).toBeVisible();
      await expect(paper).toContainText(ar ? "عجز في الدرج" : "Drawer short");
      await expect(print).toBeEnabled();
      await expect(print).toBeInViewport({ ratio: 1 });

      const history = await request.get(base + "/cash-sessions", { headers });
      const [closed] = (await history.json()).data;
      expect(closed).toMatchObject({ id: drawer.id, status: "closed", difference: -0.5 });
      const stamps = paper.locator("header time");
      await expect(stamps).toHaveCount(2);
      for (const [i, iso] of [closed.openedAt, closed.closedAt].entries()) {
        const date = new Date(iso);
        const day = date.toLocaleDateString("en-GB", { timeZone: "Asia/Hebron" });
        const clock = date.toLocaleTimeString("en-GB", { timeZone: "Asia/Hebron", hour: "2-digit", minute: "2-digit" });
        const stamp = stamps.nth(i);
        await expect(stamp).toHaveAttribute("datetime", iso);
        await expect(stamp).toHaveCSS("direction", "ltr");
        await expect(stamp).toHaveCSS("unicode-bidi", "isolate");
        await expect(stamp).toHaveText(day + ", " + clock);
        const operator = stamp.locator("..").locator("bdi");
        await expect(operator).toHaveText("Shop Owner");
        expect(await operator.evaluate(node => node.getBoundingClientRect().top >=
          node.closest("dd")!.querySelector("time")!.getBoundingClientRect().bottom - 1)).toBe(true);
      }
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await paper.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const journal = paper.locator("details");
      await journal.locator("summary").click();
      await expect(journal.getByRole("listitem").first()).toBeVisible();
      await expect(print).toBeInViewport({ ratio: 1 });

      await page.emulateMedia({ media: "print" });
      await expect(paper).toBeVisible();
      await expect(paper.getByText(title, { exact: true })).toBeVisible();
      await expect(paper.getByText(branch, { exact: true })).toBeVisible();
      await expect(stamps.first()).toBeVisible();
      await expect(stamps.last()).toBeVisible();
      await expect(journal).toBeHidden();
      await expect(dialog.locator("button:visible")).toHaveCount(0);
      for (const field of [reason, "135.00", "134.50", "0.50", "0.00"]) await expect(paper).toContainText(field);
      const bounds = await paper.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const overflow = Array.from(el.querySelectorAll("header, dt, dd, time, p, bdi")).some(node => {
          const box = node.getBoundingClientRect();
          return box.width > 0 && (box.left < rect.left - 1 || box.right > rect.right + 1 || box.bottom > rect.bottom + 1);
        });
        const region = el.parentElement!;
        return { width: rect.width, overflow, clipped: el.scrollWidth > el.clientWidth + 1 || region.scrollHeight > region.clientHeight + 1 };
      });
      expect(Math.abs(bounds.width - parseInt(paperWidth, 10) * 96 / 25.4)).toBeLessThan(1);
      expect(bounds.overflow || bounds.clipped).toBe(false);
      if (process.env.POS_EVIDENCE_DIR) {
        await page.pdf({ width: paperWidth, height: "300mm",
          path: `${process.env.POS_EVIDENCE_DIR}/shift-${locale}-${paperWidth}.pdf` });
      }
    });
  }
}
