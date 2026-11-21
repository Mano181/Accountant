# Accountant — UX Research & Design Plan

**Date:** 2026-11-05
**Scope:** GST billing + inventory + accounting + POS for Indian SMBs (electrical retail focus)
**Stack:** Next.js 15 + Tailwind 4 + Prisma + PostgreSQL

---

## 1. Executive Summary

The Accountant app has a solid functional core — GST invoicing, inventory, POS, payments, receivables/payables, P&L, balance sheet, and GSTR-3B — all working end-to-end. The UI uses a clean, consistent design system with good color tokens and component primitives.

However, the UX has significant gaps that would hurt daily power users and create accounting-safety risks:

1. **No confirmation dialogs on any destructive action** — invoices, expenses, loans, and parties can be deleted with a single click, no undo
2. **No keyboard shortcuts or command palette** — critical for billing counters where speed = revenue
3. **Mobile navigation is incomplete** — 13 of 19 nav items are inaccessible on mobile
4. **No loading states** — server-rendered pages with no Suspense boundaries leave users without feedback on slow connections
5. **Inconsistent empty states and error patterns** across pages
6. **No column sorting, bulk actions, or configurable tables** — limiting for users with hundreds of records
7. **POS lacks customer attachment and inter-state support** — limiting for B2B counter sales

Fixing these in three phases — safety-critical first, then power-user speed, then polish — would bring the product to competitive parity with Zoho Books while keeping the simplicity advantage over Tally/Marg.

---

## 2. Research Findings & Competitor Comparison

### 2A. Competitor Matrix

| Capability | Vyapar | Zoho Books | Tally Prime | Marg ERP | Odoo | Square/Lightspeed | **Accountant (current)** |
|---|---|---|---|---|---|---|---|
| GST invoicing | ✓ Auto-split | ✓ + IRN + e-way | ✓ Full compliance | ✓ Pharma-specific | ✓ Via module | N/A (not India) | ✓ CGST/SGST/IGST |
| E-invoicing (IRN) | ✗ | ✓ GSP-integrated | ✓ Built-in | ✓ | Via module | N/A | ✗ (JSON export only) |
| GSTR filing | Export only | ✓ Direct via GSP | ✓ Direct | ✓ | Via module | N/A | Export (3B report) |
| POS | Basic | Separate product | Secondary (F8) | ✓ Touch POS | ✓ Best-in-class | ✓ Benchmark | ✓ Basic (new) |
| Keyboard shortcuts | ✗ | Cmd+K search | 241 shortcuts | F-key based | Limited | Cmd+F, Alt-keys | ✗ None |
| Offline mode | ✓ | ✗ | ✓ | ✓ | ✓ (POS) | ✓ | ✗ |
| Mobile | Android-only | ✓ Responsive | ✗ Companion only | ✗ | ✓ Responsive | ✓ Native | Partial (6/19 nav) |
| Bulk actions | Limited | ✓ Multi-select | ✓ Voucher bulk | Limited | ✓ | ✓ | ✗ None |
| WhatsApp share | ✓ Built-in | Via automation | ✗ | ✗ | Via module | ✗ | ✗ |
| Party balance on select | ✓ | ✓ | ✓ Voucher context | ✓ | ✓ | N/A | ✗ |
| Confirmation dialogs | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ None |

### 2B. Key Competitive Insights

**What to copy:**
- **Vyapar:** WhatsApp share on invoice, auto-party creation inline, quick-access bar for top actions
- **Zoho Books:** Global search (Cmd+K), configurable dashboard widgets, GSTR filing status badges on invoices, bulk table actions, contextual help tooltips
- **Tally Prime:** Keyboard-first navigation with discoverable shortcuts, drill-down from any report figure to source vouchers, context-sensitive shortcut bar at screen bottom
- **Lightspeed:** Alt-key shortcuts shown in tooltips, park/recall sale (F5/F3), end-of-day reconciliation screen
- **Square:** Cart always visible during item selection, minimal time-to-first-transaction

**What to avoid:**
- **Vyapar:** Data loss on updates, crash-prone under load — stability over features
- **Zoho:** Module-siloed navigation, feature burial requiring many clicks
- **Tally:** Grey-on-grey hierarchy, requiring accounting knowledge for basic tasks
- **Marg:** Excessive Enter keypresses, inconsistent local-dealer support model
- **Odoo:** Implementation complexity, requiring developers for POS customization

### 2C. Indian GST UX Requirements

