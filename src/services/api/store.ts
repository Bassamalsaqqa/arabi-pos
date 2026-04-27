import type { Store, User } from "@/types";
import { store, users } from "./mockData";
import { ok } from "./_utils";

export const storeApi = {
  getCurrentStore: () => ok<Store>({ ...store }),
  updateStore: (patch: Partial<Store>) => {
    Object.assign(store, patch);
    return ok<Store>({ ...store });
  },
  listUsers: () => ok<User[]>(users.map((u) => ({ ...u }))),
};
