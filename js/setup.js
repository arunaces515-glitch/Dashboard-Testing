import { createAccount, friendlyAuthError, logout } from "./auth/auth.js";
import { db } from "./firebase/config.js";
import { doc, getDoc, setDoc, Timestamp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const panels = {
  checking: document.getElementById("panelChecking"),
  alreadyDone: document.getElementById("panelAlreadyDone"),
  admin: document.getElementById("panelAdmin"),
  wife: document.getElementById("panelWife"),
  done: document.getElementById("panelDone")
};

function showPanel(key) {
  Object.values(panels).forEach(p => p.classList.remove("is-active"));
  panels[key].classList.add("is-active");
}

init();

async function init() {
  try {
    const setupSnap = await getDoc(doc(db, "meta", "setup"));
    if (setupSnap.exists()) {
      showPanel("alreadyDone");
      return;
    }
  } catch (err) {
    // If the read itself fails (e.g. offline), fall through and let the
    // Admin step's own write attempt surface the real error.
    console.warn("Could not check setup status:", err);
  }
  showPanel("admin");
  wireAdminForm();
  wireWifeForm();
}

function wireAdminForm() {
  const form = document.getElementById("adminForm");
  const errorEl = document.getElementById("adminError");
  const btn = document.getElementById("adminSubmitBtn");
  const label = document.getElementById("adminSubmitLabel");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.textContent = "";

    const name = document.getElementById("adminName").value.trim();
    const userId = document.getElementById("adminUserId").value.trim();
    const password = document.getElementById("adminPassword").value;
    const confirm = document.getElementById("adminPasswordConfirm").value;

    if (!name || !userId || !password) {
      errorEl.textContent = "Fill in every field.";
      return;
    }
    if (password !== confirm) {
      errorEl.textContent = "Passwords don't match.";
      return;
    }
    if (password.length < 6) {
      errorEl.textContent = "Password must be at least 6 characters.";
      return;
    }

    btn.disabled = true;
    label.innerHTML = '<span class="btn-spinner"></span>';
    try {
      await createAccount(userId, password, { role: "admin", name });
      showPanel("wife");
    } catch (err) {
      console.error(err);
      errorEl.textContent = friendlyAuthError(err);
    } finally {
      btn.disabled = false;
      label.textContent = "Continue";
    }
  });
}

function wireWifeForm() {
  const form = document.getElementById("wifeForm");
  const errorEl = document.getElementById("wifeError");
  const btn = document.getElementById("wifeSubmitBtn");
  const label = document.getElementById("wifeSubmitLabel");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.textContent = "";

    const name = document.getElementById("wifeName").value.trim();
    const userId = document.getElementById("wifeUserId").value.trim();
    const password = document.getElementById("wifePassword").value;
    const confirm = document.getElementById("wifePasswordConfirm").value;

    if (!name || !userId || !password) {
      errorEl.textContent = "Fill in every field.";
      return;
    }
    if (password !== confirm) {
      errorEl.textContent = "Passwords don't match.";
      return;
    }
    if (password.length < 6) {
      errorEl.textContent = "Password must be at least 6 characters.";
      return;
    }

    btn.disabled = true;
    label.innerHTML = '<span class="btn-spinner"></span>';
    try {
      // Creating this account signs the browser in as Wife (Firebase Auth
      // behavior) — that's fine, we only need an authenticated session to
      // write meta/setup next, then we sign out before handing off to Login.
      await createAccount(userId, password, { role: "wife", name });
      await setDoc(doc(db, "meta", "setup"), { completedAt: Timestamp.now() });
      await logout().catch(() => {});
      showPanel("done");
    } catch (err) {
      console.error(err);
      errorEl.textContent = friendlyAuthError(err);
    } finally {
      btn.disabled = false;
      label.textContent = "Finish Setup";
    }
  });
}