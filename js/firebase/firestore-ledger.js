/* ==========================================================================
   FIRESTORE DATA LAYER — Ledger / Cash Counter / Wallets
   ==========================================================================
   ledger/{date}          "YYYY-MM-DD" doc id
     cash, hdfc, ind, wallet: number
     total: number                 (cash+hdfc+ind+wallet, computed on write)
     isHoliday: boolean
     synced: boolean               (true once Wallet+CashCounter pulled in)
     updatedAt: Timestamp

   cashCounter/{date}
     denominations: { "500": count, "200": count, ... "1": count }
     total: number
     updatedAt: Timestamp

   wallets/{walletId}      5 fixed docs, seeded once (see seedWallets)
     name: string
     amount: number
     lastEditedAt: Timestamp
   ========================================================================== */

import { db } from "./config.js";
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  onSnapshot, query, orderBy, where, Timestamp, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

export const DENOMINATIONS = [500, 200, 100, 50];
const WALLET_IDS = ["wallet1", "wallet2", "wallet3", "wallet4", "wallet5"];
const WALLET_DEFAULTS = ["Cash Wallet", "Home Wallet", "Business Wallet", "Travel Wallet", "Savings Wallet"];

// ---------------------------------------------------------------------------
// Cash Counter
// ---------------------------------------------------------------------------

/** Saves only the cashCounter/{date} doc — the running note-count total shown
 *  live on the workspace's Cash row. This never touches the ledger/{date}
 *  doc; writing to the actual ledger entry only happens through an explicit
 *  ledger-saving action (Workspace's "Save to Ledger", "Sync", or
 *  Update/Cross Check's Save/Sync). */
export async function saveCashCounter(dateStr, denominationCounts) {
  const total = DENOMINATIONS.reduce((sum, d) => sum + d * (denominationCounts[d] || 0), 0);
  await setDoc(doc(db, "cashCounter", dateStr), {
    denominations: denominationCounts,
    total,
    updatedAt: Timestamp.now()
  });
  return total;
}

export async function getCashCounter(dateStr) {
  const snap = await getDoc(doc(db, "cashCounter", dateStr));
  return snap.exists()
    ? { exists: true, ...snap.data() }
    : { exists: false, denominations: {}, total: 0 };
}

// ---------------------------------------------------------------------------
// Wallets
// ---------------------------------------------------------------------------

export async function seedWalletsIfEmpty() {
  const snap = await getDocs(collection(db, "wallets"));
  if (!snap.empty) return;
  const batch = writeBatch(db);
  WALLET_IDS.forEach((id, i) => {
    batch.set(doc(db, "wallets", id), {
      name: WALLET_DEFAULTS[i],
      amount: 0,
      lastEditedAt: null
    });
  });
  await batch.commit();
}

