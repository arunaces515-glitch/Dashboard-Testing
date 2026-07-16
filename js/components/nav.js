/* ==========================================================================
   SHARED NAV
   Desktop: Sticky, expandable/collapsible sidebar
   Mobile: Sticky, icon-only bottom navigation
   ========================================================================== */

import { logout } from "../auth/auth.js";
import { wireGlobalClickSound, playClickSound } from "./sound.js";

const NAV_ITEMS = [
  { id: "dashboard", href: "dashboard.html", icon: "space_dashboard", label: "Dashboard" },
  { id: "expense-entry", href: "expense-entry.html", icon: "add_circle", label: "Add" },
  { id: "ledger", href: "ledger.html", icon: "receipt_long", label: "Ledger" },
  { id: "planning", href: "planning.html", icon: "event_note", label: "Plan" },
  { id: "settings", href: "settings.html", icon: "settings", label: "Settings" }
];

/**
 * Nav links normally navigate away immediately, which can cut the click
 * sound off before it's audible. This intercepts plain left-clicks (letting
 * ctrl/cmd/shift/middle-click open-in-new-tab behave exactly as the browser
 * default), plays the click feedback, then continues the navigation after a
 * short delay just long enough for the tick to play.
 */
function wireNavLinkFeedback(container) {
  container.querySelectorAll("a[href]").forEach(link => {
    link.addEventListener("click", (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const href = link.getAttribute("href");
      e.preventDefault();
      playClickSound();
      if (navigator.vibrate && localStorage.getItem("vibrationEnabled") !== "false") {
        navigator.vibrate(20);
      }
      setTimeout(() => { window.location.href = href; }, 70);
    });
  });
}

export function initNav(activePageId) {
  wireGlobalClickSound();
  const role = sessionStorage.getItem("financeos_role") || "admin";

  if (role === "wife") {
    return;
  }

  const shell = document.querySelector(".app-shell");

  if (!shell) {
    console.error("app-shell not found");
    return;
  }

  // Remove old sidebar if exists
  const oldSidebar = shell.querySelector(".app-sidebar");
  if (oldSidebar) oldSidebar.remove();

  // Remove old bottom nav if exists
  const oldBottom = document.querySelector(".bottom-nav");
  if (oldBottom) oldBottom.remove();

  // ======================
  // Desktop Sidebar (sticky, expand/collapse)
  // ======================
  const collapsed = localStorage.getItem("financeos_navCollapsed") === "true";

  const sidebar = document.createElement("nav");
  sidebar.className = "app-sidebar" + (collapsed ? " is-collapsed" : "");
  sidebar.setAttribute("aria-label", "Primary");

  sidebar.innerHTML = `
    <a class="app-sidebar__brand" href="dashboard.html" aria-label="My Finance">
      <span class="material-symbols-rounded">account_balance_wallet</span>
    </a>
    <div class="app-sidebar__items">
      ${NAV_ITEMS.map(item => `
        <a
          class="app-sidebar__item"
          href="${item.href}"
          title="${item.label}"
          ${item.id === activePageId ? 'aria-current="page"' : ""}
        >
          <span class="material-symbols-rounded">${item.icon}</span>
          <span class="app-sidebar__label">${item.label}</span>
        </a>
      `).join("")}
    </div>
    <div class="app-sidebar__footer">
      <button type="button" class="app-sidebar__item app-sidebar__logout" id="sidebarLogoutBtn" title="Log out">
        <span class="material-symbols-rounded">logout</span>
        <span class="app-sidebar__label">Log out</span>
      </button>
      <button type="button" class="app-sidebar__item app-sidebar__collapseBtn" id="sidebarCollapseBtn" title="Expand / Collapse">
        <span class="material-symbols-rounded">${collapsed ? "chevron_right" : "chevron_left"}</span>
        <span class="app-sidebar__label">Collapse</span>
      </button>
    </div>
  `;

  shell.prepend(sidebar);
  wireNavLinkFeedback(sidebar);

  sidebar.querySelector("#sidebarCollapseBtn").addEventListener("click", () => {
    const nowCollapsed = sidebar.classList.toggle("is-collapsed");
    localStorage.setItem("financeos_navCollapsed", String(nowCollapsed));
    const icon = sidebar.querySelector("#sidebarCollapseBtn .material-symbols-rounded");
    icon.textContent = nowCollapsed ? "chevron_right" : "chevron_left";
  });

  sidebar.querySelector("#sidebarLogoutBtn").addEventListener("click", async () => {
    await logout().catch(() => {});
    sessionStorage.clear();
    window.location.href = activePageId === "dashboard" ? "../index.html" : "../index.html";
  });

  // ======================
  // Mobile Bottom Nav (sticky, icons only, larger)
  // ======================
  const bottomNav = document.createElement("nav");
  bottomNav.className = "bottom-nav";
  bottomNav.setAttribute("aria-label", "Primary");

  bottomNav.innerHTML = NAV_ITEMS.map(item => `
    <a
      class="bottom-nav__item"
      href="${item.href}"
      aria-label="${item.label}"
      title="${item.label}"
      ${item.id === activePageId ? 'aria-current="page"' : ""}
    >
      <span class="material-symbols-rounded">${item.icon}</span>
    </a>
  `).join("");

  document.body.appendChild(bottomNav);
  wireNavLinkFeedback(bottomNav);
}