import * as React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { PlatformChoice } from "./components/PlatformChoice";

function Example({ names, locked }: { names: string[]; locked?: boolean }) {
  const [value, setValue] = React.useState("");
  return <fieldset disabled={locked}>
    <PlatformChoice label="Plan" segments required value={value} onChange={e => setValue(e.target.value)}>
      <option value="" disabled>Choose</option>
      {names.map(name => <option value={name} key={name}>{name}</option>)}
    </PlatformChoice>
  </fieldset>;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it("preserves a required choice and the enclosing fieldset lock", () => {
  vi.stubGlobal("React", React);
  const names = ["Trial", "Monthly"];
  const { rerender } = render(<I18nProvider><Example names={names} /></I18nProvider>);
  const field = screen.getByRole("combobox");
  expect(field).toBeInvalid();
  fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
  expect(field).toHaveValue("Monthly");
  expect(field).toBeValid();
  rerender(<I18nProvider><Example names={names} locked /></I18nProvider>);
  const trial = screen.getByRole("button", { name: "Trial" });
  expect(trial).toBeDisabled();
  fireEvent.click(trial);
  expect(field).toHaveValue("Monthly");
});

it.each(["en", "ar"])("searches names, recovers from no matches and commits one choice · %s", async locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const names = ["القدس", "الأرز", "Cedar", "Orange", "Olive"];
  render(<I18nProvider><Example names={names} /></I18nProvider>);
  const trigger = screen.getByRole("button", { name: /Plan/ });
  fireEvent.click(trigger);
  const sheet = within(await screen.findByRole("dialog"));
  const search = sheet.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "missing" } });
  expect(sheet.queryByRole("button", { name: "Cedar" })).toBeNull();
  expect(sheet.getByRole("status")).toHaveTextContent(/\S/);
  fireEvent.change(search, { target: { value: "الارز" } });
  expect(sheet.getByRole("status")).toHaveTextContent("Plan · 1");
  fireEvent.click(sheet.getByRole("button", { name: "الأرز" }));
  expect(screen.getByRole("combobox")).toHaveValue("الأرز");
  fireEvent.click(trigger);
  expect(within(await screen.findByRole("dialog")).getByRole("button", { name: "الأرز", pressed: true })).toBeVisible();
});
