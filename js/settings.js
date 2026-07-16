import { onAuthChange } from "./auth/auth.js";
import { db, auth, IS_CONFIG_PLACEHOLDER } from "./firebase/config.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { updatePassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { showToast } from "./components/toast.js";
import { promptDialog } from "./components/dialog.js";
import { initNav } from "./components/nav.js";
import { getAppConfig, saveAppConfig, recordSync, recordImport } from "./firebase/firestore-settings.js";
import { rebuildLedgerTotals, resetDatabase } from "./firebase/firestore-admin.js";
import { parseWorkbookFile, validateRows, importToFirestore, exportToExcel, exportToCSV, exportToJSON, restoreFromJSON } from "./excel.js";
import { logActivity, ACTIVITY_TYPES } from "./firebase/firestore-activity.js";
import { playSuccessSound } from "./components/sound.js";


let currentUid = "unknown";

initNav("settings");

const els = {
  acctName: document.getElementById("acctName"),
  acctRole: document.getElementById("acctRole"),
  changePasswordBtn: document.getElementById("changePasswordBtn"),

  soundToggle: document.getElementById("soundToggle"),
  vibrationToggle: document.getElementById("vibrationToggle"),

  importRow: document.getElementById("importRow"),
  restoreRow: document.getElementById("restoreRow"),
  rebuildRow: document.getElementById("rebuildRow"),
  openWizardBtn: document.getElementById("openWizardBtn"),
  exportExcelBtn: document.getElementById("exportExcelBtn"),
  exportCsvBtn: document.getElementById("exportCsvBtn"),
  exportJsonBtn: document.getElementById("exportJsonBtn"),
  restoreFileInput: document.getElementById("restoreFileInput"),
  rebuildBtn: document.getElementById("rebuildBtn"),
  resetRow: document.getElementById("resetRow"),
  resetBtn: document.getElementById("resetBtn"),
  logoutBtn: document.getElementById("logoutBtn"),

  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  lastSyncText: document.getElementById("lastSyncText"),
  manualSyncBtn: document.getElementById("manualSyncBtn"),

  wizardOverlay: document.getElementById("wizardOverlay"),
  dropzone: document.getElementById("dropzone"),
  fileInput: document.getElementById("fileInput"),
  previewBody: document.getElementById("previewBody"),
  validationSummary: document.getElementById("validationSummary"),
  issuesList: document.getElementById("issuesList"),
  wizardCancelBtn1: document.getElementById("wizardCancelBtn1"),
  wizardCancelBtn2: document.getElementById("wizardCancelBtn2"),
  wizardXBtn: document.getElementById("wizardXBtn"),
  wizardBackBtn: document.getElementById("wizardBackBtn"),
  wizardImportBtn: document.getElementById("wizardImportBtn"),
  importProgressFill: document.getElementById("importProgressFill"),
  importProgressLabel: document.getElementById("importProgressLabel"),
  importSummaryBody: document.getElementById("importSummaryBody"),
  importSkippedList: document.getElementById("importSkippedList"),
  wizardCloseBtn: document.getElementById("wizardCloseBtn"),

  resetOverlay: document.getElementById("resetOverlay"),
  resetConfirmInput: document.getElementById("resetConfirmInput"),
  cancelResetBtn: document.getElementById("cancelResetBtn"),
  confirmResetBtn: document.getElementById("confirmResetBtn")
};

let currentRole = null;
let parsedData = { validExpenses: [], validLedger: [], validWallets: [], validActivities: [], issues: [], preImportFailed: { expenses: 0, ledger: 0, wallet: 0, activities: 0 } };

init();

