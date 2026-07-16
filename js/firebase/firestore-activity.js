/* ==========================================================================
   ACTIVITY LOG
   ==========================================================================
   activity/{eventId}
     type: "expense_added" | "expense_edited" | "expense_deleted"
         | "ledger_updated" | "wallet_updated" | "settings_changed"
     summary: string        short human-readable line, e.g. "Groceries · ₹450"
     actor: string          uid of whoever triggered it
     at: Timestamp

   Writes are fire-and-forget from the caller's point of view: logActivity()
   never throws into the caller — a failed log write must not block or fail
   the real mutation (expense save, ledger save, etc.) it's describing.

   NOTE: reads are filtered to the last N days, but old docs are NOT deleted
   — there's no server/cron in this client-only Firebase app to run a sweep.
   Left to grow; if that ever becomes a real cost/size concern, a scheduled
   Cloud Function (or an admin "prune old activity" button) would be the fix.
   ========================================================================== */

import { db } from "./config.js";
import {
  collection, addDoc, query, orderBy, limit, where, getDocs, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const activityCol = collection(db, "activity");

export const ACTIVITY_TYPES = {
  EXPENSE_ADDED: "expense_added",
  EXPENSE_EDITED: "expense_edited",
  EXPENSE_DELETED: "expense_deleted",
  LEDGER_UPDATED: "ledger_updated",
  WALLET_UPDATED: "wallet_updated",
  SETTINGS_CHANGED: "settings_changed",
  IMPORT_COMPLETED: "import_completed",
  EXPORT_COMPLETED: "export_completed",
  RESTORE_COMPLETED: "restore_completed",
  REBUILD_COMPLETED: "rebuild_completed",
  RESET_COMPLETED: "reset_completed",
  SYNC_COMPLETED: "sync_completed"
};

const LABELS = {
  expense_added: { icon: "add_circle", label: "Expense Added" },
  expense_edited: { icon: "edit", label: "Expense Edited" },
  expense_deleted: { icon: "delete", label: "Expense Deleted" },
  ledger_updated: { icon: "receipt_long", label: "Ledger Updated" },
  wallet_updated: { icon: "account_balance_wallet", label: "Wallet Updated" },
  settings_changed: { icon: "settings", label: "Settings Changed" },
  import_completed: { icon: "file_upload", label: "Import" },
  export_completed: { icon: "file_download", label: "Export" },
  restore_completed: { icon: "restore", label: "Backup Restored" },
  rebuild_completed: { icon: "build", label: "Database Rebuilt" },
  reset_completed: { icon: "delete_sweep", label: "Database Reset" },
  sync_completed: { icon: "sync", label: "Manual Sync" }
};

export function activityMeta(type) {
  return LABELS[type] || { icon: "circle", label: type };
}

/** Fire-and-forget: log one activity event. Never throws — logging failures must not break the caller's real action. */
export async function logActivity(type, summary, actor) {
  try {
    await addDoc(activityCol, {
      type,
      summary: summary || "",
      actor: actor || "unknown",
      at: Timestamp.now()
    });
  } catch (err) {
    console.error("logActivity failed (non-fatal):", err);
  }
}

/** Last 30 days of activity, newest first. Capped at 200 rows so one noisy day can't blow up the read. */
export async function getRecentActivity(days = 30) {
  const since = Timestamp.fromMillis(Date.now() - days * 24 * 60 * 60 * 1000);
  const q = query(
    activityCol,
    where("at", ">=", since),
    orderBy("at", "desc"),
    limit(200)
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}