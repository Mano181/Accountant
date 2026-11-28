/**
 * GSTR-3B computation.
 *
 * GSTR-3B is a monthly self-declaration return summarising:
 *   3.1  Outward taxable supplies (sales)
 *   4A   Eligible Input Tax Credit (ITC) from purchases
 *   6.1  Net tax payable
 *
 * This module computes values from invoices, credit notes,
 * purchases, and debit notes for a given calendar month.
 */

import Decimal from 'decimal.js'
import { prisma } from './db'
import { money } from './gst'

export interface TaxSplit {
  taxableValue: Decimal
  igst: Decimal
  cgst: Decimal
  sgst: Decimal
}

function zeroSplit(): TaxSplit {
  return {
    taxableValue: new Decimal(0),
    igst: new Decimal(0),
    cgst: new Decimal(0),
    sgst: new Decimal(0),
  }
}

function addSplit(a: TaxSplit, b: TaxSplit): TaxSplit {
  return {
    taxableValue: money(a.taxableValue.plus(b.taxableValue)),
    igst: money(a.igst.plus(b.igst)),
    cgst: money(a.cgst.plus(b.cgst)),
    sgst: money(a.sgst.plus(b.sgst)),
  }
}

function subSplit(a: TaxSplit, b: TaxSplit): TaxSplit {
  return {
    taxableValue: money(a.taxableValue.minus(b.taxableValue)),
    igst: money(a.igst.minus(b.igst)),
    cgst: money(a.cgst.minus(b.cgst)),
    sgst: money(a.sgst.minus(b.sgst)),
  }
}

export interface Gstr3bData {
  month: string // "YYYY-MM"

  // Table 3.1 — Outward supplies
  outwardB2B: TaxSplit         // 3.1(a) taxable B2B (has buyer GSTIN)
  outwardB2C: TaxSplit         // 3.1(a) taxable B2C (no buyer GSTIN)
  outwardTotal: TaxSplit       // 3.1(a) combined
  salesReturns: TaxSplit       // credit notes (reduces 3.1a)
  netOutward: TaxSplit         // outwardTotal - salesReturns

  // Table 4A(5) — ITC from purchases
  itcPurchases: TaxSplit       // 4A(5) all other ITC
  purchaseReturns: TaxSplit    // debit notes (reduces ITC)
  netItc: TaxSplit             // itcPurchases - purchaseReturns

  // Table 6.1 — Net tax payable
  netTaxPayable: {
    igst: Decimal
    cgst: Decimal
    sgst: Decimal
  }
}

export async function computeGstr3b(
  businessId: string,
  year: number,
  month: number, // 1-indexed
): Promise<Gstr3bData> {
  const from = new Date(Date.UTC(year, month - 1, 1))
  const to = new Date(Date.UTC(year, month, 1))
  const dateFilter = { gte: from, lt: to }

  const [invoices, creditNotes, purchases, debitNotes] = await Promise.all([
    prisma.invoice.findMany({
      where: { businessId, date: dateFilter, isGst: true, status: { not: 'CANCELLED' } },
      include: { party: { select: { gstin: true } } },
    }),
    prisma.creditNote.findMany({
      where: { businessId, date: dateFilter, isGst: true },
      select: { subTotal: true, cgstAmt: true, sgstAmt: true, igstAmt: true },
    }),
    prisma.purchase.findMany({
      where: { businessId, date: dateFilter, status: { not: 'CANCELLED' } },
      select: { subTotal: true, cgstAmt: true, sgstAmt: true, igstAmt: true },
    }),
    prisma.debitNote.findMany({
      where: { businessId, date: dateFilter, isGst: true },
      select: { subTotal: true, cgstAmt: true, sgstAmt: true, igstAmt: true },
    }),
  ])

  // 3.1(a) outward — split B2B vs B2C
  let outwardB2B = zeroSplit()
  let outwardB2C = zeroSplit()

  for (const inv of invoices) {
    const gstin = (inv.party as { gstin: string | null } | null)?.gstin ?? ''
    const split: TaxSplit = {
      taxableValue: money(inv.subTotal),
      igst: money(inv.igstAmt),
      cgst: money(inv.cgstAmt),
      sgst: money(inv.sgstAmt),
    }
    if (gstin.length === 15) {
      outwardB2B = addSplit(outwardB2B, split)
    } else {
      outwardB2C = addSplit(outwardB2C, split)
    }
  }

  const outwardTotal = addSplit(outwardB2B, outwardB2C)

  // Credit notes — reduce outward
  let salesReturns = zeroSplit()
  for (const cn of creditNotes) {
    salesReturns = addSplit(salesReturns, {
      taxableValue: money(cn.subTotal),
      igst: money(cn.igstAmt),
      cgst: money(cn.cgstAmt),
      sgst: money(cn.sgstAmt),
    })
  }

  const netOutward = subSplit(outwardTotal, salesReturns)

  // 4A(5) ITC from purchases
  let itcPurchases = zeroSplit()
  for (const pur of purchases) {
    itcPurchases = addSplit(itcPurchases, {
      taxableValue: money(pur.subTotal),
      igst: money(pur.igstAmt),
      cgst: money(pur.cgstAmt),
      sgst: money(pur.sgstAmt),
    })
  }

  // Debit notes — reduce ITC
  let purchaseReturns = zeroSplit()
  for (const dn of debitNotes) {
    purchaseReturns = addSplit(purchaseReturns, {
      taxableValue: money(dn.subTotal),
      igst: money(dn.igstAmt),
      cgst: money(dn.cgstAmt),
      sgst: money(dn.sgstAmt),
    })
  }

  const netItc = subSplit(itcPurchases, purchaseReturns)

  // 6.1 Net tax payable = outward tax − ITC
  const netTaxPayable = {
    igst: money(netOutward.igst.minus(netItc.igst)),
    cgst: money(netOutward.cgst.minus(netItc.cgst)),
    sgst: money(netOutward.sgst.minus(netItc.sgst)),
  }

  const monthStr = `${year}-${String(month).padStart(2, '0')}`

  return {
    month: monthStr,
    outwardB2B,
    outwardB2C,
    outwardTotal,
    salesReturns,
    netOutward,
    itcPurchases,
    purchaseReturns,
    netItc,
    netTaxPayable,
  }
}