function init() {
  els.acctName.textContent = sessionStorage.getItem("financeos_name") || "—";
  currentRole = sessionStorage.getItem("financeos_role") || "admin";
  els.acctRole.textContent = currentRole === "admin" ? "Full Access" : "Expense Entry Only";
  if (currentRole !== "admin") {
    els.resetRow.style.display = "none";
    // Import/Restore/Rebuild all write to Firestore paths that are
    // Admin-only server-side (ledger writes, or the createdBy:"import"
    // marker — see firestore.rules) — hiding them here just avoids
    // showing Wife a button that can only ever fail with a permission error.
    els.importRow.style.display = "none";
    els.restoreRow.style.display = "none";
    els.rebuildRow.style.display = "none";
  }

  wireAccount();
  wireAppearance();
  wireDataManagement();
  wireWizard();
  wireReset();
  wireLogout();
  wireFirebaseStatus();

  if (IS_CONFIG_PLACEHOLDER) {
    showToast("Firebase not configured — Settings running in demo mode", "warning", 4000);
    return;
  }

  onAuthChange((user) => {
    if (!user) { window.location.href = "../index.html"; return; }
    currentUid = user.uid;
  });
}

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------

function wireAccount() {
  els.changePasswordBtn.addEventListener("click", async () => {
    if (IS_CONFIG_PLACEHOLDER) { showToast("Can't update — Firebase not configured", "error"); return; }
    const newPassword = await promptDialog("Choose a new password for your account.", {
      title: "Change Password",
      type: "password",
      placeholder: "New password",
      confirmLabel: "Update Password",
      minLength: 6
    });
    if (!newPassword) return;
    try {
      await updatePassword(auth.currentUser, newPassword);
      showToast("Password updated", "success");
    } catch (err) {
      console.error(err);
      showToast("Re-login required to change password", "error");
    }
  });
}

// ---------------------------------------------------------------------------
// Appearance
// ---------------------------------------------------------------------------

function wireAppearance() {
  document.querySelectorAll("[data-theme-choice]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const theme = btn.dataset.themeChoice;
      document.documentElement.setAttribute("data-theme", theme === "neumorphism" ? "" : theme);
      document.querySelectorAll("[data-theme-choice]").forEach(b => b.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      localStorage.setItem("financeos_theme", theme);
      if (!IS_CONFIG_PLACEHOLDER) await saveAppConfig({ theme }).catch(() => {});
      logActivity(ACTIVITY_TYPES.SETTINGS_CHANGED, `Theme → ${theme}`, currentUid);
    });
  });

  els.soundToggle.addEventListener("click", async () => {
    const on = els.soundToggle.getAttribute("aria-checked") === "true";
    els.soundToggle.setAttribute("aria-checked", String(!on));
    localStorage.setItem("soundEnabled", String(!on));
    if (!on) {
      playSuccessSound();
      if (navigator.vibrate && localStorage.getItem("vibrationEnabled") !== "false") {
        navigator.vibrate([70, 50, 100]);
      }
    }
    if (!IS_CONFIG_PLACEHOLDER) await saveAppConfig({ soundEnabled: !on }).catch(() => {});
    logActivity(ACTIVITY_TYPES.SETTINGS_CHANGED, `Sound ${!on ? "on" : "off"}`, currentUid);
  });

  els.vibrationToggle.addEventListener("click", async () => {
    const on = els.vibrationToggle.getAttribute("aria-checked") === "true";
    els.vibrationToggle.setAttribute("aria-checked", String(!on));
    localStorage.setItem("vibrationEnabled", String(!on));

    if (!IS_CONFIG_PLACEHOLDER) await saveAppConfig({ vibrationEnabled: !on }).catch(() => {});
    logActivity(ACTIVITY_TYPES.SETTINGS_CHANGED, `Vibration ${!on ? "on" : "off"}`, currentUid);
  });

  const savedTheme = localStorage.getItem("financeos_theme");
  if (savedTheme && savedTheme !== "neumorphism") {
    document.documentElement.setAttribute("data-theme", savedTheme);
    document.querySelectorAll("[data-theme-choice]").forEach(b => b.setAttribute("aria-pressed", b.dataset.themeChoice === savedTheme ? "true" : "false"));
  }
  const savedSound = localStorage.getItem("soundEnabled");
  if (savedSound === "false") els.soundToggle.setAttribute("aria-checked", "false");
  const savedVibration = localStorage.getItem("vibrationEnabled");
  if (savedVibration === "false") els.vibrationToggle.setAttribute("aria-checked", "false");
}

