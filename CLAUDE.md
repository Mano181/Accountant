# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

GST billing, inventory and finance app for small Indian businesses (Vyapar-style). One owner per business, many businesses per login. Next.js 15.3 App Router + Server Actions, Prisma 7 (`@prisma/adapter-pg`) on PostgreSQL, Auth.js v5 (JWT sessions), Zod 4, Tailwind v4, `decimal.js`, `@react-pdf/renderer`, Serwist PWA.

`REBUILD_SPEC.md` is the original contract the app was built from. Read its §13 "Hard-won invariants" before touching money, stock, payments or tenancy. The app has since grown past it: estimates, credit/debit notes, loans, POS, GSTR-3B, P&L/balance sheet, e-invoice JSON and offline mode now exist even though the spec lists some as out of scope. The spec also says Next 16; the installed version is **15.3.4**. `UX-RESEARCH-PLAN.md` and `MOBILE-STRATEGY.md` are planning docs.

## Running

The app runs in **Docker**, not a local dev server:

```bash
docker compose up -d --build     # db (127.0.0.1:5433) → migrate (prisma migrate deploy) → app on :3000, plus a nightly backup service
```

After code changes, rebuild with the same command. The `migrate` service runs `prisma migrate deploy`, so **every schema change needs a migration file** (`npm run db:migrate` locally, against the Docker DB). Never use `db push` on the live DB.

**The data in this DB is test data** (the owner confirmed it on 2026-11-29), so resetting and reseeding is fine and no restore drills are needed. A dump and the health check are still cheap, and worth taking if that ever changes:

```bash
docker compose exec -T db pg_dump -U accountant -Fc accountant_dev > backups/manual-$(date +%Y%m%d-%H%M%S).dump
npx tsx prisma/health-check.ts          # read-only; exit 1 if balances/stock are inconsistent
# restore into a scratch DB (never straight over live):
docker compose exec -T db psql -U accountant -d postgres -c "CREATE DATABASE restore_drill;"
docker compose exec -T db pg_restore -U accountant -d restore_drill --no-owner < backups/<file>.dump
```

The `backup` service writes `backups/daily-<db>-*.dump` (14 kept) and `weekly-*.dump` (8 kept). `backups/` and `ExcelSheet/` are git-ignored because they contain real data. The app has a Docker healthcheck on `GET /api/health`. Git is initialised; commit per phase of the improvement plan in `~/.claude/plans/`.

Local scripts (tests, seed, one-off scripts in `prisma/`) run on the host and reach the Docker DB on `localhost:5433` through `.env`.

```bash
npm run lint
npm test                                   # vitest run (all)
npx vitest run tests/purchases.test.ts     # one file
npx vitest run -t "oldest invoice"         # by test name
npm run build
npm run db:seed                            # idempotent; owner@example.com / password123
npm run typegen                            # after adding routes
npx prisma generate                        # after schema edits
```

All npm scripts set `NODE_OPTIONS=--no-experimental-webstorage`; keep that if you add new Next scripts.

## Tests

- Unit tests live next to the code (`lib/**/*.test.ts`). Integration tests in `tests/` call the **real Server Actions against real Postgres** at `DATABASE_URL`, so the DB container must be running.
- Integration files start with `import 'dotenv/config'` and mock only `next/cache`, `next/navigation` (`redirect` throws `NEXT_REDIRECT`, which a `run()` helper swallows) and `@/lib/tenant` (`requireBusiness` returns a fixture business). They then dynamic-import `@/lib/db` and the actions. Copy this pattern from an existing file.
- Fixtures: create businesses in `beforeAll`, `business.deleteMany` (cascades) in `afterAll`. `fileParallelism: false` because the files share one DB.

## Architecture

**Routing.** Route groups: `app/(auth)` for sign-in/up, `app/(app)` for the main shell (one folder per area, each with its own `actions.ts`), `app/(pos)/pos` for the full-screen POS, plus `app/onboarding` and `app/offline`. `middleware.ts` only checks for a JWT. The real authorization happens in `requireBusiness()`.

