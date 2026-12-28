import { DatabaseSync } from "node:sqlite";
import { fixturePath, origins } from "../scripts/e2e-fixture.mjs";
import { base } from "./shop";

export function openFixture(baseURL: string | undefined) {
  const { pos, api } = origins();
  if (baseURL !== pos || base !== api + "/api/v1") {
    throw new Error("Only the private local E2E fixture may be updated.");
  }
  // Laravel can still be recording a request while the browser prepares the next state.
  return new DatabaseSync(fixturePath(process.env), { timeout: 5000 });
}
