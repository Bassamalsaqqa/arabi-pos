import { acceptedCommand, branchTickets, completed, assignmentKey, pendingKey, holdKey, otherTerminal, reviewKey, terminalKey as signal, tenderTab as tab } from "./ticketStorage";

type Post = () => Promise<void>;
type Admit = () => Post | void;

// A cash handback and a new sale both claim the same recorded tender.
// Admission must check and write the journal synchronously, before any network work.
export async function withCheckoutLock(scope: string, admit: Admit) {
  const key = pendingKey(scope);
  if (navigator.locks) return navigator.locks.request(key, () => admit()?.());
  const post = await admitWithIndexedDB(key, admit);
  return post?.();
}

// Overlapping readwrite transactions on a store are exclusive across tabs. Run
// admission inside the request callback, while the transaction is active. No
// lock record survives a crash. The pending journal protects the subsequent POST.
function admitWithIndexedDB(key: string, admit: Admit) {
  return new Promise<Post | void>((resolve, reject) => {
    const opening = indexedDB.open("pos.tender-admission", 1);
    let waiting = true;
    const fail = () => {
      waiting = false;
      clearTimeout(timer);
      reject(new Error("Tender storage unavailable"));
    };
    const timer = setTimeout(fail, 5000);
    opening.onblocked = opening.onerror = fail;
    opening.onupgradeneeded = () => opening.result.createObjectStore("registers");
    opening.onsuccess = () => {
      const db = opening.result;
      try {
        if (!waiting) return;
        const transaction = db.transaction("registers", "readwrite");
        transaction.onabort = fail;
        transaction.objectStore("registers").get(key).onsuccess = () => {
          // A stalled open or queued request must never submit after a timeout.
          if (!waiting) return;
          clearTimeout(timer);
          try { resolve(admit()); }
          catch (error) { reject(error); }
        };
      } catch { fail(); }
      finally { db.close(); }
    };
  });
}

// The storage signal disables controls in other tabs. Web Locks serialize admission and
// let the next tab distinguish a crashed terminal dialog from an active one.
export function canTakeTender(scope: string, command: string) {
  const paid = acceptedCommand(scope);
  return !localStorage.getItem(reviewKey(scope)) && !completed(scope, command) && (!paid || paid === command) && !otherTerminal(scope) && !localStorage.getItem(assignmentKey(scope))
    && !localStorage.getItem(pendingKey(scope)) && !localStorage.getItem(holdKey(scope));
}

export async function checkClosedTerminal(scope: string) {
  const key = signal(scope);
  const before = localStorage.getItem(key);
  if (!before || before === tab || !navigator.locks) return;
  await navigator.locks.request(key, { ifAvailable: true }, lock => {
    if (lock && localStorage.getItem(key) === before) {
      localStorage.removeItem(key);
      window.dispatchEvent(new Event("pos:payment-access"));
    }
  });
}

/** Probe only lock names for this store. Never release another live dialog. */
export async function checkBranchTerminals(storeId: string) {
  if (!navigator.locks) return;
  const prefix = branchTickets(storeId);
  const keys = Object.keys(localStorage).filter(key => key.startsWith(prefix) && key.endsWith(".taking"));
  await Promise.all(keys.map(key => checkClosedTerminal(key.slice(0, -".taking".length))));
}

export function openTender(scope: string, command: string, ready: (result: boolean) => void, employeeScope?: string) {
  const key = signal(scope);
  const actor = employeeScope ? signal(employeeScope + ".payments") : undefined;
  let closed = false;
  let finish: (() => void) | undefined;
  const enter = async () => {
    if (closed) return;
    if (!navigator.locks && (otherTerminal(scope) || (actor && localStorage.getItem(actor)))) return ready(false);
    localStorage.setItem(key, tab);
    try {
      if (!navigator.locks && actor) localStorage.setItem(actor, tab);
      if (!canTakeTender(scope, command)) return ready(false);
      await new Promise<void>(resolve => { finish = resolve; ready(true); });
    } finally {
      if (localStorage.getItem(key) === tab) localStorage.removeItem(key);
      if (!navigator.locks && actor && localStorage.getItem(actor) === tab) localStorage.removeItem(actor);
    }
  };
  const bySubject = () => navigator.locks.request(key, { ifAvailable: true }, lock => lock ? enter() : ready(false));
  const acquire = !navigator.locks ? enter() : actor
    ? navigator.locks.request(actor, { ifAvailable: true }, lock => lock ? bySubject() : ready(false))
    : bySubject();
  void acquire.catch(() => { if (!closed) ready(false); });
  const release = () => {
    closed = true;
    finish?.();
  };
  window.addEventListener("pagehide", release);
  return () => { window.removeEventListener("pagehide", release); release(); };
}
