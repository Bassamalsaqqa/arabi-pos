import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { base } from "./shop";

export function openFixture(baseURL: string | undefined) {
  const path = resolve("backend/database/e2e.sqlite");
  const file = lstatSync(path);
  if (baseURL !== "http://127.0.0.1:4173" || base !== "http://127.0.0.1:8001/api/v1" ||
      !file.isFile() || file.nlink !== 1 || realpathSync(path) !== path) {
    throw new Error("Only the private local E2E fixture may be updated.");
  }
  // Laravel can still be recording a request while the browser prepares the next state.
  return new DatabaseSync(path, { timeout: 5000 });
}
