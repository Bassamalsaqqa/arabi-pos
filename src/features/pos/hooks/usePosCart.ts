import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useScanRollback } from "@/hooks/useScannerGuard";
import type { Customer, DiscountInput, OrderItemModifier, PaymentMethod, Product, StoreSettings } from "@/types";
import { moneyText, readMoney } from "@/utils/numbers";
import { createClientId } from "@/utils/runtime";
import { canTakeTender, checkClosedTerminal, hasReview } from "@/services/tenderLock";
import {
  acceptedKey, cashReturnMarker, completed, completionKey, currentCashChoice, draftKey, loadDraft, matchesDevice, needsTenderJournal, openTicketKey, pendingCheckout,
  pendingHold, pendingKey, readDraft, saleId, sameTicket, saveDraft, ticketClosed, ticketIdentity, validCashChoice, type TicketDraft,
} from "@/services/ticketStorage";
import { useTicketCustomer } from "./useTicketCustomer";
import {
  accountIssue, accountLimits, tryAddProductLine, cashChangeDue, cashRemaining, cents, paymentTotal, canCompleteCart,
  cartSubtotal, cartTotal, removeCartLine, updateLineQuantity,
} from "../utils/cart";
import type { CartLine, PendingPayment, PosCartSnapshot } from "../types";

type Addition = Pick<CartLine, "product" | "modifiers"> & { code?: string; quantity?: number; beforeScan?: CartLine[] };
type TicketState = { draft: TicketDraft; previous?: TicketDraft; addition?: Addition; rejected?: Addition };

type CashWrite = {
  kind: "entry" | "correction" | "return" | "held";
  claim?: string;
  cashText: string;
  priorCashText?: string;
  scanRollback?: boolean;
  unconfirmedCashText?: string;
  cashChoice?: true;
};

function watchTender(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener("pos:payment-access", notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener("pos:payment-access", notify);
  };
}

function emptyTicket(): TicketDraft {
  const commandId = createClientId();
  return { lines: [], paymentMethod: "cash", payments: [], cashText: "", changeDue: 0, cashReceived: 0, commandId, ticketId: commandId };
}

function restore(scope: string) {
  try {
    const draft = loadDraft(scope) ?? emptyTicket();
    return { draft, invalid: false, paidVersion: needsTenderJournal(scope, draft) ? draft.commandId : undefined };
  } catch { return { draft: emptyTicket(), invalid: true }; }
}

function paymentOptions(settings?: StoreSettings["payments"]) {
  const methods: PaymentMethod[] = [];
  if (!settings) return methods;
  if (settings.cashEnabled) methods.push("cash");
  if (settings.cardEnabled) methods.push("card");
  if (settings.debtEnabled) methods.push("debt");
  if (settings.storeCreditEnabled) methods.push("store_credit");
  return methods;
}

