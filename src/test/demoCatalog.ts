import { authApi } from "@/services/api/auth";
import { STORE_ID } from "@/services/api/mockData";

export async function signInCatalogManager() {
  await authApi.login("demo-shop", "manager", "demo");
  await authApi.selectStore(STORE_ID);
  return async () => { await authApi.logout(); };
}
