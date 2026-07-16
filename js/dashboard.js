import { onAuthChange } from "./auth/auth.js";
import "./components/select-enhance.js";
import { IS_CONFIG_PLACEHOLDER } from "./firebase/config.js";
import { showToast } from "./components/toast.js";
import { initNav } from "./components/nav.js";
import { listenToMonthExpenses, getExpensesForMonthOnce, updateExpense, getMonthsWithExpenseData } from "./firebase/firestore.js";
import { computeDashboardMetrics, getMonthsWithLedgerData } from "./firebase/firestore-dashboard.js";
import { buildInsightCards, highLow, groupByDate, groupByCategory } from "./insights.js";
import { DEFAULT_CATEGORIES } from "./categories.js";

const els = {
  monthLabel: document.getElementById("monthLabel"),
  prevMonthBtn: document.getElementById("prevMonthBtn"),
  nextMonthBtn: document.getElementById("nextMonthBtn"),
  clearMonthBtn: document.getElementById("clearMonthBtn"),
  statGrid: document.getElementById("statGrid"),
  topCategoriesList: document.getElementById("topCategoriesList"),
  searchInput: document.getElementById("searchInput"),
  toggleDateWise: document.getElementById("toggleDateWise"),
  toggleCategoryWise: document.getElementById("toggleCategoryWise"),
  statHighest: document.getElementById("statHighest"),
  statLowest: document.getElementById("statLowest"),
  statHighestSpark: document.getElementById("statHighestSpark"),
  statLowestSpark: document.getElementById("statLowestSpark"),
  summaryListContainer: document.getElementById("summaryListContainer"),
  insightGrid: document.getElementById("insightGrid"),
  statGridWrap: document.getElementById("statGrid"),
  chartGrid: document.querySelector(".chart-grid"),

  ownerFilter: document.getElementById("ownerFilter"),
  ignoreFixedToggle: document.getElementById("ignoreFixedToggle"),

  editOverlay: document.getElementById("editExpenseOverlay"),
  editAmount: document.getElementById("editExpAmount"),
  editCategory: document.getElementById("editExpCategory"),
  editNote: document.getElementById("editExpNote"),
  cancelEditBtn: document.getElementById("cancelEditExpBtn"),
  saveEditBtn: document.getElementById("saveEditExpBtn")
};

const currentRealMonth = todayYyyyMm(); // never navigable past this — future months live only in Future Planning
let selectedMonth = currentRealMonth;
let currentExpenses = [];
let previousExpenses = [];
// Raw (owner-filtered, but not yet category-filtered) rows — kept separately
// so toggling "Ignore Rent/Wifi" can re-derive currentExpenses/previousExpenses
// instantly without a new Firestore read.
let rawCurrentRows = [];
let rawPreviousRows = [];
let ignoreFixedExpenses = localStorage.getItem("financeos_ignoreFixed") === "1";
let charts = {};
let summaryMode = "date"; // "date" | "category"
let editingExpenseId = null;
let unsubscribeMonth = null;
let loadSeq = 0; // guards against a stale/late snapshot callback overwriting a newer month's view
let availableMonths = [currentRealMonth]; // sorted "YYYY-MM" list; populated from real data on load
const originalChartGridHtml = els.chartGrid ? els.chartGrid.innerHTML : "";

// ---- Per-user separation ----
// Dashboard is Admin-only (Wife's login never routes here). Defaults to
// "My Expenses"; only two accounts exist, so "Wife Expenses" is simply
// "everything not created by me". Ledger-based balances stay shared
// household figures — only expense-derived totals/charts/summary respect
// this filter, per spec.
let currentUid = null;
let ownerFilter = "mine"; // "mine" | "wife" | "all"
function filterByOwner(rows) {
  // Excel-imported rows are tagged createdBy:"import" (Admin-only feature,
  // see excel.js) rather than a uid — treat those as Admin's own so they
  // never leak into the "Wife Expenses" view.
  if (ownerFilter === "wife") return rows.filter(r => r.createdBy !== currentUid && r.createdBy !== "import");
  if (ownerFilter === "all") return rows;
  return rows.filter(r => r.createdBy === currentUid || r.createdBy === "import"); // "mine" (default)
}

// "Ignore Rent/Wifi" toggle — purely a client-side display filter over rows
// already fetched; excluded categories never leave the browser and nothing
// is written back, so this never touches Firestore data or other pages.
function isFixedCategory(category) {
  const c = (category || "").toLowerCase();
  return c.includes("rent") || c.includes("internet") || c.includes("wifi") || c.includes("wi-fi");
}
function applyFixedFilter(rows) {
  return ignoreFixedExpenses ? rows.filter(r => !isFixedCategory(r.category)) : rows;
}

// Ledger figures (Opening/Closing Balance, Flow, Profit, Ledger Growth,
// Current Allocation) are shared household numbers, not owner-specific —
// they only make sense when viewing "My Expenses". For "Wife Expenses" and
// "All Expenses" the Dashboard becomes expense-only, per spec.
function showLedgerWidgets() {
  return ownerFilter === "mine";
}

init();

function init() {
  initNav("dashboard");

  fillGreeting();
  updateMonthLabel();

  wireMonthNav();
  wireSummaryCollapsible();
  wireSummaryToggle();
  wireSearch();
  wireEditPopup();
  wireIgnoreFixedToggle();

  if (IS_CONFIG_PLACEHOLDER) {
    showToast(
      "Firebase not configured — Dashboard has no data to show",
      "warning",
      4000
    );
    renderEmptyState();
    return;
  }

  onAuthChange(async (user) => {
    if (!user) {
      window.location.href = "../index.html";
      return;
    }
    currentUid = user.uid;

    // Kick off the actual dashboard content immediately — don't gate it behind
    // the month-nav range fetch below, which only affects prev/next button
    // enablement and isn't needed for the first render.
    loadMonth(selectedMonth);

    refreshAvailableMonths().then(updateMonthLabel);
  });

  if (els.ownerFilter) {
    els.ownerFilter.addEventListener("change", () => {
      ownerFilter = els.ownerFilter.value;
      loadMonth(selectedMonth);
    });
  }
}