export function listenToWallets(callback) {
  return onSnapshot(collection(db, "wallets"), (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, (err) => console.error("listenToWallets error:", err));
}

export async function updateWallet(walletId, { name, amount }) {
  await updateDoc(doc(db, "wallets", walletId), {
    name, amount: Number(amount),
    lastEditedAt: Timestamp.now()
  });
}

export async function getWalletsTotal() {
  const snap = await getDocs(collection(db, "wallets"));
  return snap.docs.reduce((sum, d) => sum + (d.data().amount || 0), 0);
}

/**
 * Additive helper (Priority 1 spec: "Saving Wallet should update Ledger
 * immediately"). Merges the fresh wallet total into today's ledger doc and
 * recomputes total, without touching any existing exported function's
 * behavior or signature.
 */
export async function syncWalletTotalIntoLedger(dateStr) {
  const walletTotal = await getWalletsTotal();
  await setDoc(doc(db, "ledger", dateStr), { wallet: walletTotal }, { merge: true });
  await recomputeLedgerTotal(dateStr);
  return walletTotal;
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

/**
 * Ledger History, scoped to a single "YYYY-MM" month — never the whole
 * collection. Range-queries doc ids between the 1st of monthStr and the 1st
 * of the following month, so switching months re-subscribes to a fresh,
 * small snapshot instead of holding every ledger doc in memory.
 */
export function listenToLedgerHistoryForMonth(monthStr, callback) {
  const [year, month] = monthStr.split("-").map(Number);
  const start = `${monthStr}-01`;
  const nextMonth = new Date(year, month, 1); // month is 1-based here, so this is correctly "next month" as a 0-based Date
  const end = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, "0")}-01`;
  const q = query(
    collection(db, "ledger"),
    where("__name__", ">=", start),
    where("__name__", "<", end),
    orderBy("__name__", "desc")
  );
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, (err) => console.error("listenToLedgerHistoryForMonth error:", err));
}

export function listenToLedgerDate(dateStr, callback) {
  return onSnapshot(doc(db, "ledger", dateStr), (snap) => {
    callback(snap.exists() ? { id: snap.id, ...snap.data() } : null);
  });
}

export async function getLedgerDate(dateStr) {
  const snap = await getDoc(doc(db, "ledger", dateStr));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function getPreviousLedgerEntry(beforeDateStr) {
  const q = query(
    collection(db, "ledger"),
    where("__name__", "<", beforeDateStr),
    orderBy("__name__", "desc")
  );
  const snap = await getDocs(q);
  return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
}

/** Sum of expense amounts recorded on a given date — used as "Holiday Expenses". */
export async function getExpensesTotalForDate(dateStr) {
  const q = query(collection(db, "expenses"), where("date", "==", dateStr));
  const snap = await getDocs(q);
  return snap.docs.reduce((sum, d) => sum + (d.data().amount || 0), 0);
}

function isSunday(dateStr) {
  return new Date(dateStr + "T00:00:00").getDay() === 0;
}

/**
 * Builds a ledger draft for dateStr, applying holiday logic when the day is
 * a holiday (Sunday, automatic, or manually toggled):
 *   Today's Cash = Previous Cash − Holiday Expenses
 *   Wallet / HDFC / IND carry over unchanged from the previous entry.
 * On a normal (non-holiday) day the draft simply carries the previous
 * HDFC/IND/Wallet forward and leaves Cash for the Cash Counter to fill in.
 */
export async function buildLedgerDraft(dateStr, manualHoliday = false) {
  const isHoliday = manualHoliday || isSunday(dateStr);
  const previous = await getPreviousLedgerEntry(dateStr);
  const prevCash = previous?.cash || 0;
  const prevHdfc = previous?.hdfc || 0;
  const prevInd = previous?.ind || 0;
  const prevWallet = previous?.wallet || 0;

  if (isHoliday) {
    const holidayExpenses = await getExpensesTotalForDate(dateStr);
    const cash = Math.max(0, prevCash - holidayExpenses);
    return {
      date: dateStr, cash, hdfc: prevHdfc, ind: prevInd, wallet: prevWallet,
      total: cash + prevHdfc + prevInd + prevWallet,
      isHoliday: true, synced: false
    };
  }

  return {
    date: dateStr, cash: prevCash, hdfc: prevHdfc, ind: prevInd, wallet: prevWallet,
    total: prevCash + prevHdfc + prevInd + prevWallet,
    isHoliday: false, synced: false
  };
}

/** Pulls current Wallet total + latest Cash Counter total into a ledger draft. */
export async function syncLedgerDraft(draft) {
  const walletTotal = await getWalletsTotal();
  const cashCounter = await getCashCounter(draft.date);
  // Bug fix: `cashCounter.total || draft.cash` used to silently discard a
  // genuine ₹0 cash count (0 is falsy) and fall back to the stale draft
  // value. Use the exists flag to tell "not counted yet" apart from
  // "counted, and it's zero".
  const cash = cashCounter.exists ? cashCounter.total : draft.cash;
  return {
    ...draft,
    wallet: walletTotal,
    cash,
    total: cash + draft.hdfc + draft.ind + walletTotal,
    synced: true
  };
}

export async function saveLedgerEntry(draft) {
  const total = draft.cash + draft.hdfc + draft.ind + draft.wallet;
  const { id, ...rest } = draft; // don't persist the doc id as a field inside the doc itself
  await setDoc(doc(db, "ledger", draft.date), {
    ...rest,
    total,
    updatedAt: Timestamp.now()
  });
  return total;
}

export async function deleteLedgerEntry(dateStr) {
  await deleteDoc(doc(db, "ledger", dateStr));
}

async function recomputeLedgerTotal(dateStr) {
  const snap = await getDoc(doc(db, "ledger", dateStr));
  if (!snap.exists()) return;
  const d = snap.data();
  const total = (d.cash || 0) + (d.hdfc || 0) + (d.ind || 0) + (d.wallet || 0);
  await updateDoc(doc(db, "ledger", dateStr), { total });
}
