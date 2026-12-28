import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { matchesDevice } from "@/services/ticketStorage";
import { createClientId } from "@/utils/runtime";

// A claim has its own empty database. Opening it BEFORE publishing the claim
// lets any tab prove the instruction has gone away, even without Web Locks,
// storage events or a running timer in the owner. Closing a tab releases it.
const database = (id: string) => "pos.cash-offer." + id;

function reserve(id: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(database(id));
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function release(db: IDBDatabase) {
  db.close();
  // The database holds no data. A peer may already have queued its deletion.
  try { indexedDB.deleteDatabase(db.name); } catch { /* A future probe can remove it. */ }
}

type Offer = { key: string; value: string; db: IDBDatabase };

export function useCashOffer(key: string, claim: string | undefined) {
  const [offer, setOffer] = useState<Offer>();
  const [released, setReleased] = useState<string>();
  const [failedProbe, setFailedProbe] = useState<string>();
  const ownsOffer = offer?.key === key && offer.value === claim;
  const id: string | undefined = claim && JSON.parse(claim)[2];
  const awaitingOwner = !!id && !ownsOffer && released !== claim;
  const probeFailed = awaitingOwner && failedProbe === claim;
  const retryProbe = useCallback(() => setFailedProbe(undefined), []);
  const active = useRef(false);

  useLayoutEffect(() => {
    active.current = true;
    const hide = () => {
      active.current = false;
      // A page restored from the back/forward cache must ask for confirmation.
      flushSync(() => setOffer(undefined));
    };
    const resume = () => { active.current = true; };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", resume);
    return () => {
      active.current = false;
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", resume);
    };
  }, []);

  // Release only after React has removed the instruction from the panel.
  useLayoutEffect(() => {
    if (offer && !ownsOffer) setOffer(undefined);
  }, [ownsOffer, offer]);
  useLayoutEffect(() => {
    if (offer) return () => release(offer.db);
  }, [offer]);

  useLayoutEffect(() => {
    if (!awaitingOwner) return;
    if (probeFailed) {
      window.addEventListener("pos:payment-access", retryProbe);
      window.addEventListener("focus", retryProbe);
      return () => {
        window.removeEventListener("pos:payment-access", retryProbe);
        window.removeEventListener("focus", retryProbe);
      };
    }
    let live = true;
    const fail = () => { if (live) setFailedProbe(claim); };
    try {
      // A blocked deletion stays queued until the connection closes. It can
      // enable a fresh decision, never replay an earlier button press.
      const probe = indexedDB.deleteDatabase(database(id));
      probe.onsuccess = () => { if (live) setReleased(claim); };
      probe.onerror = fail;
    } catch { fail(); }
    return () => { live = false; };
  }, [awaitingOwner, claim, id, probeFailed, retryProbe]);

  const withOffer = useCallback(async (cashText: string, admit: (publish: (device: string) => void) => Promise<void>) => {
    const id = createClientId();
    const db = await reserve(id);
    if (!active.current) return release(db);
    let valid = true;
    let published = false;
    db.onclose = () => {
      valid = false;
      flushSync(() => setOffer(current => current?.db === db ? undefined : current));
    };
    try {
      await admit(device => {
        if (!active.current || !valid) return;
        if (!matchesDevice(device)) throw new Error("Payment device changed");
        const value = JSON.stringify([device, cashText, id]);
        localStorage.setItem(key, value);
        if (localStorage.getItem(key) !== value) throw new Error("Cash return not saved");
        flushSync(() => setOffer({ key, value, db }));
        published = true;
      });
    } finally {
      if (!published) release(db);
    }
  }, [key]);
  const show = () => {
    if (ownsOffer) setReleased(claim);
    setOffer(undefined);
  };
  return { ownsOffer, awaitingOwner, withOffer, show, probeFailed, retryProbe };
}