| Requirement | UX Impact | Current State |
|---|---|---|
| HSN codes mandatory (4-6 digits) | Needs validated dropdown, not free text | Free text input ✗ |
| E-invoicing (IRN) for B2B > ₹5Cr | Async push-to-IRP flow with status | JSON export only ✗ |
| GSTR-1 filing status tracking | Badge per invoice (Filed/Pending/Mismatch) | Not tracked ✗ |
| E-way bill for goods > ₹50K | Optional step post-invoice save | Not implemented ✗ |
| Place of supply determines tax type | Auto-detect from party state vs business state | ✓ Working |
| Credit/debit note linkage | Must reference original invoice | ✓ Working |

*Sources: GST Portal (einvoice6.gst.gov.in), taxgarden.in, zetran.com — see research appendix*

---

## 3. Current UI Audit

### 3A. Critical Issues

| # | Issue | Severity | Evidence | Fix |
|---|---|---|---|---|
| 1 | **No confirmation on destructive actions** — delete invoice, expense, loan, party all fire a single-click form submit with no dialog | Critical | Every `[id]/page.tsx` detail page; expenses list has inline delete | Add `<ConfirmDialog>` component; wrap all delete/cancel actions; require typed confirmation for irreversible financial actions (e.g., "type CANCEL to confirm") |
| 2 | **Expense delete in list has no guard** — a mis-click deletes a financial record from the table row | Critical | `/expenses` page, delete button in table row | Move delete to detail page only, or add confirmation |
| 3 | **No audit trail for deletions** — cancelled/deleted records vanish from the database | Critical | All delete actions use Prisma `delete()` | Soft-delete pattern: add `cancelledAt` timestamp, filter from lists, keep for audit. "Cancel" not "Delete" for posted documents |

### 3B. High Issues

| # | Issue | Severity | Evidence | Fix |
|---|---|---|---|---|
| 4 | **Mobile nav shows only 6 of 19 items** — Items, Expenses, Payments, Estimates, Credit/Debit Notes, Loans, Reports, Settings are unreachable on mobile without typing URLs | High | `app-shell.tsx` line 138: `NAV_ITEMS.slice(0, 6)` | Add a "More" tab in mobile bottom nav that opens a full-screen menu overlay |
| 5 | **No loading states on any page** — no Suspense boundaries, no skeletons, no spinners for server-rendered data fetches | High | All `page.tsx` files are `async` server components with no `loading.tsx` fallbacks | Add `loading.tsx` files per route group with skeleton components |
| 6 | **HSN code is free text** — GST Phase III (Jan 2025) requires validated HSN from the government master list | High | `item-form.tsx` line 53: plain `<Input>` for HSN | Build HSN search-select component backed by HSN master data |
| 7 | **No global search or command palette** — finding a specific invoice, party, or item requires navigating to the correct list page first | High | No `Cmd+K` handler anywhere | Add command palette: search across invoices, parties, items, purchases; navigate to any page |

### 3C. Medium Issues

| # | Issue | Severity | Evidence | Fix |
|---|---|---|---|---|
| 8 | **No keyboard shortcuts** — billing counter speed is gated by mouse navigation | Medium | No keyboard event handlers outside POS | Add shortcut layer: `Ctrl+N` (new invoice), `Ctrl+K` (search), `Ctrl+P` (print); show shortcuts in tooltips |
| 9 | **"Convert to Invoice" missing on estimates** — estimate list description mentions it but action doesn't exist on detail page | Medium | `/estimates/[id]` — no convert button | Add "Convert to Invoice" action that pre-fills invoice form from estimate data |
| 10 | **No column sorting on any table** — users with hundreds of records can't sort by amount, date, status | Medium | All list pages use fixed `orderBy` | Add sortable column headers with URL-based sort params |
| 11 | **No bulk actions** — can't mark multiple invoices as paid, can't bulk-print, can't bulk-email | Medium | No checkboxes in any table | Add row selection + bulk action bar (Mark paid, Print, Export) |
| 12 | **POS is walk-in only** — no customer attachment means no B2B counter sales, no inter-state POS | Medium | `pos-terminal.tsx` — customer panel exists but is display-only | Enable customer search and selection in POS; recalculate IGST when inter-state |
| 13 | **Invoice item search lacks keyboard navigation** — POS search has ↑/↓/Enter but `ItemSearchInput` (used in invoice/purchase forms) is mouse-only | Medium | `item-search-input.tsx` vs `pos-item-search.tsx` | Port keyboard navigation from POS search to ItemSearchInput |
| 14 | **Dashboard stat cards not clickable** — "Total receivable ₹X" doesn't link to /receivables | Medium | `/dashboard/page.tsx` — stat values are plain `<div>`s | Wrap stat cards in `<Link>` to relevant list page |
| 15 | **Receivables/Payables have no search** — must scroll to find a specific customer/supplier | Medium | `/receivables/page.tsx`, `/payables/page.tsx` — no SearchBar | Add SearchBar component |
| 16 | **Party outstanding balance not shown during invoice creation** — user must check receivables separately | Medium | `invoice-form.tsx` — party select shows name only | Show outstanding balance next to party name in select dropdown |

