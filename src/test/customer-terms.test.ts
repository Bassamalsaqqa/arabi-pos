import { afterEach, describe, expect, it } from "vitest";
import { authApi } from "@/services/api/auth";
import { customerDebtsApi as accounts } from "@/services/api/customerDebts";
import { customers } from "@/services/api/mockData";

describe("demo customer terms", () => {
  const initial = customers.length;
  afterEach(async () => {
    customers.splice(initial);
    await authApi.logout();
  });

  it("allows contacts without granting credit and preserves previously approved terms", async () => {
    await authApi.login("demo-shop", "cashier", "demo");
    const contact = { name: "آية", paymentTermsDays: 0 };
    expect(() => accounts.createCustomer({ ...contact, creditLimit: null })).toThrow();
    expect(() => accounts.createCustomer({ ...contact, creditLimit: 1 })).toThrow();
    expect(() => accounts.createCustomer({ ...contact, paymentTermsDays: 1 })).toThrow();
    expect(customers).toHaveLength(initial);
    const buyer = await accounts.createCustomer(contact);
    expect(buyer.creditLimit).toBe(0);

    await authApi.login("demo-shop", "manager", "demo");
    await authApi.selectStore(buyer.storeId);
    const terms = { creditLimit: 30.25, paymentTermsDays: 7 };
    await accounts.updateCustomer(buyer.id, { ...contact, ...terms });

    await authApi.login("demo-shop", "cashier", "demo");
    expect(() => accounts.updateCustomer(buyer.id, { ...contact, ...terms, creditLimit: null })).toThrow();
    expect(() => accounts.updateCustomer(buyer.id, { ...contact, ...terms, paymentTermsDays: 0 })).toThrow();
    expect(await accounts.updateCustomer(buyer.id, { name: "Aya" })).toMatchObject(terms);
    expect(await accounts.updateCustomer(buyer.id, { name: "Aya", ...terms })).toMatchObject(terms);

    await authApi.login("demo-shop", "owner", "demo");
    await authApi.selectStore(buyer.storeId);
    const cleared = await accounts.updateCustomer(buyer.id, { name: "Aya", creditLimit: null });
    expect(cleared.creditLimit == null).toBe(true);
    expect(cleared.paymentTermsDays).toBe(7);
  });
});
