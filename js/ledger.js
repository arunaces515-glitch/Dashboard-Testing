import { onAuthChange, logout } from "./auth/auth.js";
import "./components/select-enhance.js";
import { IS_CONFIG_PLACEHOLDER } from "./firebase/config.js";
import { showToast } from "./components/toast.js";
import { initExpandables } from "./expandable.js";
import { initNav } from "./components/nav.js";
import { logActivity, ACTIVITY_TYPES } from "./firebase/firestore-activity.js";
import { initDatePicker } from "./components/datepicker.js";
import { confirmDialog } from "./components/dialog.js";

import {
  DENOMINATIONS,
  saveCashCounter,
  getCashCounter,
  seedWalletsIfEmpty,
  listenToWallets,
  updateWallet,
  syncWalletTotalIntoLedger,
  listenToLedgerHistoryForMonth,
  listenToLedgerDate,
  getLedgerDate,
  getPreviousLedgerEntry,
  buildLedgerDraft,
  syncLedgerDraft,
  saveLedgerEntry,
  deleteLedgerEntry
} from "./firebase/firestore-ledger.js";

let currentUid = "unknown";

initNav("ledger");

const els = {
  dateLabel: document.getElementById("ledgerDateLabel"),
  syncAllBtn: document.getElementById("syncAllBtn"),
  globalVisibilityBtn: document.getElementById("globalVisibilityBtn"),
  globalVisibilityIcon: document.getElementById("globalVisibilityIcon"),

  sumCash: document.getElementById("sumCash"),
  sumWallet: document.getElementById("sumWallet"),
  sumWalletUpdated: document.getElementById("sumWalletUpdated"),
  sumHdfc: document.getElementById("sumHdfc"),
  sumInd: document.getElementById("sumInd"),
  sumTotal: document.getElementById("sumTotal"),

  denomGrid: document.getElementById("denomGrid"),
  denomTotal: document.getElementById("denomTotal"),
  denomPanel: document.getElementById("denomPanel"),
  toggleDenomBtn: document.getElementById("toggleDenomBtn"),
  resetCounterBtn: document.getElementById("resetCounterBtn"),
  saveCounterBtn: document.getElementById("saveCounterBtn"),
  cashCounterWarning: document.getElementById("cashCounterWarning"),

  walletList: document.getElementById("walletList"),
  lastEditedWallet: document.getElementById("lastEditedWallet"),
  saveWalletsBtn: document.getElementById("saveWalletsBtn"),

  ledgerDateInput: document.getElementById("ledgerDateInput"),
  holidayToggle: document.getElementById("holidayToggle"),
  holidayNote: document.getElementById("holidayNote"),
  ledgerEntryStatus: document.getElementById("ledgerEntryStatus"),
  editCash: document.getElementById("editCash"),
  editHdfc: document.getElementById("editHdfc"),
  editInd: document.getElementById("editInd"),
  editWallet: document.getElementById("editWallet"),
  syncDraftBtn: document.getElementById("syncDraftBtn"),
  saveLedgerBtn: document.getElementById("saveLedgerBtn"),

  historyBody: document.getElementById("ledgerHistoryBody"),
  historyMonthFilter: document.getElementById("historyMonthFilter"),
  historySearchInput: document.getElementById("historySearchInput"),
  historyScroll: document.getElementById("ledgerHistoryScroll"),
  historySubtitle: document.getElementById("historySubtitle"),

  overwriteOverlay: document.getElementById("confirmOverwriteOverlay"),
  overwriteMsg: document.getElementById("overwriteMsg"),
  cancelOverwriteBtn: document.getElementById("cancelOverwriteBtn"),
  confirmOverwriteBtn: document.getElementById("confirmOverwriteBtn"),

  previewCash: document.getElementById("previewCash"),
  previewHdfc: document.getElementById("previewHdfc"),
  previewInd: document.getElementById("previewInd"),
  previewWallet: document.getElementById("previewWallet"),
  previewTotal: document.getElementById("previewTotal"),

  trendCash: document.getElementById("trendCash"),
  trendHdfc: document.getElementById("trendHdfc"),
  trendInd: document.getElementById("trendInd"),
  trendWallet: document.getElementById("trendWallet"),
  trendTotal: document.getElementById("trendTotal"),

  summaryDetailOverlay: document.getElementById("summaryDetailOverlay"),
  summaryDetailTitle: document.getElementById("summaryDetailTitle"),
  summaryDetailUpdated: document.getElementById("summaryDetailUpdated"),
  summaryDetailBody: document.getElementById("summaryDetailBody"),
  closeSummaryDetailBtn: document.getElementById("closeSummaryDetailBtn"),

  // Cash & Bank Workspace (merged module)
  ledgerCard: document.querySelector(".ledger-workspace"),
  wsCashValue: document.getElementById("wsCashValue"),
  wsHdfcInput: document.getElementById("wsHdfcInput"),
  wsIndInput: document.getElementById("wsIndInput"),
  wsTotal: document.getElementById("wsTotal"),
  wsDiff: document.getElementById("wsDiff"),
  wsDiffCell: null, // set after DOM query below
  wsLastUpdated: document.getElementById("wsLastUpdated"),
  workspaceSaveBtn: document.getElementById("workspaceSaveBtn"),
  workspaceResetBtn: document.getElementById("workspaceResetBtn")
};
els.wsDiffCell = els.wsDiff ? els.wsDiff.closest(".workspace-footer__cell") : null;

let denomCounts = Object.fromEntries(DENOMINATIONS.map(d => [d, 0]));
let savedDenomCounts = Object.fromEntries(DENOMINATIONS.map(d => [d, 0])); // last-saved snapshot, for the unsaved-changes warning
let wallets = [];
let currentDraft = null;
let entryExistsForCurrentDate = false;
let todayLedger = null;
let fullHistoryRows = []; // rows for the currently selected month only
let currentHistoryMonth = null; // "YYYY-MM" currently loaded
let historyUnsub = null; // unsubscribes the previous month's listener
let monthPrecedingEntry = null; // last entry before the selected month, for day-1 profit