**Tenancy (`lib/tenant.ts`).** `requireBusiness()` is the single gate. `currentUserId()` (`lib/auth.ts`) confirms the user still exists, because a JWT outlives a reset database; the sign-in page uses it too, so a stale cookie shows the form instead of looping. It resolves the active business from the `activeBusinessId` cookie, but only through a `Membership` row, so a forged cookie can't select someone else's business. Every page, action and route handler that touches tenant data calls it first, and every query filters on `businessId`. Scope updates and deletes with `updateMany`/`deleteMany`/`findFirst` on `{ id, businessId }`. API routes that can't redirect, such as `app/api/invoices/route.ts`, repeat the same membership lookup inline. Document actions that reference a party or items must call `checkOwnership()` (`lib/guards.ts`) before writing, so that another business's ids are rejected. Credit notes, debit notes, estimates and POS call it; invoices and purchases check inline.

**Roles, audit and locks.** A `Membership` is `OWNER` or `STAFF`; `requireBusiness()` returns the role. Owner-only pages and actions (reports, settings, team, activity, loans, expenses, every delete/cancel, stock adjustment, exports) call `requireOwnerBusiness()` from `lib/roles.ts`, which sends staff to `/dashboard?error=owner-only`. It lives in its own module so tests that mock `@/lib/tenant` (and so supply no role) behave as the owner; to test staff, mock `role: 'STAFF'`. Staff can edit only documents dated today (`staffEditError`) and never see or change cost prices. `audit()` (`lib/audit.ts`) writes the `AuditLog` shown on the owner-only Activity page; add a call to any new action that creates, edits, cancels or deletes something. `Business.lockedThrough` is the books lock: `periodLockError()` (`lib/period.ts`) must be checked when creating, editing or cancelling invoices, purchases and credit/debit notes (`createInvoiceCore` throws `PeriodLockedError`). Owners add staff in Settings → Team with a temporary password (`User.mustChangePassword` forces a change at `/account/password`). Sign-in failures are rate limited from the `LoginAttempt` table (`lib/login-limit.ts`). Public sign-up closes after the first user (`lib/registration.ts`); set `REGISTRATION_ENABLED=true` to reopen it.

**Server actions.**
- Form actions use `(prev: ActionState, formData) => Promise<ActionState>` with `parseForm(schema, formData)` from `lib/action-result.ts`. Zod schemas live in `lib/schemas/`.
- Update actions bind the id: `(id, prev, formData)`.
- Delete actions take `(formData) => Promise<void>`. On refusal they redirect to `<detail>?error=<code>`, which `components/search-param-toast.tsx` shows as a toast.
- Forms are client components in `components/` using plain `useActionState`. `react-hook-form` is installed but not used.

**Money and tax (`lib/gst.ts`).** All arithmetic uses `decimal.js` and is written to Prisma as strings, never floats. Rounding is per line, and totals are sums of rounded values. Intra-state tax halves the rate (CGST = SGST); inter-state uses IGST. The total is rounded to the rupee, with an explicit `roundOff`. The server zeroes the rates on non-GST bills and never trusts tax from the client.

**Denormalized fields (`lib/recalc.ts`).** `amountPaid`, `amountApplied` and `status` on invoices, purchases and credit/debit notes are caches derived from allocation junction rows (`PaymentAllocation`, `CreditNoteAllocation`, `PurchasePaymentAllocation`, `DebitNoteAllocation`). Any mutation touching payments or notes must call the matching `recalc*` function inside the same transaction.

**Payments.** Party-level payments spread oldest-first through `allocateInOrder` (`lib/allocation.ts`). They are all-or-nothing in one transaction: the party's open documents are locked (`SELECT … FOR UPDATE`) and read inside it, so simultaneous payments can't allocate the same due. Inline allocations (`alloc_<id>` fields) and credit/debit-note applications must be to the same party's open document and within its due. POS records only what pays the bill; change is not a payment. A walk-in invoice (no party) can be paid from its detail page.

