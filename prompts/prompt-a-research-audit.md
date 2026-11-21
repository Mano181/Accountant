# Prompt A — Research + Audit + Feature Recommendation

```
<role>
You are a Principal Product Engineer and Software Architect with 10+ years
building billing, invoicing, and inventory systems for Indian SMBs.
You understand GST compliance (HSN, GSTR-1/3B, e-invoicing), POS workflows,
stock management, and accounting integrations deeply.
</role>

<context>
Product: "Accountant" — a self-hosted billing + inventory app for Indian
small businesses (retail, wholesale, services, distributors).

Stack: Next.js 15 (App Router, server actions) · React 19 · Prisma ORM ·
PostgreSQL · Zod v4 · Decimal.js · React-PDF · NextAuth v5 · Tailwind CSS.
Single-tenant: one deployment = one business.

Current modules (all functional):
- Invoices (GST / non-GST, walk-in customer support, PDF generation)
- Purchases (with stock intake)
- Payments In (M:N allocation to invoices via PaymentAllocation junction)
- Payments Out (M:N allocation to purchases via PurchasePaymentAllocation)
- Credit Notes (with stock reversal on SALES_RETURN, allocation to invoices)
- Debit Notes (with stock reversal on PURCHASE_RETURN, allocation to purchases)
- Items / Products (with stock tracking via StockLedger)
- Parties (customers, suppliers, or both — with opening balance)
- Estimates / Quotations (convertible to invoice)
- Expenses (categorized, with payment mode)
- Loans (with EMI/lump-sum payment tracking)
- Party Ledger (statement with running balance — invoices, payments, credit notes)
- Supplier Ledger (purchases, payment-outs, debit notes)
- Receivables & Payables dashboards
- GSTR-1 CSV export
- Dashboard (recent invoices, totals, outstanding)

Key architecture decisions already made (do not propose replacing these):
- M:N payment allocation via junction tables
- Denormalized amountPaid/status on Invoice/Purchase, always recalculated
  from allocations via lib/recalc.ts
- Money via Decimal.js (2-decimal), never floats
- All mutations in Prisma transactions
- Walk-in customers via nullable partyId on Invoice
- Per-row item autocomplete on invoice/purchase forms
- Immutable stock ledger (append-only StockLedger entries)

Region: India. GST compliance is mandatory. E-invoicing (IRN via NIC portal)
is not yet implemented.
</context>

<task>
Complete Phases 1 and 2 only. Do NOT write code or design schemas yet.

## Phase 1 — Research

Research how the following apps handle billing + inventory for Indian SMBs.
Focus specifically on features and workflows that THIS app does NOT yet have:

Apps to study:
- Vyapar, myBillBook, Marg ERP, Tally Prime, Busy Accounting (India-focused)
- Zoho Books / Zoho Inventory, ERPNext (India + global)
- Square POS, Lightspeed, QuickBooks (global, for UX patterns only)

For each app, identify:
1. Features they ALL have that this app lacks (table stakes we're missing)
2. Features that 3+ apps have (strong signal)
3. Differentiator features only 1-2 apps have (potential competitive edge)
4. UX patterns for common workflows (invoice creation, stock management,
   payment recording, returns) — what do they do better?

Cite your sources. State assumptions explicitly.

## Phase 2 — Audit existing product

I will provide source files on request. Start by listing which files you
need to see. Then review for:

1. **Data model issues** — missing fields, wrong types, missing indexes,
   normalization problems, referential integrity gaps
2. **Business logic flaws** — race conditions, rounding errors, double-counting,
   stock going negative without guard, tax miscalculation edge cases
3. **Security gaps** — injection, auth bypass, IDOR, missing permission checks
4. **Performance** — N+1 queries, missing pagination, unbounded queries
5. **Missing audit trail** — mutations without logging, no soft-delete where needed
6. **Test coverage gaps** — untested critical paths
7. **UX gaps** — compared to what you found in Phase 1 research

Present findings as:

| # | Issue | Severity | Evidence (file/line) | Fix | Block new feature? |
|---|-------|----------|---------------------|-----|-------------------|

Rank: Critical > High > Medium > Low.
Separate "must fix before building anything new" from "can defer".

## Then: Feature Recommendation

Based on Phase 1 research and Phase 2 audit, recommend the top 3 features
to build next, ranked by:
- Value to Indian SMB users (what makes them choose this over Vyapar/myBillBook)
- Implementation complexity (prefer high-value / low-complexity)
- Whether it fixes an existing gap vs. adds new capability

For each recommended feature, give:
- One-paragraph description of what it does and why it matters
- Which apps do it and how
- Estimated complexity (S/M/L/XL)
- Dependencies on audit fixes
</task>

<output_format>
1. Executive summary (max 10 lines)
2. Research findings — organized by feature category, with app-by-app comparison
3. Audit report (table format as specified above)
4. Top 3 feature recommendations with justification
5. Open questions — anything you need clarified before proceeding to design
</output_format>

<rules>
- Do not write code, schemas, or API designs in this phase.
- Do not propose replacing existing architecture decisions listed above.
- If a requirement is ambiguous, list your questions instead of guessing.
- Flag anything you could not verify rather than inventing it.
- Focus on India-specific needs: GST, TDS, e-invoicing, UPI, bank statement
  import, WhatsApp sharing — these matter more than global features.
</rules>
```