/** Time-of-day greeting + logged-in name, mirroring the greeting already
 * shown on the Expense Entry page (same sessionStorage key, no new data). */
function fillGreeting() {
  const greetingEl = document.getElementById("greetingText");
  if (!greetingEl) return;
  const name = sessionStorage.getItem("financeos_name");
  const hour = new Date().getHours();
  const timeGreeting = hour < 12 ? "Good Morning" : hour < 17 ? "Good Afternoon" : "Good Evening";
  greetingEl.textContent = name ? `${timeGreeting}, ${name}` : timeGreeting;
}

/** Pulls the real set of months that contain expense or ledger data. */
async function refreshAvailableMonths() {
  try {
    const [expenseMonths, ledgerMonths] = await Promise.all([
      getMonthsWithExpenseData(),
      getMonthsWithLedgerData()
    ]);
    const combined = new Set([...expenseMonths, ...ledgerMonths, currentRealMonth]);
    // Never offer a future month — Future Planning is the only place those live.
    availableMonths = [...combined].filter(m => m <= currentRealMonth).sort();
  } catch (err) {
    console.error("refreshAvailableMonths failed:", err);
    availableMonths = [currentRealMonth];
  }
}

function wireMonthNav() {
  els.prevMonthBtn.addEventListener("click", () => shiftMonth(-1));
  els.nextMonthBtn.addEventListener("click", () => shiftMonth(1));
  els.clearMonthBtn.addEventListener("click", () => {
    selectedMonth = currentRealMonth;
    updateMonthLabel();
    loadMonth(selectedMonth);
  });
}
function wireSummaryCollapsible() {

    const toggle =
        document.getElementById("summaryToggle");

    const section =
        document.getElementById("expenseSummarySection");

    if (!toggle || !section) return;

    toggle.addEventListener("click", () => {
        section.classList.toggle("is-open");
    });

}
function shiftMonth(delta) {
  const idx = availableMonths.indexOf(selectedMonth);
  // If the current month somehow isn't in the list (e.g. still loading), fall
  // back to walking calendar months but still clamp at "today".
  let nextMonth;
  if (idx === -1) {
    const [y, m] = selectedMonth.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    nextMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  } else {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= availableMonths.length) return; // nothing there — no-op
    nextMonth = availableMonths[nextIdx];
  }
  if (nextMonth > currentRealMonth) return; // hard guard: never a future month
  selectedMonth = nextMonth;
  updateMonthLabel();
  loadMonth(selectedMonth);
}

function updateMonthLabel() {
  const [y, m] = selectedMonth.split("-").map(Number);

  const label = isNaN(y) || isNaN(m)
    ? "—"
    : new Date(y, m - 1, 1).toLocaleDateString("en-IN", {
        month: "long",
        year: "numeric"
      });

  // Main month label
  els.monthLabel.textContent = label;

  // Subtitle
  const subtitleEl = document.getElementById("dashSubtitle");
  if (subtitleEl) {
    subtitleEl.textContent =
      label === "—"
        ? ""
        : `Here's your financial overview for ${label}`;
  }

  // Chart badge
  const badge = document.getElementById("chartMonthBadge");
  if (badge) {
    badge.textContent = label;
  }

  // Navigation buttons
  const idx = availableMonths.indexOf(selectedMonth);
  els.prevMonthBtn.disabled = idx <= 0;
  els.nextMonthBtn.disabled =
    idx === -1 ||
    idx >= availableMonths.length - 1 ||
    selectedMonth >= currentRealMonth;
}

/**
 * Loads and renders everything for exactly `month` ("YYYY-MM").
 * `month` is captured as a plain parameter — never re-read from the mutable
 * `selectedMonth` variable inside async work — so a change to selectedMonth
 * after this call started can never bleed into this call's render.
 * `mySeq` additionally guards against a delayed/duplicate snapshot callback
 * (e.g. from a not-yet-fully-torn-down previous listener) overwriting a
 * newer month's view — only the most recent loadMonth() call is allowed to
 * render.
 */
async function loadMonth(month) {
  if (unsubscribeMonth) { unsubscribeMonth(); unsubscribeMonth = null; }

  const mySeq = ++loadSeq;

  // Fire the previous-month fetch (needed only for insight comparisons) in
  // parallel with the current month's listener instead of before it — the
  // two have no dependency on each other, so serializing them was doubling
  // the initial network wait.
  const prevMonthKey = shiftedMonthKey(month, -1);
  const prevRowsPromise = getExpensesForMonthOnce(prevMonthKey)
    .then(rows => {
      if (mySeq !== loadSeq) return;
      rawPreviousRows = filterByOwner(rows);
      previousExpenses = applyFixedFilter(rawPreviousRows);
    })
    .catch(err => console.error("previous month fetch failed:", err));

  unsubscribeMonth = listenToMonthExpenses(month, async (rows) => {
    if (mySeq !== loadSeq) return; // stale listener callback — a newer month is active now
    rawCurrentRows = filterByOwner(rows);
    currentExpenses = applyFixedFilter(rawCurrentRows);
    await prevRowsPromise; // ensure previousExpenses is ready before insights need it
    if (mySeq !== loadSeq) return;
    const metrics = await computeDashboardMetrics(month, currentExpenses);
    if (mySeq !== loadSeq) return; // month changed again while metrics were computing

    const hasData = currentExpenses.length > 0 || metrics.ledgerRange.length > 0;
    if (!hasData) {
      renderNoDataState();
      return;
    }

    if (els.chartGrid && els.chartGrid.querySelector(".no-data-state")) {
      els.chartGrid.innerHTML = originalChartGridHtml;
    }
    renderStats(metrics);
    renderCharts(metrics);
    renderTopCategories();
    renderRecentTransactions();
    renderSummary();
    renderInsights(metrics, month);
  });
}

