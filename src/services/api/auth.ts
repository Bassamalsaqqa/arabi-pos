import { ok } from "./_utils";
import type { User } from "@/types";
import { users } from "./mockData";

export const authApi = {
  /** Mock login — accepts anything. Returns the first owner user as the signed-in user. */
  login: async (_username: string, _password: string) => {
    const u = users.find((x) => x.role === "owner") ?? users[0];
    localStorage.setItem("pos.currentUserId", u.id);
    return ok<User>({ ...u });
  },
  logout: async () => {
    localStorage.removeItem("pos.currentUserId");
    return ok({ ok: true });
  },
  current: () => {
    const id = typeof window !== "undefined" ? localStorage.getItem("pos.currentUserId") : null;
    const u = users.find((x) => x.id === id) ?? null;
    return ok<User | null>(u ? { ...u } : null);
  },
};
