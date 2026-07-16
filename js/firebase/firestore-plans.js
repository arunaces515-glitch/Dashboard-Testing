/* ==========================================================================
   FIRESTORE DATA LAYER — Planning
   ==========================================================================
   plans/{planId} — one collection, several "kinds" via `type`. Rules for
   /plans are Admin-only with no field validation, so new kinds below need
   no firestore.rules change:

     mandatory | optional | savings | reminder  (original calendar plans)
       date, title, amount, note, done
     bill      — recurring monthly bill (Bills Manager)
       title, amount, dueDay (1-31), note, paidMonths: string[] ("YYYY-MM")
     goal      — financial goal (Financial Goals)
       title, target, current, date (optional deadline), note
     note      — finance note (Notes)
       title, content

   "Future Expenses" reuses mandatory/optional plans dated ahead of today —
   no new kind needed, just a different view over the same records.
   ========================================================================== */

import { db } from "./config.js";
import {
  collection, addDoc, updateDoc, deleteDoc, doc,
  query, where, orderBy, onSnapshot, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const plansCol = collection(db, "plans");

/**
 * `createdBy` (uid of Admin or Wife) is optional on the payload so existing
 * callers keep working unchanged; when provided it's stored as-is so plans
 * can later be filtered per-user the same way expenses already are. Plans
 * written before this field existed simply have no `createdBy` — treated as
 * belonging to Admin by the UI's ownership filter (see planning.js).
 */
export async function createPlan(payload) {
  const { date, type, title, amount, note, createdBy, ...extra } = payload;
  return addDoc(plansCol, {
    date, type, title,
    amount: amount === null || amount === undefined || amount === "" ? null : Number(amount),
    note: note || "",
    done: false,
    createdBy: createdBy || null,
    createdAt: Timestamp.now(),
    ...extra
  });
}

export async function updatePlan(planId, patch) {
  return updateDoc(doc(db, "plans", planId), patch);
}

export async function deletePlan(planId) {
  return deleteDoc(doc(db, "plans", planId));
}

export async function togglePlanDone(planId, done) {
  return updateDoc(doc(db, "plans", planId), { done });
}

/** Realtime listener for a "YYYY-MM" month's plans. */
export function listenToMonthPlans(yyyyMm, callback) {
  const q = query(
    plansCol,
    where("date", ">=", `${yyyyMm}-01`),
    where("date", "<=", `${yyyyMm}-31`),
    orderBy("date", "asc")
  );
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, (err) => console.error("listenToMonthPlans error:", err));
}

/**
 * Realtime listener for EVERY plan document, regardless of date — used by
 * Bills, Goals, Reminders and Notes, which aren't scoped to one calendar
 * month the way the Calendar tab is. Ordered by createdAt so new items
 * land predictably (newest first) in list views.
 */
export function listenToAllPlans(callback) {
  const q = query(plansCol, orderBy("createdAt", "desc"));
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, (err) => console.error("listenToAllPlans error:", err));
}