import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionQueries } from "@/app/SessionQueries";
import { CustomerPicker } from "@/features/pos/components/CustomerPicker";
import { I18nProvider } from "@/i18n/I18nProvider";

const pickerPage = vi.hoisted(() => vi.fn());
vi.mock("@/services/api", () => ({ api: { customerDebts: { pickerPage } } }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: { id: "shop" } }), useCurrency: () => "ILS" }));

const previous = { id: "shop-cd5678", name: "سارة" };
const match = { id: "shop-ab1234", name: "أحمد" };
const page = (row: typeof match) => ({ rows: [row], nextCursor: null });
const searches = () => pickerPage.mock.calls.map(([term]) => term);

function show() {
  const onChange = vi.fn();
  render(<SessionQueries><I18nProvider><CustomerPicker onChange={onChange} /></I18nProvider></SessionQueries>);
  const field = screen.getByRole("textbox");
  const type = (value: string) => fireEvent.change(field, { target: { value } });
  return { field, type, onChange };
}

async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("React", React);
  pickerPage.mockReset().mockImplementation(async term => page(term ? match : previous));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("requests a printed code on its last digit and reuses the same normalized search", async () => {
  const { field, type } = show();
  await tick(1);
  expect(screen.getByRole("button", { name: /سارة/ })).toBeEnabled();
  type("#ab١٢٣");
  await tick(179);
  expect(searches()).toEqual([""]);
  type("#ab١٢٣٤");
  expect(searches()).toEqual(["", expect.stringMatching(/^#ab1234$/i)]);
  expect(field).toHaveValue("#ab١٢٣٤");
  expect(screen.queryByRole("button")).toBeNull();
  await tick(1);
  expect(screen.getByRole("button", { name: /أحمد/ })).toBeEnabled();
  type(" #ab1234 ");
  await tick(180);
  expect(pickerPage).toHaveBeenCalledTimes(2);
});

it.each([["أح", "أح"], ["#ab١٢٣", "#ab123"]])("debounces %s and hides stale choices through a rapid edit and clear", async (draft, term) => {
  const { type, onChange } = show();
  await tick(1);
  type(draft);
  expect(screen.queryByRole("button")).toBeNull();
  await tick(179);
  expect(searches()).toEqual([""]);
  await tick(1);
  expect(searches()).toEqual(["", term]);
  await tick(1);
  expect(screen.getByRole("button", { name: /أحمد/ })).toBeEnabled();
  type("س");
  type("سا");
  expect(screen.queryByRole("button")).toBeNull();
  type("");
  expect(screen.queryByRole("button", { name: /أحمد/ })).toBeNull();
  await tick(180);
  await tick(1);
  expect(searches()).toEqual(["", term, ""]);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /سارة/ }));
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: previous.id }));
});

it("keeps only the new code selectable when the previous request resolves last", async () => {
  let finish!: () => void;
  pickerPage.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(page(previous)); }));
  const { type, onChange } = show();
  type("#ab١٢٣٤");
  await tick(1);
  expect(screen.getByRole("button", { name: /أحمد/ })).toBeEnabled();
  finish();
  await tick(1);
  expect(screen.queryByRole("button", { name: /سارة/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: match.id }));
});