// Single global flag driving every masked value on the page — top summary,
// workspace, wallet list, entry preview and ledger history all read this
// through formatRupee(), so one button replaces every per-card eye icon.
let amountsHidden = localStorage.getItem("financeos_ledgerAmountsHidden") === "true";

init();

function init() {
  els.dateLabel.textContent = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  els.ledgerDateInput.value = todayStr();
  initDatePicker(els.ledgerDateInput);

  // Cash & Bank Workspace (Cash + Banks + Wallets + Total/Difference/Save)
  // is the one-screen daily flow, so it starts OPEN on every viewport.
  // Ledger History opens by default on desktop only. Update/Cross Check is
  // a manual correction/audit tool, not everyday editing, so it stays
  // collapsed everywhere.
  const isDesktopViewport = window.matchMedia("(min-width: 1024px)").matches;
  initExpandables(document, {
    openByDefault: isDesktopViewport
      ? ["cashWorkspaceSection", "ledgerHistorySection"]
      : ["cashWorkspaceSection"]
  });
  wireGlobalVisibility();
  renderDenomGrid();
  wireDenomGridClicks();
  wireCashCounter();
  wireWalletManager();
  wireUpdateLedger();
  wireWorkspace();
  wireHistoryAndSummary();
  wireSummaryDetailPopup();

  if (IS_CONFIG_PLACEHOLDER) {
    showToast("Firebase not configured — Ledger is read-only demo", "warning", 4000);
    els.walletList.innerHTML = `<p style="color:var(--text-muted);font-size:var(--fs-caption)">Connect Firebase to load wallets.</p>`;
    els.historyBody.innerHTML = `<tr><td colspan="8" style="color:var(--text-muted)">Connect Firebase to load ledger history.</td></tr>`;
    return;
  }

  onAuthChange((user) => {
    if (!user) { window.location.href = "../index.html"; return; }
    currentUid = user.uid;
    seedWalletsIfEmpty();
  });
}

// ---------------------------------------------------------------------------
// Global visibility — ONE button masks every amount on the page instead of
// a separate eye icon per card.
// ---------------------------------------------------------------------------

function wireGlobalVisibility() {
  if (!els.globalVisibilityBtn) return;
  applyVisibilityUI();
  els.globalVisibilityBtn.addEventListener("click", () => {
    amountsHidden = !amountsHidden;
    localStorage.setItem("financeos_ledgerAmountsHidden", String(amountsHidden));
    applyVisibilityUI();
    renderAllAmounts();
  });
}

function applyVisibilityUI() {
  if (!els.globalVisibilityBtn) return;
  els.globalVisibilityBtn.setAttribute("aria-pressed", String(amountsHidden));
  if (els.globalVisibilityIcon) els.globalVisibilityIcon.textContent = amountsHidden ? "visibility_off" : "visibility";
}

/** Re-renders every already-on-screen amount immediately after the global
 *  toggle flips — no need to wait for the next realtime snapshot. */
function renderAllAmounts() {
  renderTodaySummary(todayLedger);
  refreshSummaryTrends(todayLedger);
  renderWalletSummary();
  renderWalletList();
  refreshDenomDisplay();
  refreshEntryPreview();
  refreshWorkspaceTotals();
  renderFilteredHistory();
}

// ---------------------------------------------------------------------------
// Cash Counter (denomination-based — preserved exactly, just tucked behind
// "Count Notes" inside the merged workspace)
// ---------------------------------------------------------------------------

function renderDenomGrid() {
  els.denomGrid.innerHTML = "";
  DENOMINATIONS.forEach((value) => {
    const row = document.createElement("div");
    row.className = "denom-row";
    row.innerHTML = `
      <div class="denom-row__label numeric">₹${value}</div>
      <div class="denom-row__stepper">
        <button type="button" data-dec="${value}" aria-label="Decrease">−</button>
        <input type="number"min="0"step="1"value="0"class="denom-row__count numeric"data-count="${value}"/>
        <button type="button" data-inc="${value}" aria-label="Increase">+</button>
      </div>
      <div class="denom-row__subtotal numeric" data-subtotal="${value}">₹0</div>
    `;
    els.denomGrid.appendChild(row);
  });
}

function wireDenomGridClicks() {

  // Prevent duplicate event listeners
  if (els.denomGrid.dataset.bound) return;
  els.denomGrid.dataset.bound = "true";

  // + and - buttons
  els.denomGrid.addEventListener("click", (e) => {

    const inc = e.target.closest("[data-inc]");
    const dec = e.target.closest("[data-dec]");

    if (inc) {
      bumpDenom(Number(inc.dataset.inc), 1);
      refreshCashCounterDirtyState();
      return;
    }

    if (dec) {
      bumpDenom(Number(dec.dataset.dec), -1);
      refreshCashCounterDirtyState();
      return;
    }

  });

  // Manual quantity input
  els.denomGrid.addEventListener("input", (e) => {

    const input = e.target.closest("[data-count]");

    if (!input) return;

    const denomination = Number(input.dataset.count);

    let qty = parseInt(input.value, 10);

    if (isNaN(qty) || qty < 0) qty = 0;

    input.value = qty;

    denomCounts[denomination] = qty;

    els.denomGrid.querySelector(
      `[data-subtotal="${denomination}"]`
    ).textContent = formatRupee(denomination * qty);

    updateDenomTotal();
    refreshCashCounterDirtyState();

  });

}

/** Shows the "unsaved changes" banner whenever denomCounts drifts from the last-saved snapshot. */
function refreshCashCounterDirtyState() {
  if (!els.cashCounterWarning) return;
  const isDirty = DENOMINATIONS.some(d => (denomCounts[d] || 0) !== (savedDenomCounts[d] || 0));
  els.cashCounterWarning.hidden = !isDirty;
}

function bumpDenom(value, delta) {
  denomCounts[value] = Math.max(0, (denomCounts[value] || 0) + delta);
  els.denomGrid.querySelector(`[data-count="${value}"]`).value = denomCounts[value];
  els.denomGrid.querySelector(`[data-subtotal="${value}"]`).textContent = formatRupee(value * denomCounts[value]);
  updateDenomTotal();
}

