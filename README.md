# My Finance — Build Status

## What's actually done (Phase 1 + 2)

- Folder structure per spec (`/css /js /components /pages /firebase /utils /assets`)
- Full neumorphic design token system (`css/variables.css`) — light theme canonical, dark + glass theme variables scaffolded but not fully skinned across every component yet
- Reusable component CSS: cards, buttons, chips, amount hero ("pressed dial"), toast, popup sheet, timeline, bottom nav
- Firebase skeleton: config, Auth (email/password mapped to "User ID"), Firestore data layer
- **Login page** — Admin / Wife, role read from `users/{uid}` Firestore doc, session persists until logout
- **Expense Entry page** (full priority page from your spec):
  - Large amount hero, numeric-only input
  - Category chips, most-used-first sort, default 20 categories, custom categories preserved verbatim
  - Date picker (defaults to today), optional notes
  - Time is auto-generated server-side on save — no time input field
  - Sticky bottom Save button with spinner state
  - Today / Month / Last-expense stats, realtime via Firestore listeners
  - Recent expenses timeline, grouped by date, with delete (Admin only)
  - Wife-mode restriction: only Expense Entry + today's stats + today's recent list, no edit/delete
  - Toast queue system, validation on Amount/Category/Date

## What's NOT done yet — don't assume otherwise

- **Firebase project is a placeholder.** Nothing persists until you create a real project and paste credentials into `js/firebase/config.js`, and create two `users/{uid}` docs with `role: "admin"` / `role: "wife"`.
- **No Firestore security rules written.** Right now this is a functional blocker for a real deploy — anyone with your config could read/write your data. I'll write these in the next phase alongside Ledger, since rules need to know the full data model.
- Swipe-to-delete on mobile is not built — delete is currently a tap-and-confirm button. Real swipe gestures need a dedicated pass; I didn't fake it with a half-working touch handler.
- Edit expense flow is not built (only delete). Coming with the Ledger phase since it shares the popup-sheet pattern.
- No Ledger, Dashboard, Planning, or Settings pages yet — that's Phases 3-6, as scoped earlier in this conversation.
- No Excel import/export, no offline conflict handling beyond Firestore's default cache, no charts.

## Setup to actually run this

1. Create a Firebase project → enable Email/Password Auth + Cloud Firestore.
2. Replace the placeholder values in `js/firebase/config.js`.
3. In Firebase Auth, manually create two users, e.g. `admin@financeos.local` / `wife@financeos.local`.
4. In Firestore, create `users/{uid}` docs matching those two accounts: `{ role: "admin", name: "..." }` and `{ role: "wife", name: "..." }`.
5. Serve the folder with any static server (`npx serve .` or Firebase Hosting) — ES modules need `http(s)://`, not `file://`.

## Phase 3 — done

- **Firestore security rules** (`firebase/firestore.rules`) — role-based, default-deny. Wife can create expenses only, never edit/delete/read other collections. This was a real blocker before; deploy it with `firebase deploy --only firestore:rules`, don't skip it.
- **Ledger page**: summary bar (Cash/HDFC/IND/Total), realtime ledger history table
- **Cash Counter**: denomination steppers ₹500 down to ₹1, live subtotal/total, Save writes to `cashCounter/{date}` and auto-merges into that date's ledger `cash` field, Reset clears
- **Wallet Manager**: 5 wallets, editable name + amount, realtime listener, "Wallet Updated" toast, last-edited wallet shown
- **Update Ledger**: collapsed by default, date picker, automatic Sunday holiday detection with manual override toggle, Load Ledger (loads existing entry or builds a draft using the holiday formula: `Today's Cash = Previous Cash − Holiday Expenses`, HDFC/IND/Wallet carried over), Sync button pulls live Wallet total + Cash Counter total into the draft, Save triggers an "Update Existing?" confirm popup if a ledger entry already exists for that date

### Known assumption worth flagging
"Holiday Expenses" in the formula is calculated as the sum of **all** expense amounts logged that day — the data model has no payment-method field (cash vs. card) to isolate cash-only spend. If your original sheet tracked that distinction, tell me and I'll add a `paymentMethod` field to expenses and adjust the formula. Right now it will overstate the cash deduction on any holiday where a card expense was logged.

## Phase 4 — done

- **Dashboard page**: sticky month selector (prev/next/today), 9 stat cards, 5 charts (Chart.js via CDN — Daily Expense, Daily Flow, Daily Profit, Ledger Growth, Current Allocation doughnut), Top Categories bars
- **Expandable Expense Summary**: Date Wise / Category Wise toggle, search, Highest/Lowest Spend, click any line item to edit (popup, writes through `updateExpense`)
- **Monthly Insights**: category % change vs previous month, most-frequent note, highest growing/reduced category — all computed live, nothing hardcoded

### Formulas I had to define myself — the spec didn't specify these, verify them against how you actually think about your finances
```
Opening Balance  = last ledger total before the month starts
Closing Balance  = last ledger total on/before month end
Monthly Flow     = Closing Balance − Opening Balance
Daily Flow       = Monthly Flow ÷ days with a ledger entry that month
Daily Profit     = Daily Flow − Average Daily Expense
```
If "Flow" and "Profit" meant something more specific to you in the old sheet (e.g. business revenue tracked separately from ledger totals), these numbers will be wrong. Say so and I'll rebuild them against the real definition instead of guessing again.

## Next phase

Planning (calendar with expense overlay + future planning: Mandatory/Optional/Savings/Reminder). Continuing automatically.
