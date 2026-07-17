# Ledger Page Redesign Plan

## Current State Analysis

### HTML Structure (ledger.html):
1. Header with global visibility and sync buttons
2. Top summary section (Cash, HDFC, IND, Wallet, Total)
3. SECTION 2: Cash & Bank Workspace (merged Cash Counter + Wallet total + Banks + Total)
4. SECTION 3: Update / Cross Check (TO BE REMOVED)
5. SECTION 5: Ledger History
6. Popup overlays for confirmation and details

### CSS (ledger.css):
- Already has Liquid Glass variables defined (--lg-border, --lg-surface, etc.)
- Existing styling for cards, summaries, workspace, accordions

### JavaScript (ledger.js):
- All Firebase logic preserved
- wireUpdateLedger() handles the current inline editing
- Event listeners for all interactions
- Realtime listeners for data

## Redesign Requirements

### Main Page Sections (After Redesign):
1. Top Summary Cards (Cash, HDFC, IND, Wallet, Total) - KEEP
2. Cash Counter (ONLY ₹500, ₹200, ₹100, ₹50 with numeric inputs) - MODIFY
3. Today's Balances (HDFC, IND, Wallet inputs) - MODIFY (merge Wallet here)
4. Live Balance Summary - KEEP (part of workspace?)
5. Wallet Assets (collapsible, below workspace) - MOVE & MODIFY
6. Ledger History (with View, Edit, Delete actions per row) - MODIFY actions

### Modals to Implement:
1. Edit Ledger Modal (premium glass, centered)
   - Title: Edit Ledger
   - Fields: Date (readonly), Cash, HDFC, IND, Wallet, Status, Notes, Live Grand Total
   - Buttons: Cancel, Save Changes, Delete (secondary)
   - Reuse existing saveLedgerEntry(), deleteLedgerEntry() functions

2. View Ledger Modal (read-only premium glass)
   - Show: Cash, HDFC, IND, Wallet, Total, Status, Notes, Created Date, Updated Date

3. Delete Confirmation Modal (premium glass)
   - Buttons: Cancel, Delete

### Specific Changes:
- Remove SECTION 3 (Update / Cross Check) entirely from main page
- Cash Counter: only 4 denominations, direct numeric inputs (no +/-)
- Today's Balances: merge Wallet inputs here
- Wallet Assets: move below workspace, make collapsible (expanded/collapsed state)
- Ledger History rows: replace current actions with View, Edit, Delete buttons
- All editing moved to modals
- Preserve ALL Firebase logic, IDs, listeners, calculations
- Apply Liquid Glass styling throughout with large rounded cards, premium typography, smooth animations

## Functions to Reuse (NO CHANGES NEEDED):
- saveLedgerEntry(draft)
- deleteLedgerEntry(dateStr)
- getLedgerDate(dateStr)
- buildLedgerDraft(dateStr, isHoliday)
- syncLedgerDraft(draftFromFields)
- saveCashCounter(), getCashCounter()
- syncWalletTotalIntoLedger()
- updateWallet()
- listenToWallets(), listenToLedgerHistoryForMonth(), listenToLedgerDate()
- formatRupee(n), todayStr()
- logActivity(), showToast(), confirmDialog(), initDatePicker()
- Global visibility functions
- Wallet manager functions
- Workspace functions (except those tied to removed inline editing)
- History rendering functions
- Summary detail popup functions

## Risks:
1. Accidentally removing Firebase logic instead of just UI
2. Breaking event listeners when removing/rearranging DOM elements
3. Missing IDs that JavaScript queries depend on
4. CSS specificity issues with new Liquid Glass design
5. Modal positioning/z-index problems
6. Cash Counter calculation errors after denomination reduction
7. State management issues when moving workflow to modals

## Implementation Approach:
1. First, modify ledger.html to remove Update/Cross Check section and restructure main content
2. Add modal containers to HTML (hidden by default)
3. Enhance ledger.css with Liquid Glass modal styles and refined card styling
4. Modify ledger.js to:
   - Remove wiring for inline Update/Cross Check section
   - Add event listeners for Edit/View/Delete buttons in history rows
   - Implement modal open/close logic
   - Reuse existing save/delete functions for modal operations
   - Update Cash Counter denomination array
   - Ensure Wallet Assets collapsibility
   - Preserve all existing Firebase calls and calculations