function renderNoDataState() {
  const noData = `
    <div class="no-data-state">
      <span class="no-data-state__icon">📭</span>
      <span>No Data Available for this month.</span>
    </div>`;
  els.statGridWrap.innerHTML = noData;
  if (els.chartGrid) els.chartGrid.innerHTML = noData;
  els.topCategoriesList.innerHTML = "";
  const recentEl = document.getElementById("recentTransactionsList");
  if (recentEl) recentEl.innerHTML = noData;
  const aiEl = document.getElementById("aiInsightsList");
  if (aiEl) aiEl.innerHTML = noData;
  const allocEl = document.getElementById("allocationLegend");
  if (allocEl) allocEl.innerHTML = "";
  els.summaryListContainer.innerHTML = noData;
  els.statHighest.textContent = "—";
  els.statLowest.textContent = "—";
  els.insightGrid.innerHTML = noData;
  Object.values(charts).forEach(c => c?.destroy());
  charts = {};
}

// ---------------------------------------------------------------------------
// Stat cards
// ---------------------------------------------------------------------------

function renderStats(m) {
  const ledgerVisible = showLedgerWidgets();

  // Reuse the exact same daily series the charts below already compute from
  // currentExpenses / m.ledgerRange — no new calculations, just the same
  // numbers feeding a sparkline instead of (or alongside) a full chart.
  const dailyExpenseMap = new Map();
  for (const e of currentExpenses) {
    dailyExpenseMap.set(e.date, (dailyExpenseMap.get(e.date) || 0) + e.amount);
  }
  const expenseSeries = [...dailyExpenseMap.keys()].sort().map(d => dailyExpenseMap.get(d));
  const balanceSeries = (m.ledgerRange || []).map(h => h.total || 0);
  const flowObjs = dailyFlowSeries(m.ledgerRange || []);
  const flowSeries = flowObjs.map(f => f.flow);
  const profitSeries = flowObjs.map(f => f.flow - (dailyExpenseMap.get(f.date) || 0));

  // Trend vs previous month — only computed where the underlying data is
  // already loaded (previousExpenses, or this month's own opening balance,
  // which equals last month's closing balance in a continuous ledger).
  // Net Flow / Avg Daily Profit / Cash Available have no previous-month
  // ledger figure loaded client-side, so those cards render without a trend
  // badge rather than faking one.
  const prevMonthKey = shiftedMonthKey(selectedMonth, -1);
  const prevLabel = monthShortLabel(prevMonthKey);
  const prevTotal = previousExpenses.reduce((s, e) => s + (e.amount || 0), 0);
  const currTotal = currentExpenses.reduce((s, e) => s + (e.amount || 0), 0);
  const expenseTrend = prevTotal > 0 ? ((currTotal - prevTotal) / prevTotal) * 100 : null;

  const prevDaysInMonth = daysInMonth(prevMonthKey);
  const prevAvgDaily = prevDaysInMonth ? prevTotal / prevDaysInMonth : 0;
  const avgExpenseTrend = prevAvgDaily > 0 ? ((m.avgDailyExpense - prevAvgDaily) / prevAvgDaily) * 100 : null;

  // Same balance-delta formula as before — now used as the trend badge for
  // the Avg Daily Flow hero card (both reflect the same underlying
  // opening→closing balance movement direction).
  const closingTrend = (ledgerVisible && m.openingBalance)
    ? ((m.closingBalance - m.openingBalance) / Math.abs(m.openingBalance)) * 100
    : null;

  els.statGrid.innerHTML = `
    <div class="kpi-row-primary">
      ${kpiHeroCard(m, expenseSeries, expenseTrend, prevLabel)}
      ${ledgerVisible ? kpiMediumCard(m, flowSeries, closingTrend, prevLabel) : ""}
    </div>
    <div class="kpi-row-compact">
      ${ledgerVisible ? kpiCompactCard({
        label: "Cash Available", value: (m.latestAllocation && m.latestAllocation.cash) || 0, icon: "payments", colorVar: "var(--accent-primary)", series: balanceSeries
      }) : ""}
      ${kpiCompactCard({
        label: "Avg Daily Expense", value: m.avgDailyExpense, icon: "bar_chart_4_bars", colorVar: "var(--accent-warning)",
        series: expenseSeries, trend: avgExpenseTrend, trendGood: "down", prevLabel
      })}
      ${ledgerVisible ? kpiCompactCard({
        label: "Avg Daily Profit", value: m.avgDailyProfit, icon: "trending_up", colorVar: "var(--accent-success)", series: profitSeries
      }) : ""}
      ${ledgerVisible ? kpiCompactCard({
        label: "Net Flow", value: m.monthlyFlow, icon: "swap_horiz", colorVar: "var(--accent-info)", series: flowSeries
      }) : ""}
    </div>
  `;
}

function kpiHeroCard(m, series, trendPct, prevLabel) {
  return `
    <div class="kpi-card kpi-card--hero">
      <div class="kpi-card__top">
        ${kpiCornerBadge(trendPct, "down")}
      </div>
      <span class="kpi-card__label">Monthly Expense</span>
      <span class="kpi-card__value numeric">${formatRupee(m.monthlyExpense)}</span>
      ${kpiCompareLine(trendPct, "down", prevLabel)}
      <div class="kpi-card__foot">
        <span class="kpi-card__foot-label">Daily Average</span>
        <span class="kpi-card__foot-value numeric">${formatRupee(m.avgDailyExpense)} <small>/ day</small></span>
      </div>
      ${buildSparkline(series, cssVar("var(--accent-primary)"))}
    </div>`;
}