### 3D. Low Issues

| # | Issue | Severity | Evidence | Fix |
|---|---|---|---|---|
| 17 | **Inconsistent empty states** — some pages use `EmptyState` component, others use plain `<p>` tags | Low | Payments In/Out, item stock movement, dashboard low-stock use `<p>`; others use `EmptyState` | Standardize all empty states to use `EmptyState` component |
| 18 | **EmptyState missing CTA on some lists** — Invoices, Estimates, Credit Notes, Loans empty states have no action button | Low | List pages for these entities | Add "Create first X" CTA to all EmptyState instances |
| 19 | **P&L "To (exclusive)" label** — technically correct but confusing for non-accountants | Low | `/reports/pl` date picker | Change to "End date" with helper text "(transactions before this date)" |
| 20 | **Tax type display inconsistent** — "Non-GST" gets a badge but "IGST" and "CGST+SGST" are plain text | Low | `/invoices` list page | Badge all tax types consistently |
| 21 | **Loans list has no search or pagination** | Low | `/loans/page.tsx` — no SearchBar, no PaginationBar | Add when loan count justifies it |
| 22 | **No toast notifications** — success feedback is inline text that may not be visible if the user scrolls | Low | All form actions | Add toast system for transient success/error messages |

---

## 4. Personas, Task Flows & Friction Analysis

### 4A. Personas

| Persona | Role | Daily Tasks | Tech Comfort | Key Need |
|---|---|---|---|---|
| **Raju** (Owner) | Electrical shop owner, 1-2 staff | Check dashboard, approve expenses, review P&L, handle disputes | Medium — uses phone + desktop | Bird's-eye view; nothing falls through cracks |
| **Priya** (Billing Clerk) | Counter billing, 50-100 invoices/day | Create invoices, record payments, POS sales | High for billing; keyboard-first | Speed — every extra click costs time |
| **Suresh** (Accountant/CA) | Monthly/quarterly visits | GSTR-3B filing, P&L, balance sheet, receivables reconciliation | High — knows Tally | Accuracy; drill-down from reports to vouchers |
| **New Staff** | Just joined, learning the system | All of above, but slowly | Low — needs guidance | Discoverability; no hidden features; helpful error messages |

### 4B. Top Task Flows — Current State

| Task | Steps | Clicks | Friction Points |
|---|---|---|---|
| **Create GST invoice** | Dashboard → New invoice → Select party → Add lines → Review totals → Save | 8-12 clicks + typing | Item search is mouse-only; no party balance shown; no keyboard flow |
| **Quick POS sale (3 items, cash)** | POS → Search item 1 → Add → Search item 2 → Add → Search item 3 → Add → Proceed → Enter cash → Complete | 10-12 actions | Good keyboard flow; no barcode shortcut; no park/recall |
| **Record payment received** | Payments In → Record payment → Select party → Wait for invoices to load → Check allocation boxes → Enter amount → Save | 7-9 clicks | Async invoice load has no skeleton; allocation UX is functional but dense |
| **Add purchase bill** | Purchases → New purchase → Fill supplier + lines → Save | 8-12 clicks + typing | Same item-search friction as invoices |
| **Stock adjustment** | Items → Find item → Click → Scroll to stock section → Enter counted qty → Submit | 5-6 clicks | Must know which item to adjust; no bulk stock-take flow |
| **View P&L** | Reports → (already on P&L page) → Adjust dates → Apply | 3-4 clicks | "To (exclusive)" label; no drill-down to vouchers |
| **GSTR-3B check** | Reports → GSTR-3B link → Pick month → Apply | 3-4 clicks | Clean; works well |
| **Reconcile customer ledger** | Receivables → Find customer (no search) → Click → Review transactions | 3-4 clicks | No search on receivables; ledger is read-only (no inline corrections) |
| **First-time onboarding** | Sign up → Create business → Land on empty dashboard | 3 steps | Good — minimal friction; but empty dashboard gives no guidance on next steps |

### 4C. Error-Prone Moments & Safeguards Needed

