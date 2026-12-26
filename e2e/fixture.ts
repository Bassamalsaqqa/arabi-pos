import { DatabaseSync } from "node:sqlite";
import { fixturePath } from "../scripts/e2e-fixture.mjs";
import { base } from "./shop";

export function openFixture(baseURL: string | undefined) {
  if (baseURL !== "http://127.0.0.1:4173" || base !== "http://127.0.0.1:8001/api/v1") {
    throw new Error("Only the private local E2E fixture may be updated.");
  }
  // Laravel can still be recording a request while the browser prepares the next state.
  return new DatabaseSync(fixturePath(process.env), { timeout: 5000 });
}
