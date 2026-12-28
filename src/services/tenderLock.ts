import { acceptedCommand, branchTickets, completed, assignmentKey, pendingKey, holdKey, otherTerminal, reviewKey, terminalKey as signal, tenderTab as tab } from "./ticketStorage";

type Post = () => Promise<void>;
type Admit = () => Post | void;

export class TenderBusy extends Error {
  constructor() { super("Payment in progress"); }
}

// Web Locks still coordinate native callers. Both paths also need the same
// register gate because a peer may have no Web Locks in its browsing context.
export async function withCheckoutLock(scope: string, admit: Admit, action: "claim" | "retry" = "claim") {
  const key = pendingKey(scope);
  const enter = () => withRegisterGate(key, admit, action === "retry");
  return navigator.locks ? navigator.locks.request(key, enter) : enter();
}

// Admission checks and writes the journal synchronously in a readwrite transaction.
// Keep the connection (not the transaction) until the POST settles. A retry must
// win a version upgrade, which IndexedDB cannot grant while a sender is connected.
// A closed or crashed tab releases its connection without leaving a lock record.
function withRegisterGate(key: string, admit: Admit, retry: boolean) {
  const name = "pos.tender-admission." + key;
  return new Promise<void>((resolve, reject) => {
    let waiting = true;
    let connection: IDBDatabase | undefined;
    const fail = (error: Error) => {
      if (!waiting) return;
      waiting = false;
      clearTimeout(timer);
      connection?.close();
      reject(error);
    };
    const unavailable = () => fail(new Error("Tender storage unavailable"));
    const timer = setTimeout(unavailable, 5000);
    const open = (version?: number) => {
      const request = indexedDB.open(name, version);
      let upgraded = false;
      request.onerror = () => request.error?.name === "VersionError" ? fail(new TenderBusy()) : unavailable();
      request.onblocked = () => fail(new TenderBusy());
      request.onupgradeneeded = event => {
        upgraded = true;
        if (!event.oldVersion) request.result.createObjectStore("admission");
      };
      request.onsuccess = () => {
        const db = request.result;
        // Blocked and timed-out opens may still finish. Never run a late retry.
        if (!waiting) return db.close();
        connection = db;
        try {
          if (retry && !upgraded) {
            db.close();
            // A concurrent retry already won this version.
            if (version !== undefined) return fail(new TenderBusy());
            return open(db.version + 1);
          }
          const transaction = db.transaction("admission", "readwrite");
          transaction.onabort = unavailable;
          transaction.objectStore("admission").get(key).onsuccess = async () => {
            if (!waiting) return;
            waiting = false;
            clearTimeout(timer);
            try {
              await admit()?.();
              resolve();
            } catch (error) { reject(error); }
            finally { db.close(); }
          };
        } catch { unavailable(); }
      };
    };
    try { open(); } catch { unavailable(); }
  });
}

export function hasReview(scope: string) {
  return localStorage.getItem(reviewKey(scope)) !== null;
}

// The storage signal disables controls in other tabs. Web Locks serialize admission and
// let the next tab distinguish a crashed terminal dialog from an active one.
export function canTakeTender(scope: string, command: string) {
  const paid = acceptedCommand(scope);
  return !hasReview(scope) && !completed(scope, command) && (!paid || paid === command) && !otherTerminal(scope) && !localStorage.getItem(assignmentKey(scope))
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