| Moment | Risk | Current Safeguard | Needed Safeguard |
|---|---|---|---|
| Deleting an invoice | Loses financial record | Button disabled if payments exist; otherwise one-click delete | Confirmation dialog; soft-delete with audit trail |
| Deleting an expense | Loses P&L data | None — one-click from list row | Move to detail page; add confirmation |
| Wrong place of supply | IGST vs CGST/SGST miscalculation | Auto-detected from party state | Highlight when tax type changes; show warning on override |
| Duplicate invoice number | Accounting confusion | DB unique constraint (fails after submit) | Client-side check before submit; show next available number |
| Recording payment to wrong party | Misallocated funds | None | Show party's recent invoices and balance before confirming |
| Stock going negative | Inventory mismatch | Atomic guard in DB (allows sale, fails if stock < qty) | Show stock warning in cart before checkout; configurable block vs warn |
| Editing posted invoice | Breaks filed GST returns | No guard | Lock editing after GST filing period; warn with "This invoice may have been filed in GSTR-1" |
| Wrong financial year dates in reports | Misleading P&L/BS | Manual date entry | Auto-detect Indian FY (Apr-Mar); offer FY presets |

---

## 5. Information Architecture & Navigation

### 5A. Proposed Sitemap

```
/ (redirect → /dashboard)
├── /dashboard                    — KPI cards (clickable), recent activity, low stock, quick actions
├── /pos                          — Full-screen POS terminal (separate layout)
│
├── SALES
│   ├── /invoices                 — List, search, filter, bulk actions
│   │   ├── /new                  — Create invoice
│   │   └── /[id]                 — Detail, edit, payments, cancel, PDF, e-invoice
│   ├── /estimates                — List → detail → convert to invoice
│   ├── /credit-notes             — List → detail
│   └── /payments                 — Payments received list → record new
│
├── PURCHASES
│   ├── /purchases                — List → detail → edit → payments
│   ├── /debit-notes              — List → detail
│   └── /payment-outs             — Payments made list → record new
│
├── MASTER DATA
│   ├── /parties                  — Customers + suppliers; unified list with type filter
│   └── /items                    — Product catalog with stock levels
│
├── MONEY
│   ├── /receivables              — Who owes you; drill to customer ledger
│   ├── /payables                 — Who you owe; drill to supplier ledger
│   ├── /expenses                 — Operating expenses
│   └── /loans                    — Loan tracking
│
├── REPORTS
│   ├── /reports/pl               — Profit & Loss
│   ├── /reports/balance-sheet    — Balance Sheet
│   └── /reports/gstr3b           — GSTR-3B summary
│
└── /settings
    └── /settings/business        — Business profile, numbering, preferences
```

### 5B. Navigation Model

**Desktop sidebar:** Group nav items under section headers (Sales, Purchases, Master Data, Money, Reports, Settings). Current flat 19-item list is too long to scan.

**Mobile bottom nav:** 5 tabs — Dashboard, POS, Sales (expandable), Money (expandable), More (full menu overlay).

**Command palette (Cmd+K):** Search across entities (invoices, parties, items) + navigate to any page. Top priority addition.

**Keyboard shortcuts:** Display in a floating cheat sheet (press `?` to toggle). Critical shortcuts:

| Action | Shortcut |
|---|---|
| Command palette | `Cmd+K` / `Ctrl+K` |
| New invoice | `Ctrl+Shift+I` |
| New POS sale | `Ctrl+Shift+P` |
| Search current list | `/` (focuses search bar) |
| Save form | `Ctrl+S` |
| Print | `Ctrl+P` |
| Show shortcuts | `?` |

**Recent items:** Track last 10 viewed invoices/parties/items in localStorage; show in command palette as "Recent" section.

---

## 6. Wireframes for Key Screens

### 6A. Dashboard (Redesigned)

```
┌──────────────────────────────────────────────────────────────────────┐
│  Accountant              [Cmd+K: Search...]          Business ▾  ⎋  │
├────────┬─────────────────────────────────────────────────────────────┤
│        │                                                             │
│ SALES  │  ┌─ Quick Actions ──────────────────────────────────────┐  │
│ ▸ Inv  │  │  [+ Invoice]  [+ POS Sale]  [+ Payment]  [+ Expense]│  │
│ ▸ Est  │  └──────────────────────────────────────────────────────┘  │
│ ▸ CN   │                                                             │
│ ▸ Pay  │  ┌── This Month ───┐  ┌── Outstanding ──┐  ┌── Stock ──┐  │
│        │  │  Sales  ₹4.2L   │→ │  Receivable ₹1L │→ │  Value ₹8L│  │
│ PURCH  │  │  12 invoices    │  │  Payable   ₹60K │→ │  142 items│  │
│ ▸ Pur  │  │  Expenses ₹45K  │  │  Loans     ₹2L  │→ │  3 low ⚠  │→ │
│ ▸ DN   │  └─────────────────┘  └─────────────────┘  └───────────┘  │
│ ▸ PO   │  ↑ Cards are clickable links to respective pages           │
│        │                                                             │
│ DATA   │  ┌── Recent Invoices ──────────────────────────────────┐  │
│ ▸ Par  │  │  #INV-047  Raju Electricals   ₹12,400  PAID    ✓   │  │
│ ▸ Itm  │  │  #INV-046  Walk-in            ₹2,100   PAID    ✓   │  │
│        │  │  #INV-045  Metro Traders       ₹45,000  PARTIAL ◐   │  │
│ MONEY  │  │  #INV-044  Sharma & Sons      ₹8,200   UNPAID  ○   │  │
│ ▸ Rec  │  │  [View all invoices →]                               │  │
│ ▸ Pay  │  └──────────────────────────────────────────────────────┘  │
│ ▸ Exp  │                                                             │
│ ▸ Loa  │  ┌── Low Stock ⚠ ─────────────────────────────────────┐  │
│        │  │  Havells 1200mm Fan    Stock: 2  (threshold: 5)     │  │
│ REPORT │  │  Anchor 6A Switch      Stock: 8  (threshold: 10)    │  │
│ ▸ P&L  │  │  [View all items →]                                  │  │
│ ▸ BS   │  └──────────────────────────────────────────────────────┘  │
│ ▸ GST  │                                                             │
│        │                                                             │
│ ⚙ Set  │                                                             │
└────────┴─────────────────────────────────────────────────────────────┘
```

