import type { Menu } from "./basket";
import { menuApi, MenuUnavailable } from "./menuApi";

export type MenuProblem = "hidden" | "offline";
export const slug = location.pathname.split("/").filter(Boolean)[0] ?? "";

function startRequest() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  // The GET can fail before React mounts. Handle rejection immediately.
  const result = menuApi.get(slug, controller.signal)
    .catch((error): MenuProblem => error instanceof MenuUnavailable ? "hidden" : "offline")
    .finally(() => clearTimeout(timeout));
  return { controller, result, users: 0 };
}

let pending = slug ? startRequest() : undefined;

export function subscribeMenu(receive: (value: Menu | MenuProblem) => void) {
  if (!slug) return;
  const request = pending ??= startRequest();
  request.users++;
  let active = true;
  request.result.then(value => {
    if (pending === request) pending = undefined;
    if (active) receive(value);
  });
  return () => {
    active = false;
    request.users--;
    // StrictMode reattaches synchronously. Abort only on a real unmount.
    queueMicrotask(() => {
      if (!request.users && pending === request) {
        pending = undefined;
        request.controller.abort();
      }
    });
  };
}
