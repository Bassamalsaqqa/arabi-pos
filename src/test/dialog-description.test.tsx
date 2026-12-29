import * as React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { I18nProvider } from "@/i18n/I18nProvider";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("links only the currently mounted dialog description, including after loading", () => {
  vi.stubGlobal("React", React);
  const warn = vi.spyOn(console, "warn");
  const view = (description?: string) => <I18nProvider>
    <Dialog open>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Transfer</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
      </DialogContent>
    </Dialog>
  </I18nProvider>;
  const { rerender } = render(view());
  const dialog = screen.getByRole("dialog", { name: "Transfer" });
  expect(dialog).not.toHaveAttribute("aria-describedby");
  rerender(view("الفرع · T-1"));
  expect(dialog).toHaveAccessibleDescription("الفرع · T-1");
  rerender(view());
  expect(dialog).not.toHaveAttribute("aria-describedby");
  expect(warn).not.toHaveBeenCalledWith(expect.stringMatching(/Description|aria-describedby/));
});