Key changes: Grouped sidebar sections, clickable stat cards, quick action bar, "View all →" links.

### 6B. Invoice List (Enhanced)

```
┌──────────────────────────────────────────────────────────────────────┐
│  Invoices                          [↓ Export]  [+ New Invoice]       │
│  142 invoices · ₹18.4L total                                        │
├──────────────────────────────────────────────────────────────────────┤
│  🔍 Search by number, customer...    Status: [All ▾]  Tax: [All ▾]  │
├──────────────────────────────────────────────────────────────────────┤
│  ☐  Number ↕   Date ↕    Customer ↕     Total ↕    Due ↕   Status  │
│  ─────────────────────────────────────────────────────────────────── │
│  ☐  INV-047    03 Nov    Raju Elec.     ₹12,400       —    PAID ✓  │
│  ☐  INV-046    03 Nov    Walk-in         ₹2,100       —    PAID ✓  │
│  ☐  INV-045    02 Nov    Metro Traders  ₹45,000  ₹22,500  PARTIAL  │
│  ☐  INV-044    01 Nov    Sharma & Sons   ₹8,200   ₹8,200  UNPAID  │
│  ─────────────────────────────────────────────────────────────────── │
│  ☐ Select all (4)              [Bulk: Mark Paid | Print | Export]    │
├──────────────────────────────────────────────────────────────────────┤
│  Showing 1–50 of 142                              [← Prev] [Next →] │
└──────────────────────────────────────────────────────────────────────┘
```

Key additions: Sortable columns (↕), checkboxes for bulk actions, export button, tax type filter.

### 6C. POS Terminal (Enhanced)

```
┌──────────────────────────────────────────────────────────────────────┐
│  ← Back              Raju Electricals · POS                     [?] │
├────────────────────────────────┬─────────────────────────────────────┤
│                                │                                     │
│  🔍 Search items / scan...     │  Cart (3 items)                    │
│  ┌──────────────────────────┐ │  ───────────────────────────────── │
│  │ Havells Fan 1200mm       │ │  Havells Fan 1200mm                │
│  │ HSN 8414 · ₹1,450 · 18% │ │  [-] 2 [+]  × ₹1,450    ₹2,900  │
│  │ In stock: 12             │ │                                     │
│  ├──────────────────────────┤ │  Anchor 6A Switch Box              │
│  │ Havells Fan 900mm        │ │  [-] 5 [+]  × ₹45         ₹225   │
│  │ HSN 8414 · ₹1,100 · 18% │ │                                     │
│  │ In stock: 8              │ │  Polycab 1.5mm Wire 90m           │
│  └──────────────────────────┘ │  [-] 1 [+]  × ₹2,200    ₹2,200  │
│                                │  ───────────────────────────────── │
│  👤 Walk-in (intra-state)     │  Subtotal             ₹5,325.00   │
│  [+ Attach customer]          │  CGST 9%                ₹479.25   │
│                                │  SGST 9%                ₹479.25   │
│  ┌ Shortcuts ──────────────┐ │  Round off                 -₹0.50  │
│  │ F1 Search  F5 Park      │ │  ─────────────────────────────────  │
│  │ F3 Recall  F7 Payment   │ │  TOTAL                 ₹6,283.00   │
│  │ Esc Back   Enter Add    │ │                                     │
│  └─────────────────────────┘ │  [Proceed to Payment → F7]          │
│                                │                                     │
├────────────────────────────────┴─────────────────────────────────────┤
│  Shortcut bar shown at bottom; toggleable with [?]                   │
└──────────────────────────────────────────────────────────────────────┘
```