/** Re-paints every denomination row's subtotal + the running total — used
 *  after the global visibility toggle flips, without touching denomCounts. */
function refreshDenomDisplay() {
  DENOMINATIONS.forEach(v => {
    const subtotal = els.denomGrid.querySelector(`[data-subtotal="${v}"]`);
    if (subtotal) subtotal.textContent = formatRupee(v * (denomCounts[v] || 0));
  });
  updateDenomTotal();
}

function updateDenomTotal() {
  const total = DENOMINATIONS.reduce((sum, d) => sum + d * (denomCounts[d] || 0), 0);
  els.denomTotal.textContent = formatRupee(total);
  if (els.wsCashValue) els.wsCashValue.textContent = formatRupee(total);
  refreshWorkspaceTotals();
  return total;
}

function wireCashCounter() {
  els.resetCounterBtn.addEventListener("click", () => {
  denomCounts = Object.fromEntries(DENOMINATIONS.map(d => [d, 0]));

  DENOMINATIONS.forEach(v => {
    els.denomGrid.querySelector(`[data-count="${v}"]`).value = "0";
    els.denomGrid.querySelector(`[data-subtotal="${v}"]`).textContent = formatRupee(0);
  });

  updateDenomTotal();
  refreshCashCounterDirtyState();
  showToast("Cash Counter Reset", "info");
});

  els.saveCounterBtn.addEventListener("click", async () => {
    if (IS_CONFIG_PLACEHOLDER) { showToast("Can't save — Firebase not configured", "error"); return; }
    els.saveCounterBtn.disabled = true;
    try {
      const total = await saveCashCounter(todayStr(), denomCounts);
      savedDenomCounts = { ...denomCounts };
      refreshCashCounterDirtyState();
      logActivity(ACTIVITY_TYPES.LEDGER_UPDATED, `Cash Counter · ${formatRupee(total)}`, currentUid);
      showToast(`Cash Updated: ${formatRupee(total)}`, "success");
    } catch (err) {
      console.error(err);
      showToast("Save failed", "error");
    } finally {
      els.saveCounterBtn.disabled = false;
    }
  });

  (async () => {
    if (IS_CONFIG_PLACEHOLDER) return;
    const existing = await getCashCounter(todayStr());
    if (existing.denominations) {
      denomCounts = { ...denomCounts, ...existing.denominations };
      renderDenomGrid();
      DENOMINATIONS.forEach(v => {
        els.denomGrid.querySelector(`[data-count="${v}"]`).value = denomCounts[v] || 0;
        els.denomGrid.querySelector(`[data-subtotal="${v}"]`).textContent = formatRupee(v * (denomCounts[v] || 0));
      });
      updateDenomTotal();
    }
    savedDenomCounts = { ...denomCounts };
    refreshCashCounterDirtyState();
  })();
}

// ---------------------------------------------------------------------------
// Wallet Manager
// ---------------------------------------------------------------------------