// ---------------------------------------------------------------------------
// Data Management: export / restore / rebuild
// ---------------------------------------------------------------------------

function wireDataManagement() {
  els.openWizardBtn.addEventListener("click", () => openWizard());

  els.exportExcelBtn.addEventListener("click", () => exportAll(exportToExcel));
  els.exportCsvBtn.addEventListener("click", async () => {
    const expenses = await fetchAllExpenses();
    exportToCSV(expenses);
    showToast("CSV exported", "success");
  });
  els.exportJsonBtn.addEventListener("click", () => exportAll(exportToJSON));

  els.restoreFileInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      showToast("Restoring...", "info");
      const summary = await restoreFromJSON(file);
      const expTotal = summary.expenses.added + summary.expenses.updated;
      const ledTotal = summary.ledger.added + summary.ledger.updated;
      const walTotal = summary.wallet.updated;
      const actTotal = summary.activities.added + summary.activities.updated;
      showToast(`Restored ${expTotal} expenses, ${ledTotal} ledger entries, ${walTotal} wallets, ${actTotal} activities`, "success");
    } catch (err) {
      console.error(err);
      showToast("Restore failed — check the file", "error");
    } finally {
      e.target.value = "";
    }
  });

  els.rebuildBtn.addEventListener("click", async () => {
    if (IS_CONFIG_PLACEHOLDER) { showToast("Can't rebuild — Firebase not configured", "error"); return; }
    els.rebuildBtn.disabled = true;
    try {
      const count = await rebuildLedgerTotals();
      showToast(`Rebuilt ${count} ledger entries`, "success");
    } catch (err) {
      console.error(err);
      showToast("Rebuild failed", "error");
    } finally {
      els.rebuildBtn.disabled = false;
    }
  });
}

async function exportAll(exportFn) {
  if (IS_CONFIG_PLACEHOLDER) { showToast("Can't export — Firebase not configured", "error"); return; }
  const [expenses, ledger, wallets, activities] = await Promise.all([
    fetchAllExpenses(), fetchAllLedger(), fetchAllWallets(), fetchAllActivities()
  ]);
  exportFn(expenses, ledger, wallets, activities);
  showToast("Export ready", "success");
}