function kpiMediumCard(m, series, trendPct, prevLabel) {
  return `
    <div class="kpi-card kpi-card--medium">
      <div class="kpi-card__top">
        ${kpiCornerBadge(trendPct, "up")}
      </div>
      <span class="kpi-card__label">Avg Daily Flow</span>
      <span class="kpi-card__value numeric">${formatRupee(m.avgDailyFlow)} <small style="font-size:var(--fs-caption);font-weight:600">/ day</small></span>
      ${kpiCompareLine(trendPct, "up", prevLabel)}
      <div class="kpi-card__foot">
        <span class="kpi-card__foot-label">Monthly Flow</span>
        <span class="kpi-card__foot-value numeric">${formatRupee(m.monthlyFlow)}</span>
      </div>
      ${buildSparkline(series, cssVar("var(--accent-info)"))}
    </div>`;
}

function kpiCompactCard({ label, value, icon, colorVar, series, trend, trendGood, prevLabel }) {
  const hasTrend = typeof trend === "number" && isFinite(trend);
  return `
    <div class="kpi-card kpi-card--compact">
      <div class="kpi-card__top">
        ${hasTrend ? kpiCornerBadge(trend, trendGood) : ""}
      </div>
      <span class="kpi-card__label">${label}</span>
      <span class="kpi-card__value kpi-card__value--sm numeric">${formatRupee(value)}</span>
      ${hasTrend ? kpiCompareLine(trend, trendGood, prevLabel, true) : ""}
      ${series && series.length > 1 ? buildSparkline(series, cssVar(colorVar)) : ""}
    </div>`;
}

/** Small colored pill + "higher/lower than <month>" caption. goodDirection
 * "up" = higher is favorable (green on up); "down" = higher is unfavorable
 * (red on up), matching how the reference treats expense vs balance cards. */
function kpiCompareLine(pct, goodDirection, prevLabel, small) {
  if (pct === null || !isFinite(pct)) return "";
  const up = pct >= 0;
  const favorable = goodDirection === "up" ? up : !up;
  return `
    <div class="kpi-card__compare${small ? " kpi-card__compare--sm" : ""}">
      <span class="kpi-pill ${favorable ? "kpi-pill--good" : "kpi-pill--bad"}">${up ? "↑" : "↓"} ${Math.abs(pct).toFixed(0)}%</span>
      <span>${up ? "higher" : "lower"} than ${prevLabel}</span>
    </div>`;
}

function kpiCornerBadge(pct, goodDirection) {
  if (pct === null || !isFinite(pct)) {
    return `<span class="kpi-corner-badge kpi-corner-badge--neutral material-symbols-rounded">trending_flat</span>`;
  }
  const up = pct >= 0;
  const favorable = goodDirection === "up" ? up : !up;
  return `<span class="kpi-corner-badge ${favorable ? "kpi-corner-badge--good" : "kpi-corner-badge--bad"} material-symbols-rounded">${up ? "trending_up" : "trending_down"}</span>`;
}

/** Renders a subtle filled-area sparkline as an inline SVG string. */
function buildSparkline(values, color) {
  if (!values || values.length < 2) return "";
  const w = 100, h = 32;
  const padX = 3; // keep the line off the left/right edges of its own box
  const max = Math.max(...values), min = Math.min(...values);
  let range = max - min;
  if (range === 0) range = (Math.abs(max) || 1) * 0.15;
  // Headroom above/below the real min/max so a single higher/lower day
  // doesn't stretch to fill the whole box — keeps day-to-day moves visually
  // proportional instead of exaggerated.
  const pad = range * 0.18;
  const paddedMin = min - pad;
  const paddedRange = range + pad * 2;
  const innerW = w - padX * 2;
  const stepX = innerW / (values.length - 1);
  const pts = values.map((v, i) => [padX + i * stepX, h - ((v - paddedMin) / paddedRange) * h]);
  const linePath = smoothPath(pts);
  const areaPath = `${linePath} L ${pts[pts.length - 1][0].toFixed(2)},${h} L ${pts[0][0].toFixed(2)},${h} Z`;
  const gid = "kpiSpark" + Math.random().toString(36).slice(2, 9);
  return `
    <svg class="kpi-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity="0.55"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient></defs>
      <path d="${areaPath}" fill="url(#${gid})" stroke="none"/>
      <path d="${linePath}" fill="none" stroke="${color}" stroke-width="0.32" stroke-opacity="0.9" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
}

/** Smooth, non-overshooting curve through real data points: each segment is
 * a quadratic Bezier from midpoint to midpoint with the control point at the
 * actual value, so the curve never swings past the true local min/max the
 * way Catmull-Rom splines can — no fake peaks, no manufactured waves. Few
 * points (<=3) render as a plain straight-line path instead of being forced
 * into a curve. */
function smoothPath(pts) {
  if (pts.length <= 3) {
    return pts.map((p, i) => (i === 0 ? "M" : "L") + p[0].toFixed(2) + "," + p[1].toFixed(2)).join(" ");
  }
  let d = `M ${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const curr = pts[i], next = pts[i + 1];
    const midX = (curr[0] + next[0]) / 2, midY = (curr[1] + next[1]) / 2;
    if (i === 0) {
      d += ` L ${midX.toFixed(2)},${midY.toFixed(2)}`;
    } else {
      d += ` Q ${curr[0].toFixed(2)},${curr[1].toFixed(2)} ${midX.toFixed(2)},${midY.toFixed(2)}`;
    }
  }
  const last = pts[pts.length - 1];
  d += ` L ${last[0].toFixed(2)},${last[1].toFixed(2)}`;
  return d;
}