function wireWalletManager() {
  if (IS_CONFIG_PLACEHOLDER) return;

  listenToWallets((rows) => {
    wallets = rows.sort((a, b) => a.id.localeCompare(b.id));
    renderWalletList();
    renderWalletSummary();
  });

  els.saveWalletsBtn.addEventListener("click", async () => {
    els.saveWalletsBtn.disabled = true;
    try {
      const rows = [...els.walletList.querySelectorAll(".wallet-row")];
      let lastEdited = null;
      for (const row of rows) {
        const id = row.dataset.id;
        const name = row.querySelector(".wallet-row__name").value.trim();
        const amount = Number(row.querySelector(".wallet-row__amount").value || 0);
        await updateWallet(id, { name, amount });
        lastEdited = name;
      }
      // Priority 1 spec: saving Wallet must update the Ledger immediately — no manual sync step.
      await syncWalletTotalIntoLedger(todayStr());
      logActivity(ACTIVITY_TYPES.WALLET_UPDATED, lastEdited ? `Wallet · ${lastEdited}` : "Wallet", currentUid);
      showToast("Wallet Updated — Ledger Synced", "success");
      if (lastEdited) els.lastEditedWallet.textContent = `Last edited: ${lastEdited}`;
    } catch (err) {
      console.error(err);
      showToast("Wallet update failed", "error");
    } finally {
      els.saveWalletsBtn.disabled = false;
    }
  });

  els.walletList.addEventListener("input", (e) => {
    if (e.target.classList.contains("wallet-row__amount")) refreshWorkspaceTotals();
  });

  els.walletList.addEventListener("click", (e) => {
    const stepBtn = e.target.closest("[data-wallet-step]");
    if (!stepBtn) return;
    const row = stepBtn.closest(".wallet-row");
    const input = row?.querySelector(".wallet-row__amount");
    if (!input) return;
    const dir = Number(stepBtn.dataset.walletStep);
    input.value = Math.max(0, Number(input.value || 0) + dir * 100);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Live Wallet total + "last updated" for the top summary card — beside Cash. */
function renderWalletSummary() {
  if (!els.sumWallet) return;
  const total = wallets.reduce((sum, w) => sum + (w.amount || 0), 0);
  els.sumWallet.textContent = formatRupee(total);

  const latest = wallets
    .map(w => w.lastEditedAt?.toDate ? w.lastEditedAt.toDate() : null)
    .filter(Boolean)
    .sort((a, b) => b - a)[0];

  if (els.sumWalletUpdated) {
    els.sumWalletUpdated.textContent = latest
      ? `Updated ${latest.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
      : "";
  }
  refreshWorkspaceTotals();
}

function renderWalletList() {
  els.walletList.innerHTML = "";
  wallets.forEach((w) => {
    const row = document.createElement("div");
    row.className = "wallet-row";
    row.dataset.id = w.id;
    const editedAt = w.lastEditedAt?.toDate ? w.lastEditedAt.toDate() : null;
    const editedLabel = editedAt
      ? `Updated ${editedAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · ${editedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`
      : "Not updated yet";
    row.innerHTML = `
      <input class="wallet-row__name" value="${escapeAttr(w.name)}" aria-label="Wallet name" />
      <div class="wallet-row__stepper">
        <button type="button" data-wallet-step="-1" aria-label="Decrease by 100">−</button>
        <input class="wallet-row__amount numeric" type="number" inputmode="decimal" value="${w.amount}" aria-label="Wallet amount" />
        <button type="button" data-wallet-step="1" aria-label="Increase by 100">+</button>
      </div>
      <div class="wallet-row__meta">${editedLabel}</div>
    `;
    els.walletList.appendChild(row);
  });
}

// ---------------------------------------------------------------------------
// Update Ledger / Cross Check
// Always-editable fields. No "Load Ledger" step: changing the date
// auto-fills the fields, either from an existing entry or from defaults.
// ---------------------------------------------------------------------------

function wireUpdateLedger() {
  let manualHoliday = null; // null = auto, true/false = manual override

  function isSundayFor(dateStr) {
    return new Date(dateStr + "T00:00:00").getDay() === 0;
  }

  function refreshHolidayUI() {
    const dateStr = els.ledgerDateInput.value;
    const effectiveHoliday = manualHoliday !== null ? manualHoliday : isSundayFor(dateStr);
    els.holidayToggle.setAttribute("aria-checked", String(effectiveHoliday));
    els.holidayNote.textContent = manualHoliday !== null
      ? "Manually set"
      : (isSundayFor(dateStr) ? "Sunday — auto holiday" : "Auto-detected");
    return effectiveHoliday;
  }

  function fillFields(draft) {
    els.editCash.value = draft.cash;
    els.editHdfc.value = draft.hdfc;
    els.editInd.value = draft.ind;
    els.editWallet.value = draft.wallet;
    refreshEntryPreview();
    // Only mirror hdfc/ind into the primary workspace when the date being
    // cross-checked is today's — the workspace always reflects "today".
    if (els.ledgerDateInput.value === todayStr()) {
      if (els.wsHdfcInput) els.wsHdfcInput.value = draft.hdfc;
      if (els.wsIndInput) els.wsIndInput.value = draft.ind;
      refreshWorkspaceTotals();
    }
  }

  [els.editCash, els.editHdfc, els.editInd, els.editWallet].forEach(input => {
    input.addEventListener("input", refreshEntryPreview);
    input.addEventListener("input", () => input.classList.remove("field--error"));
  });
  els.ledgerDateInput.addEventListener("input", () => els.ledgerDateInput.classList.remove("field--error"));

  // Keep the workspace's HDFC/IND quick-edit fields and the Update/Cross
  // Check fields as two views onto the same data whenever the cross-check
  // date is today.
  els.editHdfc.addEventListener("input", () => {
    if (els.wsHdfcInput && els.ledgerDateInput.value === todayStr()) {
      els.wsHdfcInput.value = els.editHdfc.value;
      refreshWorkspaceTotals();
    }
  });
  els.editInd.addEventListener("input", () => {
    if (els.wsIndInput && els.ledgerDateInput.value === todayStr()) {
      els.wsIndInput.value = els.editInd.value;
      refreshWorkspaceTotals();
    }
  });

  /** Auto-load whenever the date (or holiday state) changes. Existing entry
   *  wins; otherwise falls back to the holiday-aware draft (previous day's
   *  balances carried forward, or 0 if there's no prior entry at all). */
  async function loadEntryForDate(dateStr) {
    const isHoliday = refreshHolidayUI();

    if (IS_CONFIG_PLACEHOLDER) {
      currentDraft = { date: dateStr, cash: 0, hdfc: 0, ind: 0, wallet: 0, isHoliday, synced: false };
      entryExistsForCurrentDate = false;
      fillFields(currentDraft);
      els.ledgerEntryStatus.textContent = "Firebase not configured — showing defaults.";
      return;
    }

    const existing = await getLedgerDate(dateStr);
    if (existing) {
      currentDraft = { ...existing, isHoliday };
      entryExistsForCurrentDate = true;
      fillFields(currentDraft);
      els.ledgerEntryStatus.textContent = `Existing entry for ${dateStr} loaded — Save will update it.`;
    } else {
      currentDraft = await buildLedgerDraft(dateStr, isHoliday);
      entryExistsForCurrentDate = false;
      fillFields(currentDraft);
      els.ledgerEntryStatus.textContent = `No entry yet for ${dateStr} — showing defaults. Save will create it.`;
    }
  }

  els.ledgerDateInput.addEventListener("change", () => {
    manualHoliday = null;
    loadEntryForDate(els.ledgerDateInput.value);
  });

  els.holidayToggle.addEventListener("click", () => {
    const current = els.holidayToggle.getAttribute("aria-checked") === "true";
    manualHoliday = !current;
    // Re-derive defaults only when there's no saved entry to protect —
    // toggling holiday on an already-loaded existing entry shouldn't
    // silently overwrite typed-in values, just flag it for the next save.
    if (entryExistsForCurrentDate) {
      refreshHolidayUI();
      if (currentDraft) currentDraft.isHoliday = manualHoliday;
    } else {
      loadEntryForDate(els.ledgerDateInput.value);
    }
  });

  els.syncDraftBtn.addEventListener("click", async () => {
    if (!currentDraft) return;
    els.syncDraftBtn.disabled = true;
    try {
      const draftFromFields = readEditFields();
      currentDraft = await syncLedgerDraft(draftFromFields);
      fillFields(currentDraft);
      showToast("Synced", "success");
    } catch (err) {
      console.error(err);
      showToast("Sync failed", "error");
    } finally {
      els.syncDraftBtn.disabled = false;
    }
  });

  function clearLedgerFieldErrors() {
    [els.ledgerDateInput, els.editCash, els.editHdfc, els.editInd, els.editWallet]
      .forEach(el => el.classList.remove("field--error"));
  }

  /** On-Save validation: names exactly which required fields are missing/invalid and highlights them. */
  function validateLedgerFields() {
    const missing = [];
    if (!els.ledgerDateInput.value) missing.push({ el: els.ledgerDateInput, label: "Date" });
    [
      { el: els.editCash, label: "Cash" },
      { el: els.editHdfc, label: "HDFC" },
      { el: els.editInd, label: "IND" },
      { el: els.editWallet, label: "Wallet" }
    ].forEach(({ el, label }) => {
      const val = el.value.trim();
      if (val === "" || isNaN(Number(val)) || Number(val) < 0) missing.push({ el, label });
    });
    return missing;
  }

  els.saveLedgerBtn.addEventListener("click", async () => {
    if (IS_CONFIG_PLACEHOLDER) { showToast("Can't save — Firebase not configured", "error"); return; }

    clearLedgerFieldErrors();
    const missing = validateLedgerFields();
    if (missing.length) {
      missing.forEach(m => m.el.classList.add("field--error"));
      showToast(`Missing or invalid: ${missing.map(m => m.label).join(", ")}`, "error");
      missing[0].el.focus();
      return;
    }

    const dateStr = els.ledgerDateInput.value;
    const existing = await getLedgerDate(dateStr);

    if (existing) {
      els.overwriteMsg.textContent = `A ledger entry for ${dateStr} already exists. Overwrite it?`;
      els.overwriteOverlay.classList.add("popupOpen");
    } else {
      await doSaveLedger();
    }
  });

  els.cancelOverwriteBtn.addEventListener("click", () => {
    els.overwriteOverlay.classList.remove("popupOpen");
  });

  els.confirmOverwriteBtn.addEventListener("click", async () => {
    els.overwriteOverlay.classList.remove("popupOpen");
    await doSaveLedger();
  });

  async function doSaveLedger() {
    els.saveLedgerBtn.disabled = true;
    try {
      const draft = readEditFields();
      const total = await saveLedgerEntry(draft);
      logActivity(ACTIVITY_TYPES.LEDGER_UPDATED, `${draft.date} · ${formatRupee(total)}`, currentUid);
      showToast(entryExistsForCurrentDate ? `Ledger Updated: ${formatRupee(total)}` : `Ledger Created: ${formatRupee(total)}`, "success");
      entryExistsForCurrentDate = true;
      els.ledgerEntryStatus.textContent = `Existing entry for ${draft.date} loaded — Save will update it.`;
      collapseSectionsAfterSave();
    } catch (err) {
      console.error(err);
      showToast("Ledger save failed", "error");
    } finally {
      els.saveLedgerBtn.disabled = false;
    }
  }

  function readEditFields() {
    return {
      ...currentDraft,
      date: els.ledgerDateInput.value,
      cash: Number(els.editCash.value || 0),
      hdfc: Number(els.editHdfc.value || 0),
      ind: Number(els.editInd.value || 0),
      wallet: Number(els.editWallet.value || 0),
      isHoliday: els.holidayToggle.getAttribute("aria-checked") === "true"
    };
  }

  // Auto-load immediately on page load — no button click required.
  refreshHolidayUI();
  loadEntryForDate(els.ledgerDateInput.value);
}

/** Only the Update/Cross-check + workspace accordions collapse after a
 *  successful save — Ledger History stays put so the new row is visible. */
function collapseSectionsAfterSave() {
  const section = document.getElementById("updateLedgerSection");
  if (!section) return;
  section.classList.remove("is-open");
  section.querySelector(".expandable__header")?.setAttribute("aria-expanded", "false");
}

/** Module-scope so the global-visibility refresh can call it without
 *  reaching into wireUpdateLedger's closure. */
function refreshEntryPreview() {
  const cash = Number(els.editCash.value || 0);
  const hdfc = Number(els.editHdfc.value || 0);
  const ind = Number(els.editInd.value || 0);
  const wallet = Number(els.editWallet.value || 0);
  if (els.previewCash) els.previewCash.textContent = formatRupee(cash);
  if (els.previewHdfc) els.previewHdfc.textContent = formatRupee(hdfc);
  if (els.previewInd) els.previewInd.textContent = formatRupee(ind);
  if (els.previewWallet) els.previewWallet.textContent = formatRupee(wallet);
  if (els.previewTotal) els.previewTotal.textContent = formatRupee(cash + hdfc + ind + wallet);
}

// ---------------------------------------------------------------------------
// Cash & Bank Workspace — the merged Section 2 module. Reuses the exact same
// underlying fields/logic as the Cash Counter, Wallet Manager and Update
// Ledger above; this just gives them one connected surface with quick-add
// chips, a running total and a single Save/Reset pair.
// ---------------------------------------------------------------------------

function wireWorkspace() {
  if (!els.ledgerCard) return;

  // "Count Notes" — expands the exact same denomination grid used by the
  // original Cash Counter, unchanged.
  if (els.toggleDenomBtn && els.denomPanel) {
    els.toggleDenomBtn.addEventListener("click", () => {
      const willShow = els.denomPanel.hidden;
      els.denomPanel.hidden = !willShow;
      els.toggleDenomBtn.textContent = willShow ? "Hide Notes" : "Count Notes";
    });
  }

  // +/- steppers: HDFC/IND bump the mirrored balance fields directly by a
  // fixed step. Cash has no stepper here — it's edited via the note-count
  // grid below, which already has its own per-denomination +/- controls.
  els.ledgerCard.addEventListener("click", (e) => {
    const stepBtn = e.target.closest("[data-ws-step]");
    if (!stepBtn) return;
    const field = stepBtn.dataset.wsStep;
    const dir = Number(stepBtn.dataset.wsDir);
    const input = field === "hdfc" ? els.wsHdfcInput : els.wsIndInput;
    if (!input || !dir) return;
    input.value = Math.max(0, Number(input.value || 0) + dir * 100);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  // Mirror workspace HDFC/IND edits back into the Update/Cross Check fields
  // (only meaningful when that card is auditing today's date).
  if (els.wsHdfcInput) {
    els.wsHdfcInput.addEventListener("input", () => {
      if (els.ledgerDateInput.value === todayStr()) {
        els.editHdfc.value = els.wsHdfcInput.value;
        els.editHdfc.classList.remove("field--error");
        refreshEntryPreview();
      }
      refreshWorkspaceTotals();
    });
  }
  if (els.wsIndInput) {
    els.wsIndInput.addEventListener("input", () => {
      if (els.ledgerDateInput.value === todayStr()) {
        els.editInd.value = els.wsIndInput.value;
        els.editInd.classList.remove("field--error");
        refreshEntryPreview();
      }
      refreshWorkspaceTotals();
    });
  }

  if (els.workspaceResetBtn) {
    els.workspaceResetBtn.addEventListener("click", () => {
      els.resetCounterBtn.click();
      const base = todayLedger || {};
      if (els.wsHdfcInput) { els.wsHdfcInput.value = base.hdfc ?? 0; els.wsHdfcInput.dispatchEvent(new Event("input", { bubbles: true })); }
      if (els.wsIndInput) { els.wsIndInput.value = base.ind ?? 0; els.wsIndInput.dispatchEvent(new Event("input", { bubbles: true })); }
    });
  }

  if (els.workspaceSaveBtn) {
    els.workspaceSaveBtn.addEventListener("click", saveWorkspace);
  }

  refreshWorkspaceTotals();
}

async function saveWorkspace() {
  if (IS_CONFIG_PLACEHOLDER) { showToast("Can't save — Firebase not configured", "error"); return; }
  els.workspaceSaveBtn.disabled = true;
  try {
    const dateStr = todayStr();

    // Persist the note count first (cashCounter only — the ledger write below
    // explicitly pulls this total in as part of the full draft).
    const isDirty = DENOMINATIONS.some(d => (denomCounts[d] || 0) !== (savedDenomCounts[d] || 0));
    if (isDirty) {
      await saveCashCounter(dateStr, denomCounts);
      savedDenomCounts = { ...denomCounts };
      refreshCashCounterDirtyState();
    }

    // Pull the freshest wallet total, exactly like Wallet Manager's own save does.
    const walletTotal = await syncWalletTotalIntoLedger(dateStr);

    const cashCounter = await getCashCounter(dateStr);
    const cash = cashCounter.exists ? cashCounter.total : Number(todayLedger?.cash || 0);
    const hdfc = Number(els.wsHdfcInput?.value || 0);
    const ind = Number(els.wsIndInput?.value || 0);

    const draft = {
      date: dateStr,
      cash, hdfc, ind, wallet: walletTotal,
      isHoliday: todayLedger?.isHoliday ?? isSundayHoliday(dateStr),
      synced: true
    };

    const total = await saveLedgerEntry(draft);
    logActivity(ACTIVITY_TYPES.LEDGER_UPDATED, `${dateStr} · Workspace · ${formatRupee(total)}`, currentUid);
    showToast(`Ledger Saved: ${formatRupee(total)}`, "success");
  } catch (err) {
    console.error(err);
    showToast("Save failed", "error");
  } finally {
    els.workspaceSaveBtn.disabled = false;
  }
}

/** Recomputes the workspace's own Total Balance / Difference / Last Updated
 *  footer from whatever is currently on screen — purely presentational,
 *  touches no Firestore data. */
function refreshWorkspaceTotals() {
  if (!els.wsTotal) return;
  const cash = DENOMINATIONS.reduce((sum, d) => sum + d * (denomCounts[d] || 0), 0);
  const hdfc = Number(els.wsHdfcInput?.value || 0);
  const ind = Number(els.wsIndInput?.value || 0);
  const walletInputs = els.walletList ? [...els.walletList.querySelectorAll(".wallet-row__amount")] : [];
  const wallet = walletInputs.length
    ? walletInputs.reduce((sum, input) => sum + Number(input.value || 0), 0)
    : wallets.reduce((sum, w) => sum + (w.amount || 0), 0);
  const total = cash + hdfc + ind + wallet;

  els.wsTotal.textContent = formatRupee(total);

  const savedTotal = todayLedger?.total ?? total;
  const diff = total - savedTotal;
  els.wsDiff.textContent = amountsHidden ? "₹ ••••••" : (diff === 0 ? "₹0" : `${diff > 0 ? "+" : ""}${formatRupee(diff)}`);
  if (els.wsDiffCell) {
    els.wsDiffCell.classList.toggle("workspace-footer__cell--balanced", diff === 0);
    els.wsDiffCell.classList.toggle("workspace-footer__cell--unbalanced", diff !== 0);
  }

  if (els.wsLastUpdated) {
    els.wsLastUpdated.textContent = todayLedger?.updatedAt?.toDate
      ? todayLedger.updatedAt.toDate().toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
      : "Not saved yet";
  }
}

// ---------------------------------------------------------------------------
// Summary + History (realtime)
// ---------------------------------------------------------------------------

/** Paints the five top-summary tiles from a ledger entry (or clears them to
 *  ₹0 when there isn't one yet). Shared by the realtime listener and by the
 *  global-visibility refresh. */
function renderTodaySummary(entry) {
  els.sumCash.textContent = formatRupee(entry?.cash || 0);
  els.sumHdfc.textContent = formatRupee(entry?.hdfc || 0);
  els.sumInd.textContent = formatRupee(entry?.ind || 0);
  els.sumTotal.textContent = formatRupee(entry?.total || 0);
}

function wireHistoryAndSummary() {
  if (IS_CONFIG_PLACEHOLDER) return;

  listenToLedgerDate(todayStr(), (entry) => {
    todayLedger = entry;
    renderTodaySummary(entry);
    refreshSummaryTrends(entry);
    refreshWorkspaceTotals();
  });

  populateMonthFilter();
  els.historyMonthFilter.value = todayStr().slice(0, 7);
  loadHistoryForMonth(els.historyMonthFilter.value);

  wireHistoryToolbar();
  wireHistoryActions();

  els.syncAllBtn.addEventListener("click", async () => {
    if (els.syncAllBtn.disabled) return;
    els.syncAllBtn.disabled = true;
    try {
      const dateStr = todayStr();
      const draft = todayLedger || await buildLedgerDraft(dateStr, isSundayHoliday(dateStr));
      const synced = await syncLedgerDraft(draft);
      await saveLedgerEntry(synced);
      logActivity(ACTIVITY_TYPES.LEDGER_UPDATED, `${dateStr} · Sync`, currentUid);
      showToast("Ledger Synced", "success");
    } catch (err) {
      console.error(err);
      showToast("Sync failed", "error");
    } finally {
      els.syncAllBtn.disabled = false;
    }
  });
}

/** Edit loads that date into Update/Cross Check — same date-keyed document,
 *  so its existing Save just overwrites the entry instead of creating a
 *  new one. Delete removes the ledger doc for that date after confirming;
 *  the realtime History/Summary listeners pick the change up on their own. */
function wireHistoryActions() {
  els.historyBody.addEventListener("click", async (e) => {
    const editBtn = e.target.closest("[data-edit-date]");
    if (editBtn) {
      const dateStr = editBtn.dataset.editDate;
      els.ledgerDateInput.value = dateStr;
      els.ledgerDateInput.dispatchEvent(new Event("change", { bubbles: true }));
      const section = document.getElementById("updateLedgerSection");
      if (section) {
        section.classList.add("is-open");
        section.querySelector(".expandable__header")?.setAttribute("aria-expanded", "true");
        section.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      showToast(`Loaded ${dateStr} for editing`, "success");
      return;
    }

    const deleteBtn = e.target.closest("[data-delete-date]");
    if (deleteBtn) {
      const dateStr = deleteBtn.dataset.deleteDate;
      const ok = await confirmDialog(`Delete the ledger entry for ${dateStr}? This can't be undone.`, { title: "Delete entry", tone: "danger", confirmLabel: "Delete" });
      if (!ok) return;
      deleteBtn.disabled = true;
      try {
        await deleteLedgerEntry(dateStr);
        logActivity(ACTIVITY_TYPES.LEDGER_UPDATED, `${dateStr} · Deleted`, currentUid);
        showToast(`Deleted ${dateStr}`, "success");
      } catch (err) {
        console.error(err);
        showToast("Delete failed", "error");
        deleteBtn.disabled = false;
      }
    }
  });
}

/** Small "+₹X vs previous entry" / "-₹X" badge on each top summary card. */
async function refreshSummaryTrends(entry) {
  if (IS_CONFIG_PLACEHOLDER || !entry) return;
  try {
    const previous = await getPreviousLedgerEntry(entry.id || todayStr());
    setTrend(els.trendCash, entry.cash, previous?.cash);
    setTrend(els.trendHdfc, entry.hdfc, previous?.hdfc);
    setTrend(els.trendInd, entry.ind, previous?.ind);
    setTrend(els.trendWallet, entry.wallet, previous?.wallet);
    setTrend(els.trendTotal, entry.total, previous?.total);
  } catch (err) {
    console.error("refreshSummaryTrends error:", err);
  }
}

function setTrend(el, current, previous) {
  if (!el) return;
  if (previous == null) { el.textContent = ""; return; }
  if (amountsHidden) { el.textContent = "••••••"; el.className = "ledger-summary__trend ledger-summary__trend--flat"; return; }
  const diff = (current || 0) - previous;
  if (diff === 0) {
    el.textContent = "No change";
    el.className = "ledger-summary__trend ledger-summary__trend--flat";
    return;
  }
  el.textContent = `${diff > 0 ? "+" : ""}${formatRupee(diff)} vs previous`;
  el.className = `ledger-summary__trend ${diff > 0 ? "ledger-summary__trend--up" : "ledger-summary__trend--down"}`;
}

// ---------------------------------------------------------------------------
// Summary card details popup (drill-in → breakdown, last updated). This is
// the "previous/current comparison" the redesign brief asked to keep — it's
// a separate affordance from the global visibility toggle, so its icon is a
// chevron rather than an eye to avoid implying it hides/shows anything.
// ---------------------------------------------------------------------------

function wireSummaryDetailPopup() {
  document.querySelectorAll("[data-view]").forEach(btn => {
    btn.addEventListener("click", () => openSummaryDetail(btn.dataset.view));
  });
  if (els.closeSummaryDetailBtn) {
    els.closeSummaryDetailBtn.addEventListener("click", () => {
      els.summaryDetailOverlay.classList.remove("popupOpen");
    });
  }
  if (els.summaryDetailOverlay) {
    els.summaryDetailOverlay.addEventListener("click", (e) => {
      if (e.target === els.summaryDetailOverlay) els.summaryDetailOverlay.classList.remove("popupOpen");
    });
  }
}

async function openSummaryDetail(key) {
  const labels = { cash: "Cash", hdfc: "HDFC", ind: "IND", wallet: "Wallet", total: "Total" };
  els.summaryDetailTitle.textContent = `${labels[key] || key} Details`;

  if (IS_CONFIG_PLACEHOLDER) {
    els.summaryDetailUpdated.textContent = "Firebase not configured.";
    els.summaryDetailBody.innerHTML = "";
    els.summaryDetailOverlay.classList.add("popupOpen");
    return;
  }

  const dateStr = todayStr();
  const today = todayLedger || await getLedgerDate(dateStr);
  const previous = await getPreviousLedgerEntry(dateStr);

  const todayVal = today ? (today[key] ?? 0) : 0;
  const prevVal = previous ? (previous[key] ?? 0) : 0;
  const diff = todayVal - prevVal;

  els.summaryDetailUpdated.textContent = today?.updatedAt?.toDate
    ? `Last updated ${today.updatedAt.toDate().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · ${today.updatedAt.toDate().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`
    : "No entry saved for today yet.";

  const rows = [
    { label: "Today", value: formatRupee(todayVal) },
    { label: "Previous entry", value: formatRupee(prevVal) },
    { label: "Change", value: `${diff > 0 ? "+" : ""}${formatRupee(diff)}` }
  ];

  if (key === "wallet") {
    wallets.forEach(w => rows.push({ label: w.name, value: formatRupee(w.amount || 0) }));
  }
  if (key === "total" && today) {
    rows.push(
      { label: "Cash", value: formatRupee(today.cash || 0) },
      { label: "HDFC", value: formatRupee(today.hdfc || 0) },
      { label: "IND", value: formatRupee(today.ind || 0) },
      { label: "Wallet", value: formatRupee(today.wallet || 0) }
    );
  }

  els.summaryDetailBody.innerHTML = rows.map(r => `
    <div class="ledger-detail-row">
      <span class="ledger-detail-row__label">${escapeAttr(r.label)}</span>
      <span class="ledger-detail-row__value numeric">${r.value}</span>
    </div>
  `).join("");

  els.summaryDetailOverlay.classList.add("popupOpen");
}

function wireHistoryToolbar() {
  if (els.historyMonthFilter) {
    els.historyMonthFilter.addEventListener("change", () => loadHistoryForMonth(els.historyMonthFilter.value));
  }
  if (els.historySearchInput) {
    let debounce = null;
    els.historySearchInput.addEventListener("input", () => {
      clearTimeout(debounce);
      debounce = setTimeout(renderFilteredHistory, 150);
    });
  }
}

/** "YYYY-MM" options for the last 12 months (current month first) — a fixed,
 *  lightweight list so populating the dropdown never needs to read every
 *  ledger doc just to discover which months exist. */
function populateMonthFilter() {
  if (!els.historyMonthFilter) return;
  const now = new Date();
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  els.historyMonthFilter.innerHTML = months.map(m => {
    const [y, mo] = m.split("-").map(Number);
    const label = new Date(y, mo - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
    return `<option value="${m}">${label}</option>`;
  }).join("");
}

/**
 * Loads Ledger History for a single month only — never the whole
 * collection. Re-subscribes on every month change and drops the previous
 * listener so exactly one month's worth of data is held in memory at a
 * time. A single (non-realtime) lookup of the entry immediately before the
 * 1st of the month is also fetched so day-1's profit badge still compares
 * against its true previous entry instead of showing a blank dash.
 */
function loadHistoryForMonth(monthStr) {
  if (!monthStr) return;
  if (historyUnsub) { historyUnsub(); historyUnsub = null; }
  currentHistoryMonth = monthStr;
  monthPrecedingEntry = null;

  if (els.historySubtitle) {
    const [y, mo] = monthStr.split("-").map(Number);
    const label = new Date(y, mo - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
    els.historySubtitle.textContent = `Entries for ${label}`;
  }

  getPreviousLedgerEntry(`${monthStr}-01`).then((entry) => {
    monthPrecedingEntry = entry;
    renderFilteredHistory();
  }).catch((err) => console.error("getPreviousLedgerEntry error:", err));

  historyUnsub = listenToLedgerHistoryForMonth(monthStr, (rows) => {
    fullHistoryRows = rows;
    renderFilteredHistory();
  });
}

function renderFilteredHistory() {
  const searchTerm = (els.historySearchInput?.value || "").trim();
  // Prepend the entry just before this month (if any) purely so attachProfit
  // has a true neighbor for the 1st — then drop it back out before display.
  const forProfit = monthPrecedingEntry ? [monthPrecedingEntry, ...fullHistoryRows] : fullHistoryRows;
  const withProfit = attachProfit(forProfit).filter(r => r.id.slice(0, 7) === currentHistoryMonth);
  const filtered = searchTerm ? withProfit.filter(r => r.id.includes(searchTerm)) : withProfit;
  renderHistory(filtered);
}

/**
 * Profit = a day's total minus the previous ledger entry's total — computed
 * against the true chronological neighbor (including, when supplied, the
 * last entry of the prior month) rather than just whatever's on screen.
 */
function attachProfit(rows) {
  const ascending = [...rows].sort((a, b) => a.id.localeCompare(b.id));
  const profitByDate = new Map();
  for (let i = 0; i < ascending.length; i++) {
    profitByDate.set(ascending[i].id, i === 0 ? null : (ascending[i].total || 0) - (ascending[i - 1].total || 0));
  }
  return rows.map(r => ({ ...r, profit: profitByDate.get(r.id) }));
}

function isSundayHoliday(dateStr) {
  return new Date(dateStr + "T00:00:00").getDay() === 0;
}

function renderHistory(rows) {
  if (rows.length === 0) {
    els.historyBody.innerHTML = `<tr><td colspan="9"><div class="ledger-history-empty"><span class="material-symbols-rounded">receipt_long</span><span>No ledger entries for this month yet.</span></div></td></tr>`;
    return;
  }

  els.historyBody.innerHTML = rows.map(r => {
    const profitClass = r.profit == null ? "profit-neutral" : r.profit > 0 ? "profit-positive" : r.profit < 0 ? "profit-negative" : "profit-neutral";
    const profitText = r.profit == null ? "—" : (amountsHidden ? "••••" : `${r.profit > 0 ? "+" : ""}${formatRupee(r.profit)}`);
    return `
    <tr>
      <td data-label="Date">${r.id}</td>
      <td class="numeric" data-label="Cash">${formatRupee(r.cash || 0)}</td>
      <td class="numeric" data-label="HDFC">${formatRupee(r.hdfc || 0)}</td>
      <td class="numeric" data-label="IND">${formatRupee(r.ind || 0)}</td>
      <td class="numeric" data-label="Wallet">${formatRupee(r.wallet || 0)}</td>
      <td class="numeric" data-label="Total" style="font-weight:700">${formatRupee(r.total || 0)}</td>
      <td class="numeric ${profitClass}" data-label="Profit">${profitText}</td>
      <td data-label="Status"><span class="status-pill ${r.synced ? "status-pill--synced" : "status-pill--pending"}">${r.synced ? "Synced" : "Pending"}</span></td>
      <td data-label="Actions" class="ledger-history-actions">
        <button type="button" class="lv-row-btn" data-edit-date="${r.id}" aria-label="Edit ${r.id}"><span class="material-symbols-rounded">edit</span></button>
        <button type="button" class="lv-row-btn lv-row-btn--danger" data-delete-date="${r.id}" aria-label="Delete ${r.id}"><span class="material-symbols-rounded">delete</span></button>
      </td>
    </tr>
  `;
  }).join("");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function todayStr() { return new Date().toISOString().slice(0, 10); }
/** Single source of truth for money formatting — respects the global
 *  visibility toggle, so masking every amount on the page is just a matter
 *  of every render function routing its numbers through here. */
function formatRupee(n) {
  if (amountsHidden) return "₹ ••••••";
  return "₹" + Math.round(n).toLocaleString("en-IN");
}
function escapeAttr(str) { return String(str).replace(/"/g, "&quot;"); }