Key additions: Customer attachment, keyboard shortcut reference panel, park/recall hints.

### 6D. Confirmation Dialog Pattern

```
┌──────────────────────────────────────────┐
│  ⚠ Cancel Invoice #INV-047?             │
│                                          │
│  This will:                              │
│  • Mark the invoice as cancelled         │
│  • Reverse ₹12,400 from receivables     │
│  • Restore stock for 3 line items        │
│                                          │
│  This action cannot be undone.           │
│  Payments must be removed first.         │
│                                          │
│          [Keep Invoice]  [Cancel Invoice] │
└──────────────────────────────────────────┘
```

Key pattern: Show impact of the action (ledger + stock), state prerequisites, primary action is non-destructive ("Keep").

### 6E. Command Palette

```
┌──────────────────────────────────────────┐
│  🔍 Search invoices, parties, items...   │
│  ─────────────────────────────────────── │
│  RECENT                                  │
│  📄 INV-047 — Raju Electricals          │
│  👤 Metro Traders                        │
│  📦 Havells Fan 1200mm                   │
│                                          │
│  ACTIONS                                 │
│  + New Invoice           Ctrl+Shift+I    │
│  + New POS Sale          Ctrl+Shift+P    │
│  + Record Payment                        │
│  ─────────────────────────────────────── │
│  PAGES                                   │
│  📊 Dashboard                            │
│  📋 Invoices                             │
│  👥 Parties                              │
│  ⚙ Settings                             │
└──────────────────────────────────────────┘
```

---

## 7. Design System Specification

### 7A. Current Tokens (Keep)

The existing token system is well-designed. No changes needed to the core palette:

| Token | Hex | Role |
|---|---|---|
| `canvas` | `#f6f7f9` | Page bg, hover |
| `surface` | `#ffffff` | Cards, inputs |
| `ink` | `#16181d` | Primary text |
| `muted` | `#646b7a` | Secondary text |
| `line` | `#e3e6ec` | Borders |
| `brand` | `#1f5fd0` | Primary action |
| `brand-dark` | `#17489e` | Brand hover |
| `brand-tint` | `#eef3fd` | Active bg |
| `positive` | `#157a4a` | Success/profit |
| `warning` | `#8a5a00` | Warning |
| `danger` | `#b3261e` | Error/destructive |

### 7B. New Tokens Needed

| Token | Value | Purpose |
|---|---|---|
| `--color-surface-hover` | `#f9fafb` | Subtle hover on surface elements |
| `--radius-sm` | `0.375rem` | Small radius (buttons, inputs) |
| `--radius-md` | `0.5rem` | Medium radius (cards, dialogs) |
| `--radius-lg` | `0.75rem` | Large radius (modals) |
| `--shadow-dialog` | `0 10px 25px -5px rgba(0,0,0,0.15)` | Dialog elevation |

### 7C. New Components Needed

| Component | Purpose | Priority |
|---|---|---|
| `ConfirmDialog` | Modal confirmation for destructive actions | Critical |
| `Toast` / `Sonner` | Transient success/error notifications | High |
| `CommandPalette` | Global search + navigation (Cmd+K) | High |
| `Skeleton` | Loading placeholders for pages | High |
| `SortableHeader` | Table column header with sort indicator + click handler | Medium |
| `Checkbox` | Table row selection for bulk actions | Medium |
| `BulkActionBar` | Floating bar when rows are selected | Medium |
| `HSNSelect` | Searchable HSN code picker with validation | High |
| `ShortcutHint` | Small `<kbd>` badge showing keyboard shortcut | Medium |
| `SectionHeader` | Sidebar nav group label | Low |

### 7D. Typography Scale (Current — Keep)

The Geist Sans + Geist Mono pairing is excellent for a data-dense financial app. The `.numeric` class with `tabular-nums` is correct for monetary columns.

### 7E. Density

Current density is appropriate — `text-sm` base with `text-xs` for table headers and helper text. No changes needed. Consider adding a user preference toggle (comfortable/compact) as a future enhancement for power users who want more data on screen.

### 7F. Accessibility Checklist

