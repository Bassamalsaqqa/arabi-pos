import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { Product } from "@/types";
import { QuickProduct } from "./QuickProduct";

const auth = { abilities: ["catalog.write"], restricted: false, selectedStore: { id: "branch" } };
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS" }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote", apiBaseUrl: "/api/v1" } }));
vi.mock("@/services/authTokens", () => ({ authTokens: { get: () => "fixture" } }));

const barcode = "0036000291452";
const water: Product = { id: "water", storeId: "branch", categoryId: "c", active: true, barcode,
  name: "Water", nameAr: "مياه", price: 3.5, modifierGroupIds: [], unit: "piece", trackStock: true, stockQty: 0 };
const request = vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
const data = (result: unknown) => Response.json({ data: result });
const post = () => request.mock.calls.filter(([, options]) => options.method === "POST");

function open(code = barcode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const onCreated = vi.fn();
  const onClose = vi.fn();
  const view = render(<QueryClientProvider client={client}><I18nProvider>
    <QuickProduct code={code} onCreated={onCreated} onClose={onClose} />
  </I18nProvider></QueryClientProvider>);
  return { onCreated, onClose, ...view };
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", request);
  request.mockReset().mockImplementation(async (_, options) => data(options.method === "POST" ? water : []));
  auth.abilities = ["catalog.write"];
  auth.restricted = false;
  localStorage.setItem("pos.locale", "en");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.removeItem("pos.locale");
});

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it.each(["ar", "en"])("registers once from two fields in %s with zero stock and unspecified cost", async locale => {
  const ar = locale === "ar";
  localStorage.setItem("pos.locale", locale);
  const { onCreated, onClose } = open(ar ? "٠٠٣٦٠٠٠٢٩١٤٥٢" : barcode);
  expect(screen.getByText(barcode)).toBeVisible();
  expect(screen.getAllByRole("textbox")).toHaveLength(2);
  const name = ar ? "مياه" : "Water";
  type(ar ? "الاسم" : "Name", name);
  const price = ar ? "سعر البيع للقطعة" : "Sale price per piece";
  type(price, "12.345");
  const save = await screen.findByRole("button", { name: ar ? "حفظ" : "Save" });
  expect(save).toBeDisabled();
  type(price, ar ? "٣٫٥٠" : "3.50");
  fireEvent.click(save);
  fireEvent.click(save);
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith(water));
  expect(onCreated).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  expect(request.mock.calls[0][0]).toBe("/api/v1/products?search=" + barcode + "&active=all");
  expect(post()).toHaveLength(1);
  const body = JSON.parse(String(post()[0][1].body));
  expect(body).toMatchObject({ name, nameAr: ar ? name : "", barcode, price: 3.5, stockQty: 0, trackStock: true,
    unit: "piece", productType: "retail_item", menuVisible: false, active: true });
  expect(body).not.toHaveProperty("cost");
  expect(body).not.toHaveProperty("categoryId");
  expect(body.sku).toBeFalsy();
  expect(body).not.toHaveProperty("storeId");
});

it.each([["pos.sell"], ["inventory.adjust"], ["*", "restricted"]])("blocks unauthorized registration for %s before reading the catalog", (...roles) => {
  auth.abilities = roles;
  auth.restricted = roles.includes("restricted");
  open();
  expect(screen.getByRole("alert")).toHaveTextContent(/permission/);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it.each(["   ", "0".repeat(81)])("rejects an empty or overlength scan before lookup", code => {
  open(code);
  expect(screen.getByRole("alert")).toHaveTextContent(/barcode/);
  expect(request).not.toHaveBeenCalled();
});

it("blocks archived and ambiguous owners across barcode and SKU", async () => {
  const inactive = { ...water, active: false, barcode: undefined, sku: barcode };
  request.mockResolvedValueOnce(data([inactive])).mockResolvedValueOnce(data([inactive, { ...water, id: "second" }]));
  const first = open();
  expect(await screen.findByText(/inactive/)).toBeVisible();
  expect(screen.queryByText("Save")).toBeNull();
  expect(screen.queryByText("Use existing product")).toBeNull();
  first.unmount();
  open();
  expect(await screen.findByRole("alert")).toHaveTextContent(/Several products/);
  expect(screen.queryByText("Use existing product")).toBeNull();
  expect(post()).toHaveLength(0);
});

it("requires explicit review when another clerk registers the same code during save", async () => {
  request.mockResolvedValueOnce(data([]))
    .mockResolvedValueOnce(Response.json({ error: { fields: { barcode: ["Duplicate"] } } }, { status: 422 }))
    .mockResolvedValueOnce(data([water]));
  const { onCreated } = open();
  type("Name", "Water bottle");
  type("Sale price per piece", "4");
  fireEvent.click(await screen.findByText("Save"));
  const use = await screen.findByText("Use existing product");
  expect(screen.getByText("Water")).toBeVisible();
  expect(screen.getByText(/3\.50/)).toBeVisible();
  expect(onCreated).not.toHaveBeenCalled();
  fireEvent.click(use);
  expect(onCreated).toHaveBeenCalledWith(water);
  expect(post()).toHaveLength(1);
});

it("preserves draft and retry key after an unconfirmed write", async () => {
  request.mockResolvedValueOnce(data([])).mockResolvedValueOnce(Response.json({}, { status: 503 }));
  const { onCreated } = open();
  type("Name", "Water");
  type("Sale price per piece", "3.50");
  fireEvent.click(await screen.findByText("Save"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/unconfirmed/);
  expect(screen.getByLabelText("Name")).toHaveValue("Water");
  expect(screen.getByLabelText("Sale price per piece")).toHaveValue("3.50");
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  const keys = post().map(([, options]) => new Headers(options.headers).get("Idempotency-Key"));
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
});

it("does not expose a foreign branch result and retries the check without dropping typed fields", async () => {
  request.mockResolvedValueOnce(data([{ ...water, storeId: "other", name: "Other branch" }]));
  open();
  type("Name", "Water");
  expect(await screen.findByRole("alert")).toHaveTextContent(/check this code/);
  expect(screen.queryByText("Other branch")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Retry|Try again/ }));
  expect(await screen.findByText("Save")).toBeDisabled();
  expect(screen.getByLabelText("Name")).toHaveValue("Water");
  expect(post()).toHaveLength(0);
});

it("keeps a late create reply from a different product out of the caller", async () => {
  request.mockResolvedValueOnce(data([])).mockResolvedValueOnce(data({ ...water, barcode: "another" }));
  const { onCreated } = open();
  type("Name", "Water");
  type("Sale price per piece", "3.50");
  fireEvent.click(await screen.findByText("Save"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/product changed/i);
  expect(onCreated).not.toHaveBeenCalled();
  expect(post()).toHaveLength(1);
});