async function fetchAllExpenses() {
  const snap = await getDocs(collection(db, "expenses"));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function fetchAllLedger() {
  const snap = await getDocs(collection(db, "ledger"));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function fetchAllWallets() {
  const snap = await getDocs(collection(db, "wallets"));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function fetchAllActivities() {
  // Full history for backup purposes — not the 30-day/200-cap window used
  // by the Activity Log UI (getRecentActivity), a backup must be complete.
  const snap = await getDocs(collection(db, "activity"));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// ---------------------------------------------------------------------------
// Setup Wizard (Import)
// ---------------------------------------------------------------------------

function wireWizard() {
  els.dropzone.addEventListener("click", () => els.fileInput.click());
  els.dropzone.addEventListener("dragover", (e) => { e.preventDefault(); els.dropzone.classList.add("is-dragover"); });
  els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("is-dragover"));
  els.dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    els.dropzone.classList.remove("is-dragover");
    if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  });
  els.fileInput.addEventListener("change", (e) => {
    if (e.target.files[0]) handleFile(e.target.files[0]);
  });

  els.wizardBackBtn.addEventListener("click", () => setWizardStep(1));
  els.wizardImportBtn.addEventListener("click", runImport);
  els.wizardCloseBtn.addEventListener("click", () => els.wizardOverlay.classList.remove("popupOpen"));
  els.wizardCancelBtn1.addEventListener("click", cancelWizard);
  els.wizardCancelBtn2.addEventListener("click", cancelWizard);
  els.wizardXBtn.addEventListener("click", cancelWizard);
}

/** Closes the Import popup and clears whatever was picked/parsed, so
 *  reopening it starts clean rather than showing stale preview data.
 *  Not offered on Step 3 (write in progress) — closing there wouldn't
 *  actually stop the Firestore batch, it would just hide it. */
function cancelWizard() {
  els.wizardOverlay.classList.remove("popupOpen");
  els.fileInput.value = "";
  parsedData = { validExpenses: [], validLedger: [], validWallets: [], validActivities: [], issues: [], preImportFailed: { expenses: 0, ledger: 0, wallet: 0, activities: 0 } };
  setWizardStep(1);
}

function openWizard() {
  setWizardStep(1);
  els.wizardOverlay.classList.add("popupOpen");
}

async function handleFile(file) {
  try {
    showToast("Validating file...", "info");
    const { dataRows, ledgerRows, walletRows, activityRows } = await parseWorkbookFile(file);
    parsedData = validateRows(dataRows, ledgerRows, walletRows, activityRows);
    renderPreview();
    setWizardStep(2);
  } catch (err) {
    console.error(err);
    showToast(err.message || "Could not parse file", "error");
  }
}

function renderPreview() {
  const { validExpenses, validLedger, validWallets, validActivities, issues } = parsedData;
  const parts = [`${validExpenses.length} expenses`, `${validLedger.length} ledger entries`];
  if (validWallets.length) parts.push(`${validWallets.length} wallet updates`);
  if (validActivities.length) parts.push(`${validActivities.length} activity entries`);
  els.validationSummary.textContent = `${parts.join(", ")} ready to import.`;
  els.previewBody.innerHTML = validExpenses.slice(0, 30).map(e => `
    <tr><td>${e.date}</td><td>${escapeHtml(e.category)}</td><td class="numeric">₹${e.amount}</td></tr>
  `).join("") + (validExpenses.length > 30 ? `<tr><td colspan="3" style="color:var(--text-muted)">…and ${validExpenses.length - 30} more</td></tr>` : "");

  els.issuesList.innerHTML = issues.length
    ? `⚠ ${issues.length} row(s) skipped:<br>` + issues.slice(0, 8).map(escapeHtml).join("<br>") + (issues.length > 8 ? `<br>…and ${issues.length - 8} more` : "")
    : "";
}

async function runImport() {
  if (IS_CONFIG_PLACEHOLDER) { showToast("Can't import — Firebase not configured", "error"); return; }
  setWizardStep(3);
  let summary;
  try {
    summary = await importToFirestore(
      parsedData.validExpenses, parsedData.validLedger, parsedData.validWallets, parsedData.validActivities,
      (frac) => {
        els.importProgressFill.style.width = `${Math.round(frac * 100)}%`;
        els.importProgressLabel.textContent = `${Math.round(frac * 100)}%`;
      }
    );
  } catch (err) {
    console.error(err);
    showToast("Import failed", "error");
    setWizardStep(2);
    return;
  }

  // Rows rejected during validation (bad date/amount/unmatched wallet, etc.)
  // never reached importToFirestore, so fold them into the same Failed
  // bucket the user sees per sheet — one honest number, not two.
  const failed = parsedData.preImportFailed || { expenses: 0, ledger: 0, wallet: 0, activities: 0 };
  summary.expenses.failed += failed.expenses || 0;
  summary.ledger.failed += failed.ledger || 0;
  summary.wallet.failed += failed.wallet || 0;
  summary.activities.failed += failed.activities || 0;

  // recordImport() is just bookkeeping for the "last import" status display
  // on this page — its failure shouldn't roll back the wizard or tell the
  // person their import failed when the real writes above already succeeded.
  try {
    await recordImport(summary);
  } catch (err) {
    console.error("recordImport failed (import itself still succeeded):", err);
  }

  renderImportSummary(summary);
  setWizardStep(4);
  showToast("Import Complete", "success");
}

function renderImportSummary(summary) {
  const rows = [
    ["Expenses", summary.expenses],
    ["Ledger", summary.ledger],
    ["Wallet", summary.wallet],
    ["Activities", summary.activities]
  ];
  els.importSummaryBody.innerHTML = rows.map(([label, b]) => `
    <tr><td>${label}</td><td class="numeric">${b.added}</td><td class="numeric">${b.updated}</td><td class="numeric">${b.skipped}</td><td class="numeric">${b.failed}</td></tr>
  `).join("");

  const dupDetails = summary.expenses.skippedDetails || [];
  els.importSkippedList.innerHTML = dupDetails.length
    ? `${dupDetails.length} duplicate expense row(s) skipped (already in database):<br>` + dupDetails.slice(0, 8).map(escapeHtml).join("<br>") + (dupDetails.length > 8 ? `<br>…and ${dupDetails.length - 8} more` : "")
    : "";
}

function setWizardStep(step) {
  [1, 2, 3, 4].forEach(n => {
    document.getElementById(`wizardStep${n}`).style.display = n === step ? "block" : "none";
    document.querySelector(`.wizard-step-dot[data-step="${n}"]`).classList.toggle("is-active", n === step);
    document.querySelector(`.wizard-step-dot[data-step="${n}"]`).classList.toggle("is-done", n < step);
  });
  els.wizardXBtn.style.visibility = step === 3 ? "hidden" : "visible";
}

// ---------------------------------------------------------------------------
// Reset (admin only, typed confirmation)
// ---------------------------------------------------------------------------

function wireReset() {
  els.resetBtn.addEventListener("click", () => {
    els.resetConfirmInput.value = "";
    els.confirmResetBtn.disabled = true;
    els.resetOverlay.classList.add("popupOpen");
  });
  els.cancelResetBtn.addEventListener("click", () => els.resetOverlay.classList.remove("popupOpen"));
  els.resetConfirmInput.addEventListener("input", () => {
    els.confirmResetBtn.disabled = els.resetConfirmInput.value !== "RESET";
  });
  els.confirmResetBtn.addEventListener("click", async () => {
    els.confirmResetBtn.disabled = true;
    try {
      const count = await resetDatabase();
      showToast(`Deleted ${count} documents`, "success");
      els.resetOverlay.classList.remove("popupOpen");
    } catch (err) {
      console.error(err);
      showToast("Reset failed", "error");
    }
  });
}

// ---------------------------------------------------------------------------
// Firebase status
// ---------------------------------------------------------------------------

function wireFirebaseStatus() {
  function updateStatus() {
    const online = navigator.onLine && !IS_CONFIG_PLACEHOLDER;
    els.statusDot.className = `status-dot status-dot--${online ? "online" : "offline"}`;
    els.statusText.textContent = IS_CONFIG_PLACEHOLDER ? "Not configured" : (navigator.onLine ? "Connected" : "Offline");
  }
  window.addEventListener("online", updateStatus);
  window.addEventListener("offline", updateStatus);
  updateStatus();

  els.manualSyncBtn.addEventListener("click", async () => {
    if (IS_CONFIG_PLACEHOLDER) { showToast("Can't sync — Firebase not configured", "error"); return; }
    await recordSync();
    els.lastSyncText.textContent = "Just now";
    showToast("Synced", "success");
  });

  if (!IS_CONFIG_PLACEHOLDER) {
    getAppConfig().then(cfg => {
      if (cfg.lastSyncAt) {
        els.lastSyncText.textContent = cfg.lastSyncAt.toDate().toLocaleString("en-IN");
      }
    });
  }
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function wireLogout() {
  els.logoutBtn?.addEventListener("click", async () => {
    try {
      await signOut(auth);

      sessionStorage.clear();
      localStorage.removeItem("financeos_name");
      localStorage.removeItem("financeos_role");

      window.location.href = "../index.html";
    } catch (err) {
      console.error(err);
      showToast("Logout failed", "error");
    }
  });
}