| Requirement | Current State | Action |
|---|---|---|
| Color contrast 4.5:1 | `muted` (#646b7a) on `surface` (#ffffff) = 4.7:1 ✓ | Pass |
| Focus indicators | `outline-brand` with offset ✓ | Pass |
| Form labels | All inputs have `<Field>` with `htmlFor` ✓ | Pass |
| Error identification | `role="alert"` on FormError and field errors ✓ | Pass |
| Keyboard operability | Partial — forms work, but no shortcuts, no table keyboard nav | Add shortcuts layer |
| Target size 24×24px | Table action links may be too small on mobile | Audit touch targets |
| Status messages via ARIA | No `aria-live` regions for success/status | Add to toast system |
| Focus not obscured | Sticky header (h-14) could cover focused inputs on scroll | Test and fix with `scroll-margin-top` |

---

## 8. Accounting-Safety & Error-Prevention Patterns

### 8A. Document Lifecycle

Replace delete-from-database with a proper document lifecycle:

```
DRAFT ──→ POSTED ──→ CANCELLED
  │         │
  │         ├──→ PAID (via payments)
  │         │
  └─ can edit freely    └─ locked; cancel + re-create to fix
```

- **Draft:** Editable, deletable, no ledger impact
- **Posted:** Locked for editing. Can record payments. Can cancel (with reversal entries).
- **Cancelled:** Retained in DB with `cancelledAt` timestamp. Filtered from active lists. Visible in audit trail.
- **No hard deletes** of posted financial documents.

### 8B. Pre-Action Impact Preview

Before any state change, show what will happen:

| Action | Preview |
|---|---|
| Post invoice | "This will: Add ₹12,400 to Raju Electricals' receivable; Deduct 2× Havells Fan from stock" |
| Cancel invoice | "This will: Remove ₹12,400 from receivables; Restore 2× Havells Fan to stock; ₹0 payments to reallocate" |
| Record payment | "This will: Settle invoices INV-044, INV-045 (oldest first); Reduce receivable by ₹30,000" |
| Adjust stock | "This will: Change Havells Fan stock from 12 → 10 (delta: -2); Logged as MANUAL adjustment" |

### 8C. Locked Period Warning

When a user tries to create/edit a document in a period that may have been filed:

```
⚠ This invoice date (15 Oct 2026) falls in a period that may have
  been filed in GSTR-1. Editing may cause mismatches.
  [Proceed Anyway]  [Change Date]
```

### 8D. Confirmation Tiers

| Risk Level | Pattern | Example |
|---|---|---|
| Low (reversible) | Inline success message | "Payment recorded" toast |
| Medium (editable) | Confirm dialog with impact preview | Edit posted invoice |
| High (irreversible) | Confirm dialog + typed confirmation | Cancel invoice, delete party |
| Critical (external) | Two-step: preview → confirm → execute | File GSTR-1, push e-invoice to IRP |

### 8E. Audit Trail

Add a lightweight audit log:

```prisma
model AuditEntry {
  id        String   @id @default(cuid())
  businessId String
  userId    String
  action    String   // INVOICE_CREATED, INVOICE_CANCELLED, PAYMENT_RECORDED, STOCK_ADJUSTED
  entityType String  // Invoice, Payment, Item, etc.
  entityId  String
  meta      Json?    // { before: {...}, after: {...} }
  createdAt DateTime @default(now())
}
```

Surface on detail pages as a collapsible "Activity" section.

---

## 9. Usability Test Plan & KPIs

### 9A. Test Plan

| Task | Persona | Success Criteria | Time Target |
|---|---|---|---|
| Create GST invoice (3 items, existing customer) | Billing Clerk | Correct totals, saved | < 90 seconds |
| POS sale (2 items, cash, print receipt) | Billing Clerk | Sale complete, receipt printed | < 45 seconds |
| Record payment against outstanding invoice | Owner | Correct allocation, balance updated | < 30 seconds |
| Find a specific customer's outstanding balance | Owner | Correct figure found | < 15 seconds |
| Add a new item with opening stock | Owner | Item created, stock correct | < 60 seconds |
| View this month's profit | Accountant | P&L shows correct figure | < 10 seconds |
| Cancel an invoice and verify stock restored | Accountant | Invoice cancelled, stock reverted | < 30 seconds |
| Complete onboarding (sign up → first invoice) | New user | First invoice created | < 5 minutes |

**Participants:** 5 users per persona (20 total), recruited from electrical retail shops in Tier 2 city.

**Method:** Moderated remote session, think-aloud protocol, screen recording. 45 minutes per session.

### 9B. KPIs

| Metric | Current Baseline | Target | Measurement |
|---|---|---|---|
| Time to create invoice | ~120s (estimated) | < 90s | Task timer |
| Time for POS sale | ~60s (estimated) | < 45s | Task timer |
| Error rate (wrong tax type) | Unknown | < 2% | Audit invoice tax vs party state |
| Onboarding completion | Unknown | > 80% | Funnel analytics (sign up → first invoice) |
| Task success (first attempt) | Unknown | > 90% | Usability test |
| Support tickets / user / month | Unknown | < 0.5 | Ticket count |
| Mobile task completion | Low (13 pages unreachable) | 100% pages accessible | Coverage audit |

---

## 10. Phased Roadmap

### Phase A: Safety & Trust (2-3 weeks) — Ship first

| Item | Effort | Impact |
|---|---|---|
| `ConfirmDialog` component + wrap all destructive actions | M | Prevents data loss — #1 priority |
| Soft-delete for invoices/purchases (cancel, don't delete) | M | Audit safety |
| Remove expense delete from list row; move to detail page with confirmation | S | Prevents accidental deletion |
| Loading skeletons (`loading.tsx` per route) | S | Perceived performance |
| Fix inconsistent empty states | S | Polish |
| Add toast notifications (success/error) | S | Feedback clarity |

### Phase B: Power User Speed (3-4 weeks)

| Item | Effort | Impact |
|---|---|---|
| Command palette (Cmd+K) — search entities + navigate | L | Biggest single UX improvement |
| Keyboard shortcuts (Ctrl+N, Ctrl+S, /, ?) | M | Counter speed |
| Sortable table columns | M | Data navigation |
| SearchBar on receivables/payables | S | Find customers faster |
| Dashboard stat cards → clickable links | S | Navigation shortcut |
| Keyboard navigation in `ItemSearchInput` (port from POS) | S | Invoice creation speed |
| Party balance shown in invoice form party select | S | Error prevention |
| Mobile nav "More" menu for remaining 13 items | M | Mobile completeness |

### Phase C: Accounting Depth (4-6 weeks)

| Item | Effort | Impact |
|---|---|---|
| HSN validated search-select (replace free text) | L | GST compliance |
| Estimate → Convert to Invoice action | M | Workflow completion |
| Bulk actions (select rows → mark paid / print / export) | L | Power user efficiency |
| Document lifecycle (Draft → Posted → Cancelled) | L | Accounting rigor |
| Pre-action impact preview (stock + ledger changes shown) | M | Error prevention |
| Locked period warnings for filed GST periods | M | Compliance safety |
| POS customer attachment + inter-state support | M | B2B counter sales |
| POS park/recall sale (F5/F3) | M | Counter workflow |
| Audit trail (AuditEntry model + UI) | L | Compliance |
| Report drill-down (click P&L figure → source vouchers) | L | Accountant workflow |

### Phase D: Future (Backlog)

| Item | Effort |
|---|---|
| WhatsApp invoice sharing | M |
| E-invoicing (IRN push to IRP) | L |
| GSTR-1 filing status tracking per invoice | L |
| E-way bill generation | L |
| Comfortable/compact density toggle | S |
| Dark mode | M |
| Offline/PWA support | XL |
| Multi-language (Hindi, regional) | XL |

---

## 11. Open Questions

1. **Soft-delete vs. cancel:** Should cancelled invoices remain in list views (with a "Cancelled" badge and grey styling), or be filtered to a separate "Cancelled" tab? This affects how accountants do reconciliation.

2. **Draft invoices:** Do you want a Draft state where invoices don't affect stock or receivables until explicitly posted? This adds complexity but is standard in accounting software.

3. **HSN master data:** The government publishes ~20,000+ HSN codes. Should we ship a bundled SQLite/JSON lookup, or build a server-side search API? Bundled is faster; API is smaller and updateable.

4. **POS park/recall:** How many concurrent parked sales should be supported? Lightspeed allows unlimited; Square allows 1. For a single-counter electrical shop, 3-5 is likely sufficient.

5. **Multi-user access:** Is there a concept of roles (Owner vs. Staff)? Should staff be prevented from cancelling invoices or changing prices? This affects whether we need a permissions model.

6. **Filing period lock:** Should the app automatically lock past periods after GSTR filing, or is a manual lock toggle sufficient? Auto-lock is safer but needs integration with filing status.

7. **Onboarding guidance:** After first sign-up, the dashboard is empty. Should there be a guided checklist ("Add your first item → Create your first invoice → Record a payment")?

8. **Export formats:** The app has CSV export for GSTR-1. Do users also need Excel (.xlsx) export for tables? CAs in India overwhelmingly use Excel.

9. **Print layouts:** Invoice PDF exists. Do purchase orders, estimates, credit notes, debit notes also need PDF generation and print layouts?

10. **Fiscal year:** The app uses Indian FY (Apr-Mar) for P&L. Should the FY start month be configurable in settings for businesses with non-standard accounting periods?

---

*Sources: Vyapar (Capterra, G2, Play Store), Zoho Books (G2, Capterra), TallyPrime (tallysolutions.com, G2, Capterra), Marg ERP (G2, Capterra), Odoo (G2, business.org, odoo-bs.com), Square/Lightspeed (squareup.com, lightspeedhq.com, Capterra), GST Portal (einvoice6.gst.gov.in), WCAG 2.2 (w3.org/WAI), taxgarden.in, zetran.com, interface-design.co.uk, Nielsen Norman Group heuristics.*