export function usePosCart(scope: string, sessionId?: string, settings?: StoreSettings["payments"]) {
  const [initial] = useState(() => restore(scope));
  const [{ draft, previous, addition, rejected }, setTicket] = useState<TicketState>({ draft: initial.draft });
  const paidVersion = useRef(initial.paidVersion);
  const [stale, setStale] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(initial.invalid);
  const [draftFailed, setStorageFailed] = useState(restoreFailed);
  const [failedEdit, setFailedEdit] = useState<CashWrite & { commandId: string }>();
  const saved = useRef<TicketDraft>();
  // A repaired journal can become readable on a same-tab retry, without a storage event.
  const recoveryKey = useRef<string>();
  useLayoutEffect(() => {
    if (!restoreFailed) return;
    try { recoveryKey.current = pendingCheckout(scope)?.idempotencyKey; }
    catch { recoveryKey.current = undefined; }
  });
  const tenderAccess = useSyncExternalStore(watchTender, () => {
    try {
      if (hasReview(scope)) return "review";
      return !canTakeTender(scope, draft.commandId) && !pendingCheckout(scope) && !pendingHold(scope)
        ? "other" : "available";
    } catch { return "unreadable"; }
  });
  const reviewOpen = tenderAccess === "review";
  const otherPayment = reviewOpen || tenderAccess === "other";
  const tenderReadFailed = tenderAccess === "unreadable";
  useLayoutEffect(() => {
    if (otherPayment) void checkClosedTerminal(scope).catch(() => setStorageFailed(true));
  }, [scope, otherPayment]);
  const failedCash = failedEdit?.commandId === draft.commandId ? failedEdit : undefined;
  // Until a keyboard burst is classified its raw text belongs only in the active input.
  const entry = failedCash?.scanRollback
    ? { ...draft, cashText: failedCash.cashText, priorCashText: failedCash.priorCashText }
    : draft;
  const { lines, orderDiscount, payments, cashText, priorCashText } = entry;
  const beforeScan = addition?.beforeScan;
  const [typingCash, setTypingCash] = useState(false);
  const unconfirmedCash = draft.unconfirmedCashText !== undefined;
  const typingCashText = typingCash && !failedCash ? draft.unconfirmedCashText : undefined;
  // A failed decision belongs to its original command. A cleanup error after
  // a committed replacement must never be retried against the new command.
  const storageFailed = draftFailed || tenderReadFailed || !!failedCash;
  // A queued control can still call the previous render's handler after a
  // failed decision. Only handlers for the current draft and decision may edit.
  const currentEdit = useRef({ draft, failedCash });
  useLayoutEffect(() => { currentEdit.current = { draft, failedCash }; }, [draft, failedCash]);
  const isCurrent = () => currentEdit.current.draft === draft && currentEdit.current.failedCash === failedCash;
  const cashLocked = () => unconfirmedCash || currentEdit.current.draft.unconfirmedCashText !== undefined
    || !!failedCash || !!currentEdit.current.failedCash;
  // A customer chosen for one part follows that part. Only an explicit ticket
  // assignment (including a resumed hold) survives removing the last such part.
  const paymentCustomer = payments.find(p => p.customerId)?.customerId;
  const customerId = draft.customerId ?? paymentCustomer;
  const enabled = useMemo(() => paymentOptions(settings), [settings]);
  const customer = useTicketCustomer(customerId);
  const subtotal = useMemo(() => cartSubtotal(lines), [lines]);
  const total = useMemo(() => cartTotal(lines, orderDiscount), [lines, orderDiscount]);
  const paidSoFar = paymentTotal(payments);
  const remainingDue = cashRemaining(total, paidSoFar);
  const cashReceived = readMoney(cashText) ?? 0;
  const changeDue = cashChangeDue(remainingDue, cashReceived);
  const paidCash = cashReceived > 0;
  // A legacy handback still locks edits even when its amount is unusable.
  const locked = unconfirmedCash || tenderReadFailed || !!failedCash || payments.length > 0 || !!priorCashText || (!paidCash && initial.paidVersion === draft.commandId);
  const sessionChanged = !!sessionId && !!draft.cashSessionId && draft.cashSessionId !== sessionId;
  const snapshot: PosCartSnapshot = { ...entry, customerId, paymentMethod: "cash", cashReceived, changeDue };
  const policy = { enabled, ...accountLimits(customer.data) };
  const checkingAccount = !!customerId && (customer.isPending || customer.isFetching);
  const issue = customerId && (!customer.isSuccess || customer.data?.id !== customerId)
    ? "customer" : accountIssue(payments, customerId, policy);
  const accountBlocked = checkingAccount || !!issue;
  const canComplete = !unconfirmedCash && !priorCashText && draft.pendingRemoval === undefined && !stale && !sessionChanged && !storageFailed && !accountBlocked
    && (!cashText || remainingDue > 0) && canCompleteCart(snapshot, !!sessionId, policy);

  useLayoutEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key !== completionKey(scope) && event.key !== acceptedKey(scope)
        && (!draft.ticketId || event.key !== openTicketKey(scope, draft.ticketId))) return;
      try {
        if ((event.key === completionKey(scope) && (event.newValue?.endsWith("." + saleId(scope, draft)) || event.newValue === "hold." + draft.commandId))
          || (draft.lines.length && ticketClosed(scope, draft.ticketId))) {
          paidVersion.current = undefined;
          setTicket({ draft: emptyTicket() });
          setStale(false);
        } else if (event.key === acceptedKey(scope) && (paidVersion.current || sameTicket(draft, readDraft(event.newValue)))) {
          setStale(true);
        }
      } catch { setStorageFailed(true); }
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [scope, draft]);

  useLayoutEffect(() => {
    // Wait for a readable payment before autosaving a restored ticket. A failed
    // read must not become a sticky write failure after the device is restored.
    if (restoreFailed || stale || tenderReadFailed || saved.current === draft) return;
    try {
      paidVersion.current = saveDraft(scope, draft, paidVersion.current, saved.current?.lines.length === 0);
      saved.current = draft;
      setStorageFailed(false);
    } catch { setStorageFailed(true); }
  }, [scope, draft, payments.length, restoreFailed, stale, tenderReadFailed]);

  // The storage event may still be queued when a duplicate tries to edit or clear.
  const peerRecordedPayment = (requireAccepted = false) => {
    if (!requireAccepted && paidVersion.current) return false;
    const accepted = readDraft(localStorage.getItem(acceptedKey(scope)));
    const changed = requireAccepted ? accepted?.commandId !== draft.commandId : sameTicket(draft, accepted);
    if (changed) setStale(true);
    return changed;
  };
  const failedWrite = (attempt?: CashWrite) => {
    if (!isCurrent()) return;
    if (!attempt) return setStorageFailed(true);
    const failure = { ...attempt, commandId: draft.commandId };
    currentEdit.current = { draft, failedCash: failure };
    setFailedEdit(failure);
  };
  const canEdit = (attempt?: CashWrite) => {
    if (restoreFailed || tenderReadFailed || (!attempt && cashLocked())) return false;
    try {
      // A peer can replace a claim before either storage event arrives. A read
      // exception must retain the decision, while a mismatch belongs to the peer.
      if (attempt && (cashReturnMarker(scope, draft.commandId) !== (attempt.claim ?? null)
        || (attempt.claim && !matchesDevice(JSON.parse(attempt.claim)[0])))) {
        window.dispatchEvent(new Event("pos:payment-access"));
        return false;
      }
      if (peerRecordedPayment(!!attempt?.claim)) return false;
      if (draft.cashChoice && !currentCashChoice(scope, draft)) {
        setStale(true);
        return false;
      }
      if (lines.length && ticketClosed(scope, draft.ticketId)) {
        setStale(true);
        return false;
      }
      return draft.pendingRemoval === undefined && !stale && !completed(scope, draft.commandId)
        && !pendingCheckout(scope) && !pendingHold(scope) && ((!paidVersion.current && !attempt?.claim) || canTakeTender(scope, draft.commandId));
    } catch {
      failedWrite(attempt);
      return false;
    }
  };
  const mutate = (change: (d: TicketDraft) => Partial<TicketDraft> & { addition?: Addition }, removable = false) => {
    if (!canEdit()) return;
    const commandId = createClientId();
    setTicket(state => {
      const current = state.draft;
      const { addition, ...patch } = change(current);
      // Resolve against the latest queued edit. A refused scan only updates
      // feedback, preserving the draft, retry identity and removal undo.
      if (addition && addition.quantity === undefined) return { ...state, addition: undefined, rejected: addition };
      return {
        draft: {
          ...current, ticketId: ticketIdentity(current), cashSessionId: current.cashSessionId ?? sessionId,
          ...patch, previousCommandId: current.commandId, commandId,
        },
        previous: removable ? current : patch.lines ? undefined : state.previous,
        addition, rejected: addition ? state.rejected : undefined,
      };
    });
  };
  const addProduct = (product: Product, modifiers: OrderItemModifier[] = [], quantity = 1, code?: string, choseProduct = false) => {
    if (locked || paidCash) return;
    mutate(current => {
      const { lines, added } = tryAddProductLine(current.lines, product, modifiers, quantity, code, choseProduct);
      return { lines, addition: { product, modifiers, code, quantity: added?.quantity,
        beforeScan: code && added ? current.lines : undefined } };
    });
  };
  const editLines = (edit: (current: CartLine[]) => CartLine[], removable = false) => {
    if (locked || paidCash) return;
    mutate(current => {
      const next = edit(current.lines);
      return next.length ? { lines: next } : emptyTicket();
    }, removable);
  };
  const reset = () => {
    try {
      if (tenderReadFailed || cashLocked() || peerRecordedPayment()) return;
    } catch { return failedWrite(); }
    if (restoreFailed) {
      // Clear is also available for unpaid tickets. Only a matching completion
      // that left no unresolved draft can release the failed restore.
      try {
        if (!recoveryKey.current || localStorage.getItem(completionKey(scope)) !== recoveryKey.current
          || localStorage.getItem(pendingKey(scope)) !== null || localStorage.getItem(acceptedKey(scope)) !== null
          || sessionStorage.getItem(draftKey(scope)) !== null) return;
      } catch { return; }
      setRestoreFailed(false);
    }
    setTicket({ draft: emptyTicket() });
  };
  const removeLine = (key: string) => {
    editLines(current => removeCartLine(current, key), true);
  };
  // Store financial edits before acknowledging them. A checked terminal approval is
  // recoverable even if the tab closes before the cashier returns to the ticket.
  const persistPayment = (patch: Partial<TicketDraft>, checkpoint = false) => {
    try {
      if (stale || !canTakeTender(scope, draft.commandId)) return false;
      const next = {
        ...draft, ticketId: ticketIdentity(draft), cashSessionId: draft.cashSessionId ?? sessionId, ...patch,
        previousCommandId: draft.commandId, commandId: checkpoint ? draft.commandId : createClientId(),
      };
      paidVersion.current = saveDraft(scope, next, paidVersion.current);
      if (!checkpoint) {
        saved.current = next;
        setTicket({ draft: next });
        setStorageFailed(false);
      }
      return true;
    } catch {
      return "storage" as const;
    }
  };
  const keyPending = useRef(false);
  const interruptedEntry = failedCash?.kind === "entry" && !failedCash.scanRollback ? failedCash.cashText
    : !failedCash ? typingCashText ?? cashText : undefined;
  const idleCash = useRef<TicketDraft>();
  const rememberKey = useScanRollback(draft, (original, end, candidate) => {
    keyPending.current = false;
    // Cash keystrokes replace the command, but never the ticket, lines or split.
    if (ticketIdentity(original) !== ticketIdentity(draft) || original.lines !== lines || original.payments !== payments) return;
    setTypingCash(false);
    if (candidate && idleCash.current === original && (failedCash?.kind === "entry"
      || (draft.priorCashText === original.cashText && draft.unconfirmedCashText === candidate))) {
      // Block Retry from paying a prefix on the first lost key. Only
      // offer the two amounts after the full input matches numpad zeros.
      const complete = end !== "lostInput";
      if (complete) idleCash.current = undefined;
      const review: CashWrite = { kind: "entry", scanRollback: true, cashText: "", priorCashText: original.cashText,
        unconfirmedCashText: candidate, cashChoice: complete && validCashChoice(original.cashText, candidate) ? true : undefined };
      if (failedCash || accountBlocked || !prepareCash(review)?.save()) failedWrite(review);
      return "review";
    }
    if (failedCash && interruptedEntry === undefined) return;
    if ((end === "manual" || end === "idle") && typingCashText !== undefined && !accountBlocked) {
      // A slow numeric wedge can outlast every timing window. Keep a bare
      // barcode-length integer unconfirmed. A deliberate decimal or the
      // onscreen keypad still supports large legitimate tender amounts.
      if (/^\d{8,}$/.test(typingCashText)) return;
      const savedEntry = prepareCash({ kind: "entry", cashText: typingCashText, priorCashText: readMoney(typingCashText) ? undefined : priorCashText })?.save();
      if (savedEntry === false) return "locked";
      if (savedEntry && end === "idle" && /^[1-9]\d*$/.test(typingCashText) && readMoney(typingCashText)
        && !original.cashText && !original.priorCashText && !original.unconfirmedCashText) {
        idleCash.current = saved.current;
        return "fresh";
      }
    }
    // An interrupted burst stays unconfirmed. If a key failed to save,
    // Retry must also stop pointing at the suspected barcode.
    if (end !== "scan" && !((end === "possibleScan" || end === "lostInput") && failedCash)) return;
    const rollback: CashWrite = {
      kind: "entry", scanRollback: true, cashText: original.cashText,
      priorCashText: original.priorCashText, unconfirmedCashText: original.unconfirmedCashText, cashChoice: original.cashChoice,
    };
    // Retain only the pre-scan decision if admission or storage is unavailable.
    if (failedCash || accountBlocked || !prepareCash(rollback)?.save()) failedWrite(rollback);
  }, interruptedEntry);
  const rememberCashEntry = (key: KeyboardEvent) => { keyPending.current = rememberKey(key); };
  const addSplitPayment = (payment: PendingPayment, checkpoint = false, selected?: Customer | null) => {
    const recordingCard = payment.method === "card" && payment.terminalConfirmed && !checkpoint;
    if (accountBlocked && !recordingCard) return false;
    if (!canEdit() || !enabled.includes(payment.method) || paidCash || priorCashText || payment.amount <= 0 || payment.amount > remainingDue
      || !Number.isFinite(payment.amount) || cents(payment.amount) / 100 !== payment.amount
      || (payment.method === "card" && !payment.terminalConfirmed)
      || (payments.length >= 9 && payment.amount < remainingDue) || payments.length >= 10) return false;
    const next = [...payments, payment];
    if (payment.method === "debt" || payment.method === "store_credit") {
      const recipient = customerId ? customer.data : selected;
      if (!recipient || payment.customerId !== recipient.id || accountIssue(next, recipient.id, accountLimits(recipient))) return false;
    }
    return persistPayment({ payments: next, cashText: "" }, checkpoint);
  };
  const beginRemoval = (index: number) => {
    if (!canEdit() || priorCashText || !payments[index]) return false;
    return persistPayment({ pendingRemoval: index });
  };
  const finishRemoval = (reversed: boolean) => {
    const index = draft.pendingRemoval;
    if (index === undefined || !payments[index]) return false;
    return persistPayment({ pendingRemoval: undefined, payments: reversed ? payments.filter((_, i) => i !== index) : payments });
  };
  const restoreSnapshot = (next: PosCartSnapshot) => {
    if (lines.length) return;
    setTicket({ draft: { ...emptyTicket(), ...next, cashSessionId: sessionId } });
  };
  // Capture the exact decision before reading storage or waiting for a lock.
  // Returning cash and keeping it are different decisions even for the same claim.
  const prepareCash = (attempt: CashWrite, typing = false) => {
    if (!isCurrent()) return;
    if (failedCash && (failedCash.kind !== attempt.kind || failedCash.cashText !== attempt.cashText
      || failedCash.claim !== attempt.claim)) return;
    const fail = () => failedWrite(attempt);
    const save = () => {
      if (!isCurrent() || !canEdit(attempt)) return false;
      const { cashText, priorCashText } = attempt;
      // A crash or another tab can read this write before the scanner suffix.
      // Keep the raw edit and any real previous tender outside payable cash.
      const result = attempt.kind === "held" || persistPayment(typing
        ? { cashText: "", cashReceived: 0, changeDue: 0, unconfirmedCashText: cashText, cashChoice: undefined,
          priorCashText: draft.priorCashText ?? (paidCash ? draft.cashText : undefined) }
        : { cashText, priorCashText, unconfirmedCashText: attempt.unconfirmedCashText, cashChoice: attempt.cashChoice,
          ...(attempt.unconfirmedCashText !== undefined && { cashReceived: 0, changeDue: 0 }) });
      if (result === true) setTypingCash(typing);
      if (result === "storage") fail();
      if (result === true && failedCash) setFailedEdit(undefined);
      return result === true;
    };
    return { save, fail };
  };

  return {
    scope, ticketId: draft.ticketId, otherPayment, tenderReadFailed, lines, orderDiscount, customerId, payments, paidSoFar, remainingDue, subtotal, total, cashReceived,
    changeDue, canComplete, stale, snapshot, enabled, customer, locked, paidCash, cashText, priorCashText, sessionChanged,
    accountBlocked, checkingAccount, accountIssue: issue,
    failedCash, unconfirmedCash, typingCashText,
    cashChoice: draft.cashChoice ? draft.unconfirmedCashText : undefined,
    retryCashEdit: () => {
      if (failedCash?.kind === "entry") prepareCash(failedCash)?.save();
    },
    reviewOpen, note: draft.note ?? "", heldLabel: draft.heldLabel, commandId: draft.commandId, storageFailed,
    setNote: (note: string) => mutate(() => ({ note })),
    addProduct, addition, rejected,
    // A merged scan can also add a second code to a row. Restore both the
    // quantity and its original scan evidence, only on this unedited draft.
    undoScan: beforeScan && !locked && !paidCash ? () => {
      if (isCurrent()) editLines(() => beforeScan);
    } : undefined,
    updateQuantity: (key: string, delta: number) => editLines(current => updateLineQuantity(current, key, delta)),
    setQuantity: (key: string, quantity: number) => editLines(current => current.map(line => line.key === key ? { ...line, quantity } : line)),
    rememberCashEntry, removeLine, clearCart: reset, restoreSnapshot,
    acceptPrices: (reviewed: CartLine[]) => editLines(() => reviewed),
    undo: previous && !locked && !paidCash ? () => { if (canEdit()) setTicket({ draft: previous }); } : undefined,
    applyOrderDiscount: (value?: DiscountInput) => {
      if (!locked && !paidCash) mutate(() => ({ orderDiscount: value }));
    },
    applyLineDiscount: (key: string, value?: DiscountInput) => editLines(current => current.map(line =>
      line.key === key ? { ...line, discount: value } : line)),
    setCashReceived: (value: number | string) => {
      const keyboard = keyPending.current;
      keyPending.current = false;
      if (failedCash || (accountBlocked && value !== "")) return;
      // Publish this key before React compares the new draft with the other tabs.
      // A transient mismatch disables the field and drops the remaining keystrokes.
      const next = typeof value === "string" ? moneyText(value) : value.toFixed(2);
      const amount = readMoney(next);
      prepareCash({ kind: "entry", cashText: next, priorCashText: amount ? undefined : priorCashText ?? (paidCash ? cashText : undefined) },
        keyboard)?.save();
    },
    // Explicit reconciliation can record money already held even when new cash is disabled.
    resolveCash: (amount: string) => (amount === "" || !!readMoney(amount))
      && !!prepareCash({ kind: "correction", cashText: amount })?.save(),
    prepareCashReturn: (claim: string, choice: "held" | "clear", amount: string) => {
      if (choice === "held") return prepareCash({ kind: "held", claim, cashText });
      if (amount === "" || !!readMoney(amount)) return prepareCash({ kind: "return", claim, cashText: amount });
    },
    setCustomerId: (id?: string) => {
      if (!paymentCustomer && !paidCash && !locked) mutate(() => ({ customerId: id }));
    },
    addSplitPayment, pendingRemoval: draft.pendingRemoval, beginRemoval, finishRemoval,
    acceptSession: () => {
      if (!locked && !paidCash) mutate(() => ({ cashSessionId: sessionId }));
    },
  };
}

export type PosCart = ReturnType<typeof usePosCart>;