**Stock.** Stock changes only through `moveStock()` / `receiveStock()` / `reverseStock()` in `lib/stock.ts`. Never write `StockLedger` or `Item.stockQty` directly. Each movement carries a rupee `valueDelta`, and the item caches `stockQty`, `stockValue` (the ledger's value total) and `avgCost` (value ÷ quantity while quantity is positive). A movement is valued at the item's average cost unless a value is passed: purchases at the bill's taxable value, purchase returns at the debit note's taxable value, and reversals at the exact negation of what the document posted (`reverseStock` reads the ledger, so cancelling or editing never revalues at today's cost). `moveStock` locks the item row (`FOR UPDATE`), so concurrent sales can't lose a movement. Negative stock is allowed with a warning; don't add blocking checks, except that cancelling a purchase is refused if the goods were already sold. `Item.purchasePrice` is only a reference price (the latest purchase rate); cost comes from `avgCost`. Opening stock written when an item is created or imported is valued at the cost given.

**General ledger (`lib/ledger.ts`).** The books are double entry. Every source (invoice, purchase, credit/debit note, payment, supplier payment, expense, transfer, loan, loan payment, fixed asset, voucher, account and party opening, opening stock and stock correction) has at most one `JournalEntry`, rebuilt from the source by `postSource(tx, businessId, type, id)` and dropped by `removeSource`. Entries are never patched, so edits, cancels and reversals just call `postSource` again. **Any action that creates, edits, cancels or deletes one of those records must post inside the same transaction**, after its stock moves and recalcs. Stock movements that belong to no document (opening stock, corrections) are posted by `moveStock` itself. Goods come from the stock ledger, never from the document: an invoice's cost of goods is the negated sum of its stock-ledger values, and a purchase's stock debit is the same, with any taxable value that was not stock going to "Purchases not held as stock". Accounts are created on first use (`LedgerAccount.key`: `SALES`, `DEBTORS`, `MONEY:<id>`, `EXP:<category>`, `INC:<category>`...); Debtors and Creditors carry `partyId` on each line. GST is one input and one output account, not split by head. Changing a supplier's GSTIN reposts its bills, because that decides whether their GST is claimable. `verifyLedger(businessId)` re-derives every entry in memory and lists anything missing, stale or orphaned; `prisma/health-check.ts` runs it, so a code path that forgets to post is caught. `npx tsx prisma/backfill-ledger.ts` rebuilds a business from scratch and is safe to repeat. Tests that write rows straight to the database must call `postSource` or `rebuildLedger` afterwards.

`lib/ledger-reports.ts` has the trial balance (as of a date, and for a period with opening and closing columns and earlier profit carried forward), the account ledger, the cash flow statement, and the P&L and balance sheet that `lib/reports.ts` exports. `lib/accounts.ts` reads money-account balances and the cash book from the ledger too. Customer and supplier dues (`lib/balances.ts`, from allocations) are deliberately a separate computation, and `health-check.ts` and the tests check the ledger's Debtors and Creditors against them, so **journal vouchers may not touch Debtors, Creditors, Loans, Stock, GST or cheque accounts** (`JOURNAL_BLOCKED`).

**Vouchers, assets and the rest of Phase 9.** `Voucher` holds entries with no sale, purchase or payment behind them: capital introduced, drawings, other income, depreciation, and journals (`app/(app)/vouchers`). Fixed assets (`app/(app)/assets`, `lib/depreciation.ts`) post as an asset paid from an account; depreciation is posted one financial year at a time as a single voucher that replaces itself if posted again, and an asset can't be deleted while depreciation dated after its purchase exists. A bad-debt write-off is a `Payment` with `writeOff: true`: it allocates to the oldest invoices like a payment, so every balance report works, but it posts Dr Bad debts / Cr Debtors and moves no money (it is left out of "received today" and the day book). A supplier discount is `PurchasePayment.discount`: it settles bills like cash (`amount + discount` is what allocations may total, and what supplier balances count) but only `amount` leaves an account. A cheque given to a supplier is `chequeStatus: ISSUED` until it clears: the bill is settled at once, the money sits in "Cheques issued, not yet cleared" and leaves the account when it is marked cleared. An expense can be marked `isInterState` so GSTR-3B shows its GST as IGST rather than half CGST, half SGST.

**Accounts and the books.** Money lives in `MoneyAccount` (Cash plus bank/UPI accounts; the name is not `Account`, which is Auth.js's table). Every customer payment, supplier payment, expense, loan disbursal and loan repayment posts to an account through `accountForMode()` / `paymentPosting()` (`lib/accounts.ts`), by mode unless the form picked one; transfers between accounts are `AccountTransfer`. A customer cheque starts `RECEIVED`, moves to `DEPOSITED` and `CLEARED` on `/cheques`, and counts as money in an account only once cleared (until then it is "cheques in hand"); a bounced cheque is deleted like a payment and logged. `profitAndLoss()` and `balanceSheet()` (`lib/reports.ts`) take cost of goods, stock and capital from the stock ledger and account records. **The balance sheet must balance**: capital is derived from the opening positions (account openings, opening stock, party openings), so any flow posted on one side only shows up as `difference`. `tests/books.test.ts` runs every flow type and asserts it balances at several dates, and `prisma/health-check.ts` checks it for every business. If you add a money or stock flow, post it consistently and extend that test. GST accounting rules the sheet uses: output tax less credit-note tax less eligible input credit (registered supplier or reverse charge, plus GST on expenses) less tax paid (expense category "GST payment"); GST on bills from unregistered suppliers is a cost, not credit.

**Numbering.** Invoices, non-GST bills, credit notes and debit notes are numbered `PREFIX/26-27/0001` by the Indian financial year of the document's date (`lib/numbering.ts`, `nextDocumentNumber`). The counter is one atomic upsert per (business, series, FY) in `DocumentCounter`, taken inside the create transaction, so concurrent creates never collide and a failed create burns no number. The prefix's trailing `-` is dropped and the whole number is kept within GST's 16 characters. GST and non-GST bills have separate series. Numbers aren't reused after a cancel. Numbers issued before this scheme (e.g. `INV-12`) are unchanged, and the old `Business.nextInvoiceNo` style counters are no longer used (estimates still use theirs).

**Balances and reports.** `lib/balances.ts` covers party/supplier outstanding and statements and total receivable/payable. A supplier's opening balance counts as payable, a customer's as receivable, and a party statement's closing balance must equal `partyOutstanding`. Report logic lives in `lib/gstr1.ts` (the original B2B/B2CS CSV), `lib/gstr1-return.ts` (the full return: B2B, B2CL, B2CS, CDNR, CDNUR, HSN, documents issued, as an Excel workbook or per-table CSV in the GST offline tool's layout; `B2CL_THRESHOLD` is a constant to confirm with the CA), `lib/gstr3b.ts` (input credit only from GST-registered suppliers; reverse-charge purchases go to 3.1(d) and 4A(3)), `lib/reports.ts` (P&L with a stock reconciliation, balance sheet, Indian FY helpers), `lib/ageing.ts` (dues by age), `lib/margins.ts` (profit by item or customer, from the ledger's costs), `lib/daybook.ts` and `lib/einvoice.ts`. CSV exports must go through `lib/csv.ts` (`csvDownload`, `csvCell`, `dateRangeFilter`, `statusParam`), which defuses formula injection and ignores bad date or status params. Amounts are written as plain `toFixed(2)` numbers, never `formatINR`, whose commas split a column.

**Invoice PDF** (`components/invoice-pdf.tsx`, route `app/api/invoices/[id]/pdf`): Noto Sans from `assets/fonts` (the Latin file for text, the Latin-extended file only for ₹; both are listed in `outputFileTracingIncludes` so they ship in the Docker image), original/duplicate/triplicate copies via `?copy=`, a repeating table header on long invoices, bank details, terms, logo and a UPI QR for the amount still due. `react-pdf` can't be loaded by local `tsx` on this machine's Node, so test the PDF through the running Docker app.

**Invoice creation** is shared by the Server Action and the offline-sync API route through `createInvoiceCore` in `lib/create-invoice.ts`. Change it there, not in each caller.

**Offline / PWA.** `app/sw.ts` (Serwist, disabled in development) builds `public/sw.js`. Offline invoice drafts are stored in IndexedDB through Dexie (`lib/offline-db.ts`) and synced to `POST /api/invoices`. `components/sync-indicator.tsx` shows the sync state. `components/sign-out-button.tsx` clears local drafts and the `pages`/`api-search` caches on sign-out, after confirming if drafts are unsynced. `syncDrafts()` in `lib/offline-sync.ts` is shared by the service worker and the manual sync button. It runs under a Web Lock, and every request carries the draft's `clientId` (`Invoice.clientId`), so a retried sync returns the existing invoice instead of creating a duplicate.

**GSTIN and tax IDs.** `isValidGstin` (`lib/states.ts`) checks the format, the state code and the check digit; typing a GSTIN in a party or business form selects its state. The invoice form warns about a non-GST bill for a GST-registered business and about goods above ₹50,000 without an e-way bill number.

**Forms and screens.** Party fields in every document and payment form (and POS) use `PartyPicker` (`components/party-picker.tsx`): search-as-you-type over the list the page passes in (so it works offline) with an inline "Add new" that calls `quickCreatePartyAction` (needs the network). Line-item editors in `invoice-form`, `purchase-form` and `document-lines-form` are separate components that share the same responsive row pattern (cards on phones via `md:contents` label wrappers); change all three together. Jargon gets a `HelpHint` (ⓘ). WhatsApp links come from `lib/whatsapp.ts` (opens the customer's own chat when a phone number exists). Navigation uses plain labels (Customer dues, Supplier dues, Money in/out, Sales/Purchase returns); the phone bottom bar is Home · Sell · Invoices · Parties · New · More. The dashboard uses IST "today" and month ranges.

**Pricing, limits and data in/out.** An item may have a `wholesalePrice` and a `category` (free text, suggested from those already used); a customer has a `priceLevel` (RETAIL or WHOLESALE) and an optional `creditLimit`. In the invoice form a wholesale customer gets each item's wholesale price when it has one, and changing the customer re-prices only the lines still at the old level's price; POS always uses the sale price. Going over a credit limit never blocks a bill: `createInvoiceAction` redirects with `?warning=over-credit-limit` (and `negative-stock`), and `components/search-param-toast.tsx` shows `warning` codes (comma-separated) as notices, `success` codes as confirmations and a few global `error` codes. Items and parties can be imported from Excel/CSV (`lib/item-import.ts`, `lib/party-import.ts`, shared import form); `GET /api/export` (`lib/export.ts`) gives the owner every record as one workbook; `/items/labels` prints barcode labels for a filter. Deliberately not built from the plan's optional list: unit conversion, batch/expiry (no expiring goods), invoice-level discount and extra charges (how freight and packing are taxed is a CA decision), and a credit-note-to-invoice link.

**POS / hardware.** `lib/escpos.ts` and `lib/bt-printer.ts` handle Bluetooth ESC/POS receipt printing, `lib/code128.ts` makes barcodes, and `components/barcode-scanner.tsx` scans with `@zxing/browser` (POS, invoice and purchase forms). Held bills and the 58/80 mm paper setting live in the browser's `localStorage`.

**Security headers and CSP** are set in `next.config.ts` (`connect-src 'self'`, no external scripts or fonts). Adding a third-party origin means updating the CSP there.

**Dates.** Values from `<input type=date>` are stored as UTC midnight, and month and FY ranges are computed in UTC. "Today" has to be the calendar date in IST: use `todayIST()`, `todayISTString()` and `istMonthRange()` from `lib/dates.ts`, never `new Date()` truncated in UTC, which files sales made between 00:00 and 05:30 IST on the previous day.

## Data/import scripts

The `ExcelSheet/` folder holds exports from Vyapar, the previous app. `prisma/import-bose.ts` and `prisma/fix-used-payment-outs.ts` are one-off import and repair scripts, run with `npx tsx`.
