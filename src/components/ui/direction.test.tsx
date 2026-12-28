import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { LangSwitch } from "@/components/LangSwitch";
import { Select, SelectTrigger } from "./select";
import { Tabs, TabsList, TabsTrigger } from "./tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

function mount(dir?: "ltr" | "rtl") {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "ar");
  render(<I18nProvider>
    <LangSwitch />
    <Select dir={dir}><SelectTrigger>Store</SelectTrigger></Select>
    <Tabs dir={dir} defaultValue="one">
      <TabsList>
        {["one", "two", "three"].map(name => <TabsTrigger key={name} value={name}>{name}</TabsTrigger>)}
      </TabsList>
    </Tabs>
    <DropdownMenu dir={dir}>
      <DropdownMenuTrigger>Options</DropdownMenuTrigger>
      <DropdownMenuContent><DropdownMenuItem>Today</DropdownMenuItem></DropdownMenuContent>
    </DropdownMenu>
  </I18nProvider>);
}

async function checkDirection(dir: "rtl" | "ltr") {
  expect(screen.getByRole("combobox")).toHaveAttribute("dir", dir);
  const first = screen.getByRole("tab", { name: "one" });
  act(() => first.focus());
  fireEvent.keyDown(first, { key: dir === "rtl" ? "ArrowLeft" : "ArrowRight" });
  await waitFor(() => expect(screen.getByRole("tab", { name: "two" })).toHaveFocus());

  fireEvent.keyDown(screen.getByText("Options"), { key: "Enter" });
  const menu = await screen.findByRole("menu");
  expect(menu).toHaveAttribute("dir", dir);
  fireEvent.keyDown(menu, { key: "Escape" });
}

it("keeps field, keyboard and menu direction in sync with the language switch", async () => {
  mount();
  await checkDirection("rtl");
  fireEvent.click(screen.getByText("English"));
  await checkDirection("ltr");
  fireEvent.click(screen.getByText("العربية"));
  await checkDirection("rtl");
});

it("respects an explicit component direction in an Arabic workspace", async () => {
  mount("ltr");
  await checkDirection("ltr");
});