function monthShortLabel(yyyyMm) {
  const [y, mo] = yyyyMm.split("-").map(Number);
  if (!y || !mo) return "";
  return new Date(y, mo - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function daysInMonth(yyyyMm) {
  const [y, mo] = yyyyMm.split("-").map(Number);
  if (!y || !mo) return 30;
  return new Date(y, mo, 0).getDate();
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

async function renderCharts(m) {
  const ledgerVisible = showLedgerWidgets();
  toggleLedgerChartCards(ledgerVisible);

  const dailyExpenseMap = new Map();
  for (const e of currentExpenses) {
    dailyExpenseMap.set(e.date, (dailyExpenseMap.get(e.date) || 0) + e.amount);
  }

  if (!ledgerVisible) return; // skip rendering Ledger-only charts for Wife/All Expenses views

  const flowSeries = dailyFlowSeries(m.ledgerRange);
  drawChart("chartDailyFlow", "line", flowSeries.map(f => shortDate(f.date)), flowSeries.map(f => f.flow), "var(--accent-info)");

  const profitSeries = flowSeries.map(f => ({ date: f.date, profit: f.flow - (dailyExpenseMap.get(f.date) || 0) }));
  drawChart("chartDailyProfit", "line", profitSeries.map(f => shortDate(f.date)), profitSeries.map(f => f.profit), "var(--accent-success)");

const monthHistory = m.ledgerRange;

drawChart(
    "chartLedgerGrowth",
    "line",
    monthHistory.map(h => shortDate(h.id)),
    monthHistory.map(h => h.total || 0),
    "var(--accent-primary)"
);

  drawDoughnut("chartAllocation", m.latestAllocation);
  renderAllocationLegend(m.latestAllocation);
}

/** Total + per-account breakdown under the Wallet Allocation doughnut —
 * derived from the exact same allocation object already charted above, no
 * new fetch or calculation. */
function renderAllocationLegend(allocation) {
  const el = document.getElementById("allocationLegend");
  if (!el) return;
  const a = allocation || { cash: 0, hdfc: 0, ind: 0, wallet: 0 };
  const total = (a.cash || 0) + (a.hdfc || 0) + (a.ind || 0) + (a.wallet || 0);
  const rows = [
    ["Cash", a.cash || 0, "var(--accent-success)"],
    ["HDFC", a.hdfc || 0, "var(--accent-primary)"],
    ["IND", a.ind || 0, "var(--accent-info)"],
    ["Wallet", a.wallet || 0, "var(--accent-warning)"]
  ];
  el.innerHTML = `
    <div class="allocation-legend__total">
      <span class="allocation-legend__total-value numeric">${formatRupee(total)}</span>
      <span class="allocation-legend__total-label">Total</span>
    </div>
    ${rows.map(([label, val, color]) => `
      <div class="allocation-legend__row">
        <span class="allocation-legend__dot" style="background:${cssVar(color)}"></span>
        <span class="allocation-legend__label">${label}</span>
        <span class="allocation-legend__value numeric">${formatRupee(val)}</span>
        <span class="allocation-legend__pct">${total ? Math.round((val / total) * 100) : 0}%</span>
      </div>`).join("")}
  `;
}

/** Shows/hides the Ledger-only chart cards (Daily Flow, Daily Profit, Ledger
 * Growth, Current Allocation) without removing them from the DOM. */
function toggleLedgerChartCards(visible) {
  ["chartDailyFlow", "chartDailyProfit", "chartLedgerGrowth", "chartAllocation"].forEach(id => {
    const canvas = document.getElementById(id);
    const card = canvas ? canvas.closest(".chart-card") : null;
    if (card) card.style.display = visible ? "" : "none";
    if (!visible) { charts[id]?.destroy(); delete charts[id]; }
  });
}

function dailyFlowSeries(ledgerRange) {
  const out = [];
  for (let i = 1; i < ledgerRange.length; i++) {
    out.push({ date: ledgerRange[i].id, flow: (ledgerRange[i].total || 0) - (ledgerRange[i - 1].total || 0) });
  }
  return out;
}

function drawChart(canvasId, type, labels, data, color) {
  const ctx = document.getElementById(canvasId);
  if (!ctx || typeof Chart === "undefined") return;
  charts[canvasId]?.destroy();
  const gridColor = cssVar("var(--color-divider)");
  const tickColor = cssVar("var(--text-muted)");
  const lineColor = cssVar(color);
  const surfaceColor = cssVar("var(--color-surface)");
  const textColor = cssVar("var(--text-primary)");

  // Soft top-to-bottom gradient fill under the line — subtle, never
  // competes with the KPI mini-chart sparklines above it.
  const gradientFill = (context) => {
    const { ctx: c, chartArea } = context.chart;
    if (!chartArea) return "transparent";
    const gradient = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    gradient.addColorStop(0, lineColor + "30");
    gradient.addColorStop(1, lineColor + "00");
    return gradient;
  };

  charts[canvasId] = new Chart(ctx, {
    type,
    data: {
      labels,
      datasets: [{
        data,
        borderColor: lineColor,
        backgroundColor: type === "bar" ? lineColor + "55" : gradientFill,
        borderWidth: 2,
        tension: 0.4,
        fill: type === "line",
        pointRadius: 0,
        pointHoverRadius: 5,
        pointHoverBackgroundColor: surfaceColor,
        pointHoverBorderColor: lineColor,
        pointHoverBorderWidth: 2,
        borderCapStyle: "round",
        borderJoinStyle: "round"
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      layout: { padding: { top: 8 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: true,
          backgroundColor: surfaceColor,
          titleColor: textColor,
          bodyColor: textColor,
          borderColor: gridColor,
          borderWidth: 1,
          cornerRadius: 12,
          padding: 10,
          displayColors: false,
          titleFont: { size: 11, weight: "600" },
          bodyFont: { size: 12, weight: "700" },
          caretSize: 5
        }
      },
      scales: {
        x: {
          border: { display: false },
          grid: { display: false },
          ticks: { color: tickColor, font: { size: 11 }, maxRotation: 0, autoSkipPadding: 16 }
        },
        y: {
          border: { display: false },
          grid: { color: gridColor, drawTicks: false },
          ticks: { color: tickColor, font: { size: 11 }, padding: 8, maxTicksLimit: 5 }
        }
      }
    }
  });
}

function drawDoughnut(canvasId, allocation) {
  const ctx = document.getElementById(canvasId);
  if (!ctx || typeof Chart === "undefined") return;
  charts[canvasId]?.destroy();
  const a = allocation || { cash: 0, hdfc: 0, ind: 0, wallet: 0 };
  charts[canvasId] = new Chart(ctx, {
    type: "doughnut",
    data: {
      labels: ["Cash", "HDFC", "IND", "Wallet"],
      datasets: [{
        data: [a.cash || 0, a.hdfc || 0, a.ind || 0, a.wallet || 0],
        backgroundColor: [cssVar("var(--accent-success)"), cssVar("var(--accent-primary)"), cssVar("var(--accent-info)"), cssVar("var(--accent-warning)")]
      }]
    },
    options: { responsive: true, plugins: { legend: { position: "bottom", labels: { boxWidth: 10, font: { size: 11 }, color: cssVar("var(--text-muted)") } } } }
  });
}

function cssVar(v) {
  if (!v.startsWith("var(")) return v;
  const name = v.slice(4, -1);
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#6C5CE7";
}

// ---------------------------------------------------------------------------
// Top categories
// ---------------------------------------------------------------------------

function renderTopCategories() {
  const grouped = groupByCategory(currentExpenses).slice(0, 6);
  const max = grouped[0]?.total || 1;
  els.topCategoriesList.innerHTML = grouped.map(({ category, total }) => `
    <div class="top-cat-row">
      <span style="width:96px;font-size:var(--fs-caption);font-weight:600">${escapeHtml(category)}</span>
      <div class="top-cat-row__bar-track"><div class="top-cat-row__bar-fill" style="width:${(total / max) * 100}%"></div></div>
      <span class="numeric" style="font-size:var(--fs-caption);font-weight:700;width:64px;text-align:right">${formatRupee(total)}</span>
    </div>
  `).join("") || `<p style="color:var(--text-muted);font-size:var(--fs-caption)">No expenses this month.</p>`;
}

// ---------------------------------------------------------------------------
// Recent transactions (reuses currentExpenses — same data as Expense Summary)
// ---------------------------------------------------------------------------

function renderRecentTransactions() {
  const el = document.getElementById("recentTransactionsList");
  if (!el) return;
  const recent = [...currentExpenses]
    .sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")))
    .slice(0, 5);

  el.innerHTML = recent.map(item => `
    <div class="timeline-item" data-edit-id="${item.id}" style="cursor:pointer">
      <div class="timeline-item__icon">${categoryIcon(item.category)}</div>
      <div class="timeline-item__body">
        <div class="timeline-item__cat">${escapeHtml(item.category)}</div>
        <div class="timeline-item__note">${escapeHtml(item.note || "")}</div>
      </div>
      <div class="timeline-item__meta">
        <div class="timeline-item__amount numeric">${formatRupee(item.amount)}</div>
        <div class="timeline-item__time">${item.time || ""}</div>
      </div>
    </div>
  `).join("") || emptyMsg();

  el.querySelectorAll("[data-edit-id]").forEach(row => {
    row.addEventListener("click", () => openEditPopup(row.dataset.editId));
  });
}

/** Simple category → emoji mapping for the Recent Transactions list icons —
 * display-only, doesn't affect stored category values or any calculation. */
function categoryIcon(category) {
  const key = (category || "").toLowerCase();
  if (key.includes("food") || key.includes("dining")) return "🍔";
  if (key.includes("grocery")) return "🛒";
  if (key.includes("fuel") || key.includes("transport")) return "⛽";
  if (key.includes("rent") || key.includes("home")) return "🏠";
  if (key.includes("bill") || key.includes("utilit")) return "🧾";
  if (key.includes("shop")) return "🛍️";
  if (key.includes("health")) return "💊";
  return "💳";
}

// ---------------------------------------------------------------------------
// Expense summary (Date Wise / Category Wise, search, highest/lowest, edit)
// ---------------------------------------------------------------------------

function wireSummaryToggle() {
  els.toggleDateWise.addEventListener("click", () => setSummaryMode("date"));
  els.toggleCategoryWise.addEventListener("click", () => setSummaryMode("category"));
}
function setSummaryMode(mode) {
  summaryMode = mode;
  els.toggleDateWise.setAttribute("aria-selected", String(mode === "date"));
  els.toggleCategoryWise.setAttribute("aria-selected", String(mode === "category"));
  renderSummary();
}

/** "Ignore Rent/Wifi" — re-derives the display arrays from the already-
 * fetched raw rows and re-runs the normal render pipeline. No new network
 * call, no change to what's stored in Firestore. */
function wireIgnoreFixedToggle() {
  if (!els.ignoreFixedToggle) return;
  els.ignoreFixedToggle.checked = ignoreFixedExpenses;
  els.ignoreFixedToggle.addEventListener("change", async () => {
    ignoreFixedExpenses = els.ignoreFixedToggle.checked;
    localStorage.setItem("financeos_ignoreFixed", ignoreFixedExpenses ? "1" : "0");
    currentExpenses = applyFixedFilter(rawCurrentRows);
    previousExpenses = applyFixedFilter(rawPreviousRows);
    await refreshAfterFilterChange();
  });
}

async function refreshAfterFilterChange() {
  const mySeq = loadSeq; // no new load started — still guards against a month change racing ahead
  const metrics = await computeDashboardMetrics(selectedMonth, currentExpenses);
  if (mySeq !== loadSeq) return;
  const hasData = currentExpenses.length > 0 || metrics.ledgerRange.length > 0;
  if (!hasData) { renderNoDataState(); return; }
  if (els.chartGrid && els.chartGrid.querySelector(".no-data-state")) {
    els.chartGrid.innerHTML = originalChartGridHtml;
  }
  renderStats(metrics);
  renderCharts(metrics);
  renderTopCategories();
  renderRecentTransactions();
  renderSummary();
  renderInsights(metrics, selectedMonth);
}

function wireSearch() {
  els.searchInput.addEventListener("input", renderSummary);
}

function renderSummary() {
  const term = els.searchInput.value.trim().toLowerCase();
  const filtered = term
    ? currentExpenses.filter(e => e.category.toLowerCase().includes(term) || (e.note || "").toLowerCase().includes(term))
    : currentExpenses;

  const { highest, lowest } = highLow(filtered);
  els.statHighest.textContent = highest ? `${formatRupee(highest.amount)} · ${highest.category}` : "—";
  els.statLowest.textContent = lowest ? `${formatRupee(lowest.amount)} · ${lowest.category}` : "—";

  // Decorative background graph for the two cards — reuses the same
  // day-by-day totals already computed for the Date Wise list below,
  // just as a faded full-card backdrop (Apple Stocks / Stripe style).
  // Doesn't affect statHighest/statLowest values above in any way.
  const sparkSeries = groupByDate(filtered).map(g => g.total).reverse();
  const sparkHtml = sparkSeries.length > 1
    ? (color) => buildSparkline(sparkSeries, cssVar(color))
    : () => "";
  if (els.statHighestSpark) els.statHighestSpark.innerHTML = sparkHtml("var(--accent-danger)");
  if (els.statLowestSpark) els.statLowestSpark.innerHTML = sparkHtml("var(--accent-success)");

  if (summaryMode === "date") {
    const groups = groupByDate(filtered);
    els.summaryListContainer.innerHTML = groups.map(g => `
      <div class="timeline-group">
        <div class="timeline-group__date" style="display:flex;justify-content:space-between">
          <span>${g.date}</span><span class="numeric">${formatRupee(g.total)}</span>
        </div>
        ${g.items.map(item => summaryItemHtml(item)).join("")}
      </div>
    `).join("") || emptyMsg();
  } else {
    const groups = groupByCategory(filtered);
    els.summaryListContainer.innerHTML = groups.map(g => `
      <div class="timeline-item">
        <div class="timeline-item__icon" aria-hidden="true">${categoryEmoji(g.category)}</div>
        <div class="timeline-item__body"><div class="timeline-item__cat">${escapeHtml(g.category)}</div></div>
        <div class="timeline-item__meta"><div class="timeline-item__amount numeric">${formatRupee(g.total)}</div></div>
      </div>
    `).join("") || emptyMsg();
  }

  els.summaryListContainer.querySelectorAll("[data-edit-id]").forEach(el => {
    el.addEventListener("click", () => openEditPopup(el.dataset.editId));
  });
}

function summaryItemHtml(item) {
  return `
    <div class="timeline-item" data-edit-id="${item.id}" style="cursor:pointer">
      <div class="timeline-item__icon" aria-hidden="true">${categoryEmoji(item.category)}</div>
      <div class="timeline-item__body">
        <div class="timeline-item__cat">${escapeHtml(item.category)}</div>
        <div class="timeline-item__note">${escapeHtml(item.note || "")}</div>
      </div>
      <div class="timeline-item__meta">
        <div class="timeline-item__amount numeric">${formatRupee(item.amount)}</div>
        <div class="timeline-item__time">${item.time || ""}</div>
      </div>
    </div>
  `;
}

/** Looks up the emoji already defined for this category in categories.js —
 * purely decorative (list-row avatar), falls back to a generic tag icon for
 * custom/unknown categories. */
function categoryEmoji(category) {
  const match = DEFAULT_CATEGORIES.find(c => c.key.toLowerCase() === (category || "").toLowerCase());
  return match ? match.emoji : "🏷";
}

function emptyMsg() {
  return `<p style="color:var(--text-muted);font-size:var(--fs-caption)">No expenses match.</p>`;
}

function renderEmptyState() {
  els.statGrid.innerHTML = `<p style="color:var(--text-muted)">Connect Firebase to see live figures.</p>`;
}

// ---------------------------------------------------------------------------
// Edit expense popup
// ---------------------------------------------------------------------------

function wireEditPopup() {
  els.cancelEditBtn.addEventListener("click", closeEditPopup);
  els.saveEditBtn.addEventListener("click", async () => {
    if (!editingExpenseId) return;
    const amount = parseFloat(els.editAmount.value);
    if (!amount || amount <= 0) { showToast("Enter Amount", "error"); return; }
    els.saveEditBtn.disabled = true;
    try {
      await updateExpense(editingExpenseId, {
        amount,
        category: els.editCategory.value.trim(),
        note: els.editNote.value.trim()
      });
      showToast("Expense Updated", "success");
      closeEditPopup();
    } catch (err) {
      console.error(err);
      showToast("Update failed", "error");
    } finally {
      els.saveEditBtn.disabled = false;
    }
  });
}

function openEditPopup(id) {
  const item = currentExpenses.find(e => e.id === id);
  if (!item) return;
  editingExpenseId = id;
  els.editAmount.value = item.amount;
  els.editCategory.value = item.category;
  els.editNote.value = item.note || "";
  els.editOverlay.classList.add("popupOpen");
}

function closeEditPopup() {
  els.editOverlay.classList.remove("popupOpen");
  editingExpenseId = null;
}

// ---------------------------------------------------------------------------
// AI Insights panel (reuses the same insight fields as Monthly Insights below,
// just phrased as short sentences instead of separate stat cards)
// ---------------------------------------------------------------------------

function renderAiInsightsPanel(c, ledgerVisible) {
  const el = document.getElementById("aiInsightsList");
  if (!el) return;
  if (c.empty) { el.innerHTML = emptyMsg(); return; }

  const items = [];
  if (c.highestCategory) {
    items.push({ icon: "🏷️", text: `Your highest spend this month is ${escapeHtml(c.highestCategory.category)} at ${formatRupee(c.highestCategory.total)}.` });
  }
  items.push({ icon: "🔥", text: `You're averaging ${formatRupee(c.cashBurnRate)} per day in expenses.` });
  if (ledgerVisible && c.savingRate !== null) {
    items.push({
      icon: "💰",
      text: c.savingRate >= 0
        ? `You've kept ${c.savingRate}% of your estimated income this month.`
        : `You're spending beyond your estimated income this month.`
    });
  }
  if (ledgerVisible && c.advice) {
    items.push({ icon: "💡", text: escapeHtml(c.advice) });
  }

  el.innerHTML = items.map(i => `
    <div class="insight-item">
      <div class="insight-item__icon">${i.icon}</div>
      <span class="insight-item__text">${i.text}</span>
    </div>
  `).join("") || emptyMsg();
}

// ---------------------------------------------------------------------------
// Monthly insights
// ---------------------------------------------------------------------------

function renderInsights(metrics, month) {
  const isCurrentMonth = month === currentRealMonth;
  const c = buildInsightCards(currentExpenses, previousExpenses, metrics, month, isCurrentMonth);
  const ledgerVisible = showLedgerWidgets();
  renderAiInsightsPanel(c, ledgerVisible);

  if (c.empty) {
    els.insightGrid.innerHTML = `<div class="no-data-state"><span class="no-data-state__icon">📭</span><span>No Data Available</span></div>`;
    return;
  }

  const scoreClass = c.expenseScore >= 70 ? "good" : c.expenseScore >= 40 ? "moderate" : "bad";

  const cards = [];

  // Expense Score, Saving Rate, Predicted Month End and Spending Advice are
  // all derived from Ledger balances/flow — only meaningful for "My
  // Expenses". Wife/All Expenses views keep the purely expense-based cards.
  if (ledgerVisible) {
    cards.push(`
      <div class="insight-card">
        <span class="insight-card__label">📊 Expense Score</span>
        <span class="insight-card__value">${c.expenseScore}<span style="font-size:var(--fs-caption);font-weight:600">/100</span></span>
        <div class="insight-score-bar"><div class="insight-score-bar__fill insight-score-bar__fill--${scoreClass}" style="width:${c.expenseScore}%"></div></div>
        <span class="insight-card__sub">${c.expenseScoreLabel}</span>
      </div>`);

    cards.push(`
      <div class="insight-card">
        <span class="insight-card__label">💰 Saving Rate</span>
        <span class="insight-card__value">${c.savingRate === null ? "—" : c.savingRate + "%"}</span>
        <span class="insight-card__sub">${c.savingRate === null ? "Not enough data" : (c.savingRate >= 0 ? "of estimated income kept" : "spent beyond income")}</span>
      </div>`);
  }

  cards.push(`
    <div class="insight-card">
      <span class="insight-card__label">🏷️ Highest Category</span>
      <span class="insight-card__value" style="font-size:var(--fs-h3)">${c.highestCategory ? escapeHtml(c.highestCategory.category) : "—"}</span>
      <span class="insight-card__sub">${c.highestCategory ? formatRupee(c.highestCategory.total) + " this month" : "No expenses yet"}</span>
    </div>`);

  if (ledgerVisible) {
    cards.push(`
      <div class="insight-card">
        <span class="insight-card__label">📅 Predicted Month End</span>
        <span class="insight-card__value">${formatRupee(c.projectedClosingBalance)}</span>
        <span class="insight-card__sub">${c.isProjection ? `Est. total spend ${formatRupee(c.projectedExpense)}` : "Actual month-end balance"}</span>
      </div>`);
  }

  cards.push(`
    <div class="insight-card">
      <span class="insight-card__label">🔥 Cash Burn Rate</span>
      <span class="insight-card__value">${formatRupee(c.cashBurnRate)}<span style="font-size:var(--fs-caption);font-weight:600">/day</span></span>
      <span class="insight-card__sub">Average daily expense</span>
    </div>`);

  cards.push(`
    <div class="insight-card insight-card--top5">
      <span class="insight-card__label">🏆 Top 5 Expenses</span>
      ${c.top5.length ? c.top5.map((e, i) => `
        <div class="insight-top5-row">
          <span style="display:flex;align-items:center"><span class="insight-top5-row__rank">${i + 1}</span>${escapeHtml(e.category)}${e.note ? " · " + escapeHtml(e.note) : ""}</span>
          <span class="numeric" style="font-weight:700">${formatRupee(e.amount)}</span>
        </div>`).join("") : `<span class="insight-card__sub">No expenses yet</span>`}
    </div>`);

  if (ledgerVisible) {
    cards.push(`
      <div class="insight-card insight-card--advice">
        <span class="insight-card__label">💡 Spending Advice</span>
        <span style="font-size:var(--fs-body)">${escapeHtml(c.advice)}</span>
      </div>`);
  }

  els.insightGrid.innerHTML = cards.join("");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function todayYyyyMm() { return new Date().toISOString().slice(0, 7); }
function shiftedMonthKey(yyyyMm, delta) {
  const [y, m] = yyyyMm.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function shortDate(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
function formatRupee(n) { return "₹" + Math.round(n || 0).toLocaleString("en-IN"); }
function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}