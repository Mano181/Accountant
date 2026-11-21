# Prompt A Report — Research + Audit + Feature Recommendations

**Date:** 2026-11-02
**Scope:** 9 competing apps researched, 64 codebase issues identified

---

## 1. Executive Summary

Accountant is a functional GST billing + inventory app with solid foundations (M:N payment allocation, stock ledger, walk-in customers, credit/debit notes with stock reversal). However, it has **5 critical security vulnerabilities** (IDOR in all 4 allocation actions + GSTR-1 compliance bug), **no edit flows** for any document type, **no pagination** on any list page, and is missing every feature that Indian SMBs consider table stakes: **e-invoicing (IRN), e-way bills, GSTR-3B, financial statements (P&L/Balance Sheet), delivery challans, and purchase orders**. The codebase also has race conditions in payment recording and an auth config that enables account takeover. Before building any new feature, the 5 critical and top high-severity issues must be fixed.

---

## 2. Competitive Research Findings

### A. Table Stakes — ALL major apps have it, Accountant doesn't

| # | Feature | Who Has It | Impact |
|---|---------|-----------|--------|
| A1 | **E-Invoicing / IRN + QR Code** (NIC/IRP gateway) | Vyapar, myBillBook, Busy, Tally, Zoho, ERPNext, Marg | **Legal mandate** for businesses >5Cr turnover. Without it, app is unusable for GST-registered businesses above threshold. |
| A2 | **E-Way Bill generation** | All 7 apps | **Legal mandate** for goods movement >Rs50K. |
| A3 | **GSTR-3B report** | All 7 apps | Monthly GST return. Accountant only has GSTR-1. |
| A4 | **Financial Statements** (P&L, Balance Sheet, Cash Flow, Trial Balance) | All 7 apps | Fundamental accounting output. Without it, businesses need a separate tool. |
| A5 | **Delivery Challan** | All 7 apps | Standard pre-invoice dispatch document. |
| A6 | **Purchase Order** | All 7 apps | No procurement workflow at all. |
| A7 | **Ageing Report** (0-30, 31-60, 61-90, 90+ day buckets) | Busy, Tally, Zoho, ERPNext, Vyapar | Accountant has receivable/payable dashboards but no age buckets. |
| A8 | **Multi-user + role-based access** | All 7 apps | Accountant has auth but limited role model (single Role enum). |

### B. Strong Signal — 3+ apps have it

| # | Feature | Who Has It |
|---|---------|-----------|
| B1 | Barcode / SKU scanning at billing | Vyapar, myBillBook, Marg, Busy, ERPNext, Square |
| B2 | WhatsApp / SMS invoice sharing + UPI payment link | Vyapar, myBillBook, Tally |
| B3 | Automated payment reminders | Vyapar, myBillBook, Zoho |
| B4 | UPI QR / online payment collection | Vyapar, myBillBook, Zoho |
| B5 | Recurring invoices | myBillBook, Zoho, ERPNext, Busy |
| B6 | Bank reconciliation | Vyapar, myBillBook, Tally, Zoho, Busy |
| B7 | Sales Order (pre-invoice, post-confirmation) | Vyapar, Busy, Tally, Zoho, ERPNext |
| B8 | Multi-warehouse / godown | myBillBook, Tally, Zoho Inventory, ERPNext, Busy |
| B9 | Batch + expiry tracking | Vyapar, myBillBook, Marg, Busy, Tally, ERPNext |
| B10 | Stock valuation methods (FIFO / Weighted Average) | Vyapar, Tally, Busy, Zoho, ERPNext |
| B11 | GSTR-2A/2B reconciliation (ITC matching) | Busy, Tally, Zoho, Marg, myBillBook |
| B12 | TDS / TCS module | Tally, Busy, Zoho, ERPNext, Vyapar |
| B13 | Goods Receipt Note (staged receiving) | Tally, Zoho, ERPNext, Busy |

### C. Differentiators — 1-2 apps only

| # | Feature | Who Has It |
|---|---------|-----------|
| C1 | GSP direct filing (push to GSTN without portal login) | Zoho Books only |
| C2 | Client/vendor portal | Zoho, ERPNext |
| C3 | Manufacturing / BOM | Tally, Busy, ERPNext, Marg |
| C4 | Payroll with PF/ESI/PT | Tally, Busy, ERPNext |
| C5 | POS mode (thermal printing, cash drawer) | Vyapar, Marg, Busy, ERPNext |
| C6 | Multi-currency accounting | Tally, Busy, Zoho, ERPNext |
| C7 | Project / job costing billing | Zoho, ERPNext, Tally |
| C8 | CRM / lead management | ERPNext, Zoho |
| C9 | Multi-GSTIN / multi-branch | Zoho, Busy Enterprise, Tally Gold |
| C10 | Voucher approval workflows | Zoho, ERPNext, Busy Enterprise |

### D. UX Patterns — How competitors do it better

**Invoice creation:** Mobile-first apps (Vyapar, myBillBook) show party balance inline, auto-populate GST from item master, show real-time stock availability per line item, and offer one-tap WhatsApp share with embedded UPI payment link.

**Stock management:** Tally/Busy use full stock journal entries (transfer, adjustment, shrinkage). Zoho Inventory has multi-warehouse bins with re-order point automation. Marg is expiry-first (FEFO) for pharma.

**Payment recording:** Vyapar supports split modes on one receipt (UPI + cash + cheque). Tally links to bank/cash ledger for reconciliation. Zoho offers online payment gateway on the invoice itself.

**Returns:** All apps auto-reverse stock on credit/debit notes (Accountant already does this well). Missing: explicit GSTR-1 mapping of credit notes to B2B amendment tables.

---

## 3. Codebase Audit Report

### Critical Issues (fix immediately)

| # | Issue | Evidence | Fix |
|---|-------|---------|-----|
| 1 | **IDOR: `createPaymentAction`** — `alloc_<invoiceId>` form keys not ownership-checked. User can allocate payment to another business's invoice. | `payments/actions.ts:66-75` | Verify each invoiceId belongs to `business.id` before creating allocation |
| 2 | **IDOR: `createPurchasePaymentAction`** — Same vulnerability for `alloc_<purchaseId>`. | `payment-outs/actions.ts:63-72` | Same fix |
| 3 | **IDOR: `applyCreditNoteAction`** — `alloc_<invoiceId>` not ownership-checked. | `credit-notes/actions.ts:142-165` | Same fix |
| 4 | **IDOR: `applyDebitNoteAction`** — `alloc_<purchaseId>` not ownership-checked. | `debit-notes/actions.ts:141-166` | Same fix |
| 5 | **GSTR-1 mixes B2B and B2CS** — Walk-in invoices (no GSTIN) are exported in the same flat list as B2B invoices with GSTINs. GST portal will reject this. | `lib/gstr1.ts:71` | Separate B2B (has GSTIN) from B2CS rows; generate correct CSV sections |

### High Issues

| # | Issue | Evidence | Fix | Blocks? |
|---|-------|---------|-----|---------|
| 6 | **Race condition: double payment** — Two concurrent payments for same invoice both pass `due > 0` check and both succeed, overpaying. | `invoices/actions.ts:160-172` | Move due check inside transaction; use SELECT FOR UPDATE | Y |
| 7 | **Race condition: purchase payments** — Same as above. | `purchases/actions.ts:170-200` | Same fix | Y |
| 8 | **Account takeover via `allowDangerousEmailAccountLinking: true`** — Google account with matching email hijacks credentials account. | `lib/auth.ts:49` | Remove flag or add email verification before linking | Y |
| 9 | **No `onDelete` on Party relations** — DB-level party deletion silently breaks or fails on FK constraints for Invoice, Purchase, Payment, CreditNote, DebitNote, Estimate. | `schema.prisma:200,295,252,339,491,561,434` | Add `onDelete: Restrict` or `SetNull` on all party relations | Y |
| 10 | **All list pages hard-cap at `take: 100`** — Data silently truncated with no pagination or indication. | All `page.tsx` list pages | Implement cursor/offset pagination | Y |
| 11 | **No edit flow for invoices** — Cannot correct amount, party, date, or lines. Must delete and recreate (resets number). | `app/(app)/invoices/` | Add `updateInvoiceAction` | Y |
| 12 | **No edit flow for purchases** | `app/(app)/purchases/` | Add `updatePurchaseAction` | Y |
| 13 | **No search or filter on any list page** | All list pages | Add search/filter UI | Y |
| 14 | **Balance calculations load full tables into memory** — `partyOutstanding` and `supplierOutstanding` load all allocations into JS Maps. | `lib/balances.ts:34-53, 227-244` | Replace with correlated subqueries | N |
| 15 | **Missing indexes on `Invoice.status` and `Purchase.status`** — Most common filter is unindexed. | `schema.prisma:207,302` | Add `@@index([businessId, status])` | N |
| 16 | **`placeOfSupplyState` read from raw form data** in credit-notes and debit-notes actions, before schema validation. Wrong tax if field is missing/malformed. | `credit-notes/actions.ts:33`, `debit-notes/actions.ts:33` | Add field to Zod schemas | Y |
| 17 | **`deletePartyAction` doesn't check payments, credit notes, debit notes, estimates** — Party with only payments can be deleted, orphaning records. | `parties/actions.ts:87-99` | Check all related table counts | Y |
| 18 | **No tests for credit/debit note flows** — IDOR vulnerabilities (#3, #4) are untested. | `tests/` | Add test files | Y |
| 19 | **No concurrent-payment test** — Race condition (#6) is untested. | `tests/invoice-flow.test.ts:274` | Add concurrent payment test | Y |

### Medium Issues

| # | Issue | Evidence | Fix |
|---|-------|---------|-----|
| 20 | No soft-delete on any model (no recycle bin, no audit trail) | All models in `schema.prisma` | Add `deletedAt DateTime?` |
| 21 | No `updatedAt` on Business, User, Party, Invoice, Purchase, CreditNote, DebitNote, Loan | `schema.prisma` | Add `updatedAt DateTime @updatedAt` |
| 22 | CreditNote/DebitNote lack `placeOfSupplyState` field — `isInterState` stored but not the source state | `schema.prisma` | Add field |
| 23 | Purchase missing `discountAmt` — purchases can't record line-level discounts | `schema.prisma:276` | Add field + form UI |
| 24 | No `updateEstimateAction` — estimates can't be revised after creation | `estimates/actions.ts` | Add update action |
| 25 | No "convert estimate to invoice" flow | `schema.prisma:414` | Add conversion action + FK |
| 26 | GSTR-1 repeats `invoiceValue` on each rate-row for multi-rate invoices (should be blank on secondary rows) | `lib/gstr1.ts:75` | Track first-row flag per invoice |
| 27 | WAP calculation in purchases uses JS floating-point (`Number()`) instead of Decimal.js | `purchases/actions.ts:121` | Use Decimal.js |
| 28 | `recalcInvoice` silently caps `amountPaid` at `total` — no warning on overcount | `lib/recalc.ts:34` | Add warning log |
| 29 | No GSTIN uniqueness constraint per business on Party — duplicates allowed | `schema.prisma:124` | Add unique constraint (nullable-safe) |
| 30 | `deleteItemAction` doesn't check CreditNoteLine, DebitNoteLine, EstimateLine usage | `items/actions.ts:156-172` | Add counts for all line tables |
| 31 | No `updateExpenseAction` — expenses can only be deleted and re-entered | `expenses/actions.ts` | Add update action |
| 32 | No edit flow for credit notes or debit notes | `credit-notes/`, `debit-notes/` | Add update actions |
| 33 | No due-date overdue alerting — `dueDate` exists but never used for overdue display | `schema.prisma:185` | Highlight overdue invoices |
| 34 | API routes (`gstr1`, `pdf`) lack try/catch — stack traces exposed on error | `api/reports/gstr1/route.ts`, `api/invoices/[id]/pdf/route.tsx` | Add error handling |

### Low Issues (defer)

| # | Issue |
|---|-------|
| 35 | `allocateInOrder` doesn't validate non-negative amount |
| 36 | Zero-amount invoices silently allowed |
| 37 | `deleteExpenseAction` has no null check on `expenseId` |
| 38 | `loanPayment.create` not wrapped in `$transaction` |
| 39 | `deleteInvoiceAction` has no null check on `invoiceId` |
| 40 | API route `partyId` param not length/format validated |
| 41 | Dashboard `$queryRaw` calls use template literals (safe but fragile) |
| 42 | No sorting controls on list pages |
| 43 | No bulk operations on any list page |

---

## 4. Top 3 Feature Recommendations

### Recommendation 1: E-Invoicing (IRN + QR Code) + GSTR-3B Report
**Complexity: L** | **Value: Critical**

**What:** Integrate with NIC's IRP portal to generate Invoice Reference Numbers (IRN) and signed QR codes on GST invoices. Add GSTR-3B computation report (output tax - input tax = net liability) with downloadable JSON for portal upload.

**Why it matters:** E-invoicing is legally mandatory for businesses above Rs 5 Crore turnover (threshold keeps dropping). Without it, the app is unusable for any serious business. GSTR-3B is the monthly return every GST-registered business files — having only GSTR-1 is like giving someone a car with no steering wheel.

**Who does it:** Every single competing app. Vyapar, myBillBook, Busy, Tally, Zoho, ERPNext, Marg — all have IRP integration. Zoho is the only GSP (direct portal push); others use JSON export + NIC API.

**Dependencies on audit fixes:**
- Fix #5 (GSTR-1 B2B/B2CS split) first — the same data model feeds both GSTR-1 and e-invoicing
- Fix #16 (`placeOfSupplyState` in credit/debit note schemas)

**Approach:** Start with JSON export for manual upload to NIC portal (like Tally/Busy do it). Direct API integration is Phase 2. QR code on PDF is immediate UX win.

---

### Recommendation 2: Financial Statements (P&L, Balance Sheet, Trial Balance)
**Complexity: M-L** | **Value: Critical**

**What:** Generate Profit & Loss statement, Balance Sheet, and Trial Balance from existing transaction data. Requires mapping current data (income from invoices, expenses, purchases, payments) to a chart of accounts.

**Why it matters:** These are the three reports every business owner, CA, and auditor needs. Without them, Accountant is a "billing tool" not an "accounting tool" — businesses will always need Tally/Busy alongside it, which defeats the purpose.

**Who does it:** Every single competing app. This is the most fundamental gap.

**Dependencies on audit fixes:**
- Fix #1-4 (IDOR) — financial statements aggregate money data; incorrect allocations would produce wrong P&L
- Fix #27 (WAP floating-point) — affects COGS calculation in P&L

**Approach:** Start with a simple chart of accounts (Income, COGS, Expenses, Assets, Liabilities, Equity). Auto-map existing transaction types: invoices → income, purchases → COGS, expenses → expenses, payments → cash/bank. Let users create custom accounts later. This is achievable without double-entry rewrite — just computed views over existing data.

---

### Recommendation 3: Edit Flows for Invoices + Purchases + Search/Filter/Pagination on All Lists
**Complexity: M** | **Value: High**

**What:** Add the ability to edit invoices and purchases after creation (reverse old stock/payment effects, apply new ones). Add search, filter, and pagination to all list pages.

**Why it matters:** This isn't a "feature" — it's basic product completeness. Every billing app allows editing documents. The current "delete and recreate" workflow is destructive (resets invoice numbers, loses payment allocations). The `take: 100` hard cap with no pagination means businesses with >100 invoices literally cannot see their older records. No search means you can't find a specific invoice without scrolling.

**Who does it:** Every app. This is hygiene, not differentiation.

**Dependencies on audit fixes:**
- Fix #1-4 (IDOR) before building any more mutation actions
- Fix #6-7 (race conditions) before building edit flows that touch payments
- Fix #9 (`onDelete` on party relations)

**Approach:**
1. Pagination first (cursor-based, reusable across all list pages) — immediate UX fix
2. Search/filter (client-side for small lists, URL params + server query for large)
3. Invoice edit (most complex: reverse stock entries, recalculate GST, recalc payment allocations if total changed)
4. Purchase edit (same pattern)

---

## 5. Open Questions

1. **E-invoicing priority:** What is the target user's turnover range? If most users are below Rs 5 Crore, e-invoicing is less urgent than P&L. If above, it's the #1 blocker.

2. **Double-entry vs. computed views:** For financial statements, should we introduce a proper chart of accounts + journal entries (like Tally/Busy), or compute P&L/BS from existing transaction tables (simpler but less flexible)? The answer depends on whether the goal is "billing app with basic reports" or "full accounting software."

3. **Edit scope:** When editing an invoice, should we allow changing the party (customer)? Changing lines? Only metadata (date, notes, due date)? Full edit is complex because of cascading effects on payments, stock, GSTR-1.

4. **Multi-user timeline:** The current auth model has a single `Role` enum. Is multi-user with roles (accountant, salesperson, admin) a near-term need, or can it wait?

5. **Mobile / responsive:** Vyapar and myBillBook are mobile-first. Is mobile a priority, or is this primarily a desktop web app?

---

## Must-Fix Before Any New Feature

These issues from the audit MUST be resolved before building new functionality:

1. **IDOR in all 4 allocation actions** (#1-4) — one-line ownership check per action
2. **GSTR-1 B2B/B2CS split** (#5) — separate export sections
3. **Payment race conditions** (#6-7) — move due check into transaction
4. **Account takeover via OAuth linking** (#8) — remove `allowDangerousEmailAccountLinking`
5. **`placeOfSupplyState` schema validation** (#16) — add to Zod schemas

Estimated effort for all 5: **1-2 days**. These are mostly small, surgical fixes.

---

*Sources: Vyapar (vyaparapp.in), myBillBook (mybillbook.in, getapp.com), Busy (busy.in), Tally Prime (tallyatcloud.com), Zoho Books (zoho.com/in/books, codroiditlabs.com, precisiontech.in), ERPNext (aurigait.com, psdigitise.com), Marg ERP (margcompusoft.com), Square POS (techrepublic.com). QuickBooks India discontinued April 2023 — excluded.*
