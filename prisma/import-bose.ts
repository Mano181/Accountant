/**
 * Import Bose Electrical data from source XLS/JSON files.
 *
 * Usage:  DATABASE_URL=postgresql://... npx tsx prisma/import-bose.ts
 *
 * Requires: Excelsheet/ directory with source files.
 */

import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import XLSX from 'xlsx'
import fs from 'fs'

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! })
const prisma = new PrismaClient({ adapter })

// ── Helpers ──────────────────────────────────────────────────────────

function parseDate(s: string): Date {
  // DD/MM/YYYY → Date
  const [d, m, y] = s.split('/')
  return new Date(`${y}-${m}-${d}`)
}

function num(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0
  const n = parseFloat(String(v).replace(/,/g, ''))
  return isNaN(n) ? 0 : n
}

function str(v: unknown): string {
  if (v === null || v === undefined) return ''
  return String(v).trim()
}

/** Parse "0.00(0.0%)" → percentage number */
function parsePctField(v: unknown): number {
  const s = str(v)
  const m = s.match(/\(([0-9.]+)%\)/)
  return m ? parseFloat(m[1]) : 0
}

function invoiceStatus(total: number, paid: number): 'UNPAID' | 'PARTIAL' | 'PAID' {
  if (paid <= 0) return 'UNPAID'
  if (paid >= total) return 'PAID'
  return 'PARTIAL'
}

function paymentMode(s: string): 'CASH' | 'UPI' | 'BANK' | 'CHEQUE' | 'OTHER' {
  const lower = s.toLowerCase()
  if (lower.includes('cash')) return 'CASH'
  if (lower.includes('upi')) return 'UPI'
  if (lower.includes('bank') || lower.includes('neft') || lower.includes('rtgs')) return 'BANK'
  if (lower.includes('cheque') || lower.includes('check')) return 'CHEQUE'
  return 'OTHER'
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// ── Read source files ────────────────────────────────────────────────

const SALE_FILE = 'Excelsheet/Sale_Report_01-04-2026_to_31-03-2027.xls'
const PURCHASE_FILE = 'Excelsheet/Purchase_Report_01-04-2026_to_31-03-2027.xls'
const STOCK_FILE = 'Excelsheet/Stock_Detail_Report_01-04-2026_to_31-03-2027.xls'
const TRANSACTIONS_FILE = 'Excelsheet/all_transactions.json'
const PARTY_REPORT_FILE = 'Excelsheet/All_Party_Report_01-04-2026.xls'

function readXlsSheet(file: string, sheet: string): unknown[][] {
  const wb = XLSX.readFile(file)
  return XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1 }) as unknown[][]
}

function readTransactions(): unknown[][] {
  const data = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'))
  return data['All Transactions Report/Table 1']
}

// ── Main ─────────────────────────────────────────────────────────────

async function main() {
  console.log('Starting Bose Electrical import...\n')

  // ── 1. Create business ──
  const business = await prisma.business.create({
    data: {
      name: 'Bose Electrical',
      stateCode: '34', // Puducherry
      address: 'Karaikal',
      invoicePrefix: 'INV-',
      nextInvoiceNo: 1,
      nonGstPrefix: 'BOS-',
      nextNonGstNo: 1,
      estimatePrefix: 'EST-',
      nextEstimateNo: 1,
      creditNotePrefix: 'SR-',
      nextCreditNoteNo: 1,
      debitNotePrefix: 'DR-',
      nextDebitNoteNo: 1,
      loanPrefix: 'LOAN-',
      nextLoanNo: 1,
    },
  })
  console.log('Created business:', business.id)

  // ── 2. Upsert user + membership ──
  const user = await prisma.user.upsert({
    where: { email: 'owner@example.com' },
    update: {},
    create: {
      email: 'owner@example.com',
      name: 'Owner',
      passwordHash: '$2a$10$kIqR7BEqEKne5KPqnKvJp.0GGBMfzMdmOcLBjVV/gfvRCbFJMpNHW', // password123
    },
  })
  await prisma.membership.create({
    data: { userId: user.id, businessId: business.id, role: 'OWNER' },
  })
  console.log('Created user + membership')

  // ── Load all source data ──

  const saleReport = readXlsSheet(SALE_FILE, 'Sale Report')
  // Header at row 3: Date(0), Party Name(1), GSTIN(2), Order No(3), Invoice No(4),
  //   Transaction Type(5), Due Date(6), Payment Status(7), Total Amount(8),
  //   Received Amount(9), Balance Amount(10), Description(11), Cash(12)
  const saleItems = readXlsSheet(SALE_FILE, 'Sale Items')
  // Header at row 1: Date(0), Party Name(1), Invoice No(2), Item Name(3), Count(4),
  //   Item code(5), HSN/SAC(6), Quantity(7), Unit(8), Price/Unit(9), Discount(10), GST(11), Amount(12)

  const purchaseReport = readXlsSheet(PURCHASE_FILE, 'Purchase Report')
  // Header at row 2: Date(0), Party Name(1), GSTIN(2), Order No(3), Bill No(4),
  //   Transaction Type(5), Due Date(6), Payment Status(7), Total Amount(8),
  //   Payment Type(9), Paid Amount(10), Balance Amount(11), Description(12)
  const purchaseItems = readXlsSheet(PURCHASE_FILE, 'Purchase Items')
  // Header at row 0: Date(0), Party Name(1), Invoice No(2), Item Name(3), Count(4),
  //   Item code(5), HSN/SAC(6), Quantity(7), Unit(8), Price/Unit(9), Discount(10), GST(11), Amount(12)

  const stockReport = readXlsSheet(STOCK_FILE, 'Stock Detail Report')
  // Header at row 2: SL No(0), Item Name(1), Opening Quantity(2), Quantity In(3), Quantity Out(4), Closing Quantity(5)

  const allTxns = readTransactions()
  // Header at row 6: Date(0), Party Name(1), Category(2), Transaction Type(3), Ref No(4),
  //   Due Date(5), Payment Status(6), Description(7), Amount(8), Payment Type(9),
  //   Received Amount(10), Paid Amount(11), Balance Amount(12)
  const txnData = allTxns.slice(7).filter((r) => r[3]) // skip header rows, only rows with type

  const partyReportRows = readXlsSheet(PARTY_REPORT_FILE, 'All Parties Report')
  // Header at row 0: Party Name(0), Address(1), GSTIN(2), Receivable Balance(3), Payable Balance(4), Credit Limit(5)

  // ── 3. Build party map ──

  // Collect all party names from all sources
  const partyNames = new Map<string, { type: 'CUSTOMER' | 'SUPPLIER' | 'BOTH' }>()

  function addParty(name: string, role: 'CUSTOMER' | 'SUPPLIER') {
    const n = name.trim()
    if (!n) return
    const existing = partyNames.get(n.toLowerCase())
    if (!existing) {
      partyNames.set(n.toLowerCase(), { type: role })
    } else if (existing.type !== role && existing.type !== 'BOTH') {
      existing.type = 'BOTH'
    }
  }

  // From sale report
  for (let i = 5; i < saleReport.length - 2; i++) {
    const type = str(saleReport[i]?.[5])
    if (type === 'Sale' || type === 'Credit Note') {
      addParty(str(saleReport[i][1]), 'CUSTOMER')
    }
  }

  // From purchase report
  for (let i = 4; i < purchaseReport.length - 2; i++) {
    const type = str(purchaseReport[i]?.[5])
    if (type === 'Purchase' || type === 'Debit Note') {
      addParty(str(purchaseReport[i][1]), 'SUPPLIER')
    }
  }

  // From all transactions (Payment-in = customer, Payment-out = supplier)
  for (const r of txnData) {
    const type = str(r[3])
    const party = str(r[1])
    if (type === 'Payment-in') addParty(party, 'CUSTOMER')
    if (type === 'Payment-out') addParty(party, 'SUPPLIER')
    if (type === 'Estimate/Quotation' || type === 'Proforma Invoice') addParty(party, 'CUSTOMER')
  }

  // Preserve original casing — use first occurrence
  const partyOriginalName = new Map<string, string>()
  const allSources = [
    ...saleReport.slice(5, -2).map((r) => str(r?.[1])),
    ...purchaseReport.slice(4, -2).map((r) => str(r?.[1])),
    ...txnData.map((r) => str(r[1])),
  ]
  for (const name of allSources) {
    if (name && !partyOriginalName.has(name.toLowerCase())) {
      partyOriginalName.set(name.toLowerCase(), name)
    }
  }

  // Create parties
  const partyIdMap = new Map<string, string>() // lowercase name → party ID
  for (const [lowerName, { type }] of partyNames) {
    const displayName = partyOriginalName.get(lowerName) || lowerName
    const party = await prisma.party.create({
      data: { businessId: business.id, name: displayName, type },
    })
    partyIdMap.set(lowerName, party.id)
  }
  console.log(`Created ${partyIdMap.size} parties`)

  function getPartyId(name: string): string {
    const id = partyIdMap.get(name.trim().toLowerCase())
    if (!id) throw new Error(`Party not found: "${name}"`)
    return id
  }

  // ── 3b. Set opening balances from party report ──

  // Parse party report — data starts at row 2
  let openingBalanceCount = 0
  for (let i = 2; i < partyReportRows.length; i++) {
    const r = partyReportRows[i]
    const name = str(r?.[0])
    if (!name) continue

    const receivable = num(r[3])
    const payable = num(r[4])
    const balance = receivable > 0 ? receivable : payable < 0 ? payable : 0

    if (balance === 0) continue

    const partyId = partyIdMap.get(name.toLowerCase())
    if (!partyId) {
      console.warn(`  Opening balance: party "${name}" not found in import data, skipping`)
      continue
    }

    await prisma.party.update({
      where: { id: partyId },
      data: { openingBalance: String(round2(balance)) },
    })
    openingBalanceCount++
  }
  console.log(`Set ${openingBalanceCount} opening balances`)

  // ── 4. Build item map ──

  // Collect items from stock report
  const itemMap = new Map<string, { stockQty: number }>()
  for (let i = 4; i < stockReport.length - 1; i++) {
    const name = str(stockReport[i]?.[1])
    if (!name || name === 'Total') continue
    itemMap.set(name.toLowerCase(), { stockQty: num(stockReport[i][5]) })
  }

  // Collect HSN codes from sale items and purchase items
  const itemHsnMap = new Map<string, string>() // lowercase name → hsn
  const itemGstMap = new Map<string, number>() // lowercase name → gst %
  // Track latest price: { salePrice, purchasePrice, saleDate, purchaseDate }
  const itemPrices = new Map<
    string,
    { salePrice?: number; saleDateNum?: number; purchasePrice?: number; purchaseDateNum?: number }
  >()

  function dateNum(s: string): number {
    // DD/MM/YYYY → YYYYMMDD number for comparison
    const [d, m, y] = s.split('/')
    return parseInt(y) * 10000 + parseInt(m) * 100 + parseInt(d)
  }

  // Sale items (data from row 2)
  for (let i = 2; i < saleItems.length; i++) {
    const r = saleItems[i]
    if (!r || !r[0]) continue
    const name = str(r[3])
    if (!name) continue
    const lower = name.toLowerCase()

    const hsn = str(r[6])
    if (hsn && !itemHsnMap.has(lower)) itemHsnMap.set(lower, hsn)

    const gst = parsePctField(r[11])
    if (gst > 0) itemGstMap.set(lower, gst)

    const rate = num(r[9])
    const dn = dateNum(str(r[0]))
    const existing = itemPrices.get(lower)
    if (!existing || !existing.saleDateNum || dn > existing.saleDateNum) {
      itemPrices.set(lower, { ...existing, salePrice: rate, saleDateNum: dn })
    }

    // Ensure item exists in map
    if (!itemMap.has(lower)) itemMap.set(lower, { stockQty: 0 })
  }

  // Purchase items (data from row 1)
  for (let i = 1; i < purchaseItems.length; i++) {
    const r = purchaseItems[i]
    if (!r || !r[0]) continue
    const name = str(r[3])
    if (!name) continue
    const lower = name.toLowerCase()

    const hsn = str(r[6])
    if (hsn && !itemHsnMap.has(lower)) itemHsnMap.set(lower, hsn)

    const gst = parsePctField(r[11])
    if (gst > 0 && !itemGstMap.has(lower)) itemGstMap.set(lower, gst)

    const rate = num(r[9])
    const dn = dateNum(str(r[0]))
    const existing = itemPrices.get(lower)
    if (!existing || !existing.purchaseDateNum || dn > existing.purchaseDateNum) {
      itemPrices.set(lower, { ...existing, purchasePrice: rate, purchaseDateNum: dn })
    }

    if (!itemMap.has(lower)) itemMap.set(lower, { stockQty: 0 })
  }

  // Preserve original casing for items
  const itemOriginalName = new Map<string, string>()
  for (let i = 2; i < saleItems.length; i++) {
    const name = str(saleItems[i]?.[3])
    if (name && !itemOriginalName.has(name.toLowerCase())) {
      itemOriginalName.set(name.toLowerCase(), name)
    }
  }
  for (let i = 1; i < purchaseItems.length; i++) {
    const name = str(purchaseItems[i]?.[3])
    if (name && !itemOriginalName.has(name.toLowerCase())) {
      itemOriginalName.set(name.toLowerCase(), name)
    }
  }
  for (let i = 4; i < stockReport.length - 1; i++) {
    const name = str(stockReport[i]?.[1])
    if (name && name !== 'Total' && !itemOriginalName.has(name.toLowerCase())) {
      itemOriginalName.set(name.toLowerCase(), name)
    }
  }

  // Create items in DB
  const itemIdMap = new Map<string, string>() // lowercase name → item ID
  for (const [lower, { stockQty }] of itemMap) {
    const displayName = itemOriginalName.get(lower) || lower
    const prices = itemPrices.get(lower)
    const item = await prisma.item.create({
      data: {
        businessId: business.id,
        name: displayName,
        hsnCode: itemHsnMap.get(lower) || null,
        gstRatePct: String(itemGstMap.get(lower) || 0),
        salePrice: String(prices?.salePrice || 0),
        purchasePrice: prices?.purchasePrice != null ? String(prices.purchasePrice) : null,
        stockQty: String(stockQty),
        unit: 'PCS',
      },
    })
    itemIdMap.set(lower, item.id)
  }
  console.log(`Created ${itemIdMap.size} items`)

  function getItemId(name: string): string | null {
    return itemIdMap.get(name.trim().toLowerCase()) || null
  }

  // ── 5. Build sale line index (Invoice No → lines) ──

  const saleLineIndex = new Map<string, unknown[][]>()
  for (let i = 2; i < saleItems.length; i++) {
    const r = saleItems[i]
    if (!r || !r[0]) continue
    const invNo = str(r[2])
    if (!invNo) continue
    if (!saleLineIndex.has(invNo)) saleLineIndex.set(invNo, [])
    saleLineIndex.get(invNo)!.push(r)
  }

  // ── 6. Build purchase line index (sequential) ──

  // Group purchase items by date+party (sequential order)
  const purchaseItemRows: unknown[][] = []
  for (let i = 1; i < purchaseItems.length; i++) {
    if (purchaseItems[i] && purchaseItems[i][0]) purchaseItemRows.push(purchaseItems[i])
  }

  // Build purchase headers list
  interface PurchaseHeader {
    date: string
    party: string
    type: string
    billNo: string
    total: number
    paid: number
    dueDate: string
    status: string
    gstin: string
  }
  const purchaseHeaders: PurchaseHeader[] = []
  for (let i = 4; i < purchaseReport.length; i++) {
    const r = purchaseReport[i]
    const type = str(r?.[5])
    if (type !== 'Purchase' && type !== 'Debit Note') continue
    purchaseHeaders.push({
      date: str(r[0]),
      party: str(r[1]),
      type,
      billNo: str(r[4]),
      total: num(r[8]),
      paid: num(r[10]),
      dueDate: str(r[6]),
      status: str(r[7]),
      gstin: str(r[2]),
    })
  }

  // Sequential item assignment
  let piIdx = 0
  const purchaseLineMap: unknown[][][] = [] // purchaseLineMap[headerIndex] = [items]
  for (let h = 0; h < purchaseHeaders.length; h++) {
    const hdr = purchaseHeaders[h]
    const lines: unknown[][] = []
    while (
      piIdx < purchaseItemRows.length &&
      str(purchaseItemRows[piIdx][0]) === hdr.date &&
      str(purchaseItemRows[piIdx][1]) === hdr.party
    ) {
      lines.push(purchaseItemRows[piIdx])
      piIdx++
    }
    purchaseLineMap.push(lines)
  }

  // ── 7. Import invoices ──

  let invoiceCount = 0
  let linkedPaymentCount = 0
  let maxInvNo = 0
  let maxNonGstNo = 0

  for (let i = 5; i < saleReport.length; i++) {
    const r = saleReport[i]
    if (str(r?.[5]) !== 'Sale') continue

    const invNo = str(r[4])
    const partyName = str(r[1])
    const date = parseDate(str(r[0]))
    const dueDate = str(r[6]) ? parseDate(str(r[6])) : null
    const total = num(r[8])
    const received = num(r[9])
    const cashAmt = num(r[12])
    const partyId = getPartyId(partyName)

    // Determine if GST invoice (INV- prefix) or non-GST (BOS- prefix)
    const isGst = invNo.startsWith('INV-')
    const numPart = parseInt(invNo.replace(/^(INV-|BOS-)/, ''))
    if (isGst && numPart > maxInvNo) maxInvNo = numPart
    if (!isGst && numPart > maxNonGstNo) maxNonGstNo = numPart

    // Build line items
    const lines = saleLineIndex.get(invNo) || []
    const lineData = lines.map((li) => {
      const itemName = str(li[3])
      const qty = num(li[7])
      const rate = num(li[9])
      const discountPct = parsePctField(li[10])
      const gstPct = parsePctField(li[11])
      const taxableValue = round2(qty * rate * (1 - discountPct / 100))
      const gstAmt = round2(taxableValue * gstPct / 100)
      // Puducherry is intra-state (stateCode 34)
      const cgst = round2(gstAmt / 2)
      const sgst = round2(gstAmt / 2)
      const lineTotal = round2(taxableValue + gstAmt)

      return {
        itemId: getItemId(itemName),
        description: itemName,
        hsnCode: itemHsnMap.get(itemName.toLowerCase()) || null,
        qty: String(qty),
        unit: str(li[8]) || 'PCS',
        rate: String(rate),
        discountPct: String(discountPct),
        gstRatePct: String(gstPct),
        taxableValue: String(taxableValue),
        cgstAmt: String(cgst),
        sgstAmt: String(sgst),
        igstAmt: '0',
        lineTotal: String(lineTotal),
      }
    })

    // Compute invoice-level totals from lines
    const subTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.taxableValue), 0))
    const cgstTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.cgstAmt), 0))
    const sgstTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.sgstAmt), 0))
    const lineTotalSum = round2(lineData.reduce((s, l) => s + parseFloat(l.lineTotal), 0))
    const roundOff = round2(total - lineTotalSum)

    const invoice = await prisma.invoice.create({
      data: {
        businessId: business.id,
        partyId,
        number: invNo,
        isGst,
        date,
        dueDate,
        placeOfSupplyState: '34',
        isInterState: false,
        subTotal: String(subTotal),
        discountAmt: '0',
        cgstAmt: String(cgstTotal),
        sgstAmt: String(sgstTotal),
        igstAmt: '0',
        roundOff: String(roundOff),
        total: String(total),
        amountPaid: String(received),
        status: invoiceStatus(total, received),
        lines: { create: lineData },
      },
    })

    // Create linked payment if amountPaid > 0
    if (received > 0) {
      await prisma.payment.create({
        data: {
          businessId: business.id,
          invoiceId: invoice.id,
          partyId,
          date,
          amount: String(received),
          mode: cashAmt > 0 ? 'CASH' : 'OTHER',
          reference: null,
        },
      })
      linkedPaymentCount++
    }

    invoiceCount++
  }
  console.log(`Imported ${invoiceCount} invoices with ${linkedPaymentCount} linked payments`)

  // ── 8. Import credit notes ──

  let creditNoteCount = 0
  let maxCrNo = 0
  for (let i = 5; i < saleReport.length; i++) {
    const r = saleReport[i]
    if (str(r?.[5]) !== 'Credit Note') continue

    const cnNo = str(r[4])
    const partyName = str(r[1])
    const date = parseDate(str(r[0]))
    const total = num(r[8])
    const partyId = getPartyId(partyName)

    const numPart = parseInt(cnNo.replace(/^SR-/, ''))
    if (numPart > maxCrNo) maxCrNo = numPart

    const lines = saleLineIndex.get(cnNo) || []
    const lineData = lines.map((li) => {
      const itemName = str(li[3])
      const qty = num(li[7])
      const rate = num(li[9])
      const gstPct = parsePctField(li[11])
      const taxableValue = round2(qty * rate)
      const gstAmt = round2(taxableValue * gstPct / 100)
      const cgst = round2(gstAmt / 2)
      const sgst = round2(gstAmt / 2)
      const lineTotal = round2(taxableValue + gstAmt)

      return {
        description: itemName,
        hsnCode: itemHsnMap.get(itemName.toLowerCase()) || null,
        qty: String(qty),
        unit: str(li[8]) || 'PCS',
        rate: String(rate),
        gstRatePct: String(gstPct),
        taxableValue: String(taxableValue),
        cgstAmt: String(cgst),
        sgstAmt: String(sgst),
        igstAmt: '0',
        lineTotal: String(lineTotal),
      }
    })

    const subTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.taxableValue), 0))
    const cgstTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.cgstAmt), 0))
    const sgstTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.sgstAmt), 0))

    await prisma.creditNote.create({
      data: {
        businessId: business.id,
        partyId,
        number: cnNo,
        date,
        isGst: false,
        isInterState: false,
        subTotal: String(subTotal),
        cgstAmt: String(cgstTotal),
        sgstAmt: String(sgstTotal),
        igstAmt: '0',
        total: String(total),
        lines: { create: lineData },
      },
    })
    creditNoteCount++
  }
  console.log(`Imported ${creditNoteCount} credit notes`)

  // ── 9. Import purchases ──

  let purchaseCount = 0
  let linkedPurchasePaymentCount = 0
  // Track bill numbers to ensure uniqueness per party
  const usedBillNos = new Map<string, Set<string>>() // partyId → set of billNos

  for (let h = 0; h < purchaseHeaders.length; h++) {
    const hdr = purchaseHeaders[h]
    if (hdr.type !== 'Purchase') continue

    const partyId = getPartyId(hdr.party)
    const date = parseDate(hdr.date)
    const dueDate = hdr.dueDate ? parseDate(hdr.dueDate) : null

    // Generate bill number
    let billNo = hdr.billNo
    if (!billNo) {
      billNo = `PUR-${purchaseCount + 1}`
    }
    // Ensure uniqueness
    if (!usedBillNos.has(partyId)) usedBillNos.set(partyId, new Set())
    const partyBills = usedBillNos.get(partyId)!
    let suffix = 0
    let finalBillNo = billNo
    while (partyBills.has(finalBillNo)) {
      suffix++
      finalBillNo = `${billNo}-${suffix}`
    }
    partyBills.add(finalBillNo)

    const lines = purchaseLineMap[h] || []
    const lineData = lines.map((li) => {
      const itemName = str(li[3])
      const qty = num(li[7])
      const rate = num(li[9])
      const gstPct = parsePctField(li[11])
      const taxableValue = round2(qty * rate)
      const gstAmt = round2(taxableValue * gstPct / 100)
      const cgst = round2(gstAmt / 2)
      const sgst = round2(gstAmt / 2)
      const lineTotal = round2(taxableValue + gstAmt)

      return {
        itemId: getItemId(itemName),
        description: itemName,
        hsnCode: itemHsnMap.get(itemName.toLowerCase()) || null,
        qty: String(qty),
        unit: str(li[8]) || 'PCS',
        rate: String(rate),
        gstRatePct: String(gstPct),
        taxableValue: String(taxableValue),
        cgstAmt: String(cgst),
        sgstAmt: String(sgst),
        igstAmt: '0',
        lineTotal: String(lineTotal),
      }
    })

    const subTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.taxableValue), 0))
    const cgstTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.cgstAmt), 0))
    const sgstTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.sgstAmt), 0))
    const lineTotalSum = round2(lineData.reduce((s, l) => s + parseFloat(l.lineTotal), 0))
    const roundOff = round2(hdr.total - lineTotalSum)

    const purchase = await prisma.purchase.create({
      data: {
        businessId: business.id,
        partyId,
        billNo: finalBillNo,
        date,
        dueDate,
        isInterState: false,
        subTotal: String(subTotal),
        cgstAmt: String(cgstTotal),
        sgstAmt: String(sgstTotal),
        igstAmt: '0',
        roundOff: String(roundOff),
        total: String(hdr.total),
        amountPaid: String(hdr.paid),
        status: invoiceStatus(hdr.total, hdr.paid),
        lines: { create: lineData },
      },
    })

    // Create linked purchase payment if paid > 0
    if (hdr.paid > 0) {
      await prisma.purchasePayment.create({
        data: {
          businessId: business.id,
          purchaseId: purchase.id,
          partyId,
          date,
          amount: String(hdr.paid),
          mode: 'CASH',
          reference: null,
        },
      })
      linkedPurchasePaymentCount++
    }

    purchaseCount++
  }
  console.log(
    `Imported ${purchaseCount} purchases with ${linkedPurchasePaymentCount} linked purchase payments`,
  )

  // ── 10. Import debit notes ──

  let debitNoteCount = 0
  let maxDrNo = 0
  for (let h = 0; h < purchaseHeaders.length; h++) {
    const hdr = purchaseHeaders[h]
    if (hdr.type !== 'Debit Note') continue

    const partyId = getPartyId(hdr.party)
    const date = parseDate(hdr.date)

    // Debit notes don't have a ref no in Purchase Report, generate one
    debitNoteCount++
    const dnNo = `DR-${1010 + debitNoteCount}`
    const numPart = 1010 + debitNoteCount
    if (numPart > maxDrNo) maxDrNo = numPart

    const lines = purchaseLineMap[h] || []
    const lineData = lines.map((li) => {
      const itemName = str(li[3])
      const qty = num(li[7])
      const rate = num(li[9])
      const gstPct = parsePctField(li[11])
      const taxableValue = round2(qty * rate)
      const gstAmt = round2(taxableValue * gstPct / 100)
      const cgst = round2(gstAmt / 2)
      const sgst = round2(gstAmt / 2)
      const lineTotal = round2(taxableValue + gstAmt)

      return {
        description: itemName,
        hsnCode: itemHsnMap.get(itemName.toLowerCase()) || null,
        qty: String(qty),
        unit: str(li[8]) || 'PCS',
        rate: String(rate),
        gstRatePct: String(gstPct),
        taxableValue: String(taxableValue),
        cgstAmt: String(cgst),
        sgstAmt: String(sgst),
        igstAmt: '0',
        lineTotal: String(lineTotal),
      }
    })

    const subTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.taxableValue), 0))
    const cgstTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.cgstAmt), 0))
    const sgstTotal = round2(lineData.reduce((s, l) => s + parseFloat(l.sgstAmt), 0))

    await prisma.debitNote.create({
      data: {
        businessId: business.id,
        partyId,
        number: dnNo,
        date,
        isGst: false,
        isInterState: false,
        subTotal: String(subTotal),
        cgstAmt: String(cgstTotal),
        sgstAmt: String(sgstTotal),
        igstAmt: '0',
        total: String(hdr.total),
        lines: { create: lineData },
      },
    })
  }
  console.log(`Imported ${debitNoteCount} debit notes`)

  // ── 11. Import expenses ──

  let expenseCount = 0
  for (const r of txnData) {
    if (str(r[3]) !== 'Expense') continue

    const date = parseDate(str(r[0]))
    const category = str(r[2]) || 'General'
    const amount = num(r[8])
    const mode = paymentMode(str(r[9]))

    await prisma.expense.create({
      data: {
        businessId: business.id,
        date,
        category,
        amount: String(amount),
        mode,
      },
    })
    expenseCount++
  }

  // Processing Fee as expense
  for (const r of txnData) {
    if (str(r[3]) !== 'Processing Fee Txn') continue

    const date = parseDate(str(r[0]))
    const category = str(r[2]) || 'Loan Processing Fee'
    const amount = num(r[8])

    await prisma.expense.create({
      data: {
        businessId: business.id,
        date,
        category,
        amount: String(amount),
        mode: 'BANK',
      },
    })
    expenseCount++
  }
  console.log(`Imported ${expenseCount} expenses`)

  // ── 12. Import estimates ──

  let estimateCount = 0
  let maxEstNo = 0
  for (const r of txnData) {
    const type = str(r[3])
    if (type !== 'Estimate/Quotation' && type !== 'Proforma Invoice') continue

    const partyName = str(r[1])
    if (!partyName) continue
    const partyId = getPartyId(partyName)
    const date = parseDate(str(r[0]))
    const refNo = str(r[4])
    const total = num(r[8])

    // Use ref no or generate
    let estNo = refNo
    if (!estNo) {
      estimateCount++
      estNo = `EST-${1010 + estimateCount}`
    }
    const numMatch = estNo.match(/\d+/)
    if (numMatch) {
      const n = parseInt(numMatch[0])
      if (n > maxEstNo) maxEstNo = n
    }

    await prisma.estimate.create({
      data: {
        businessId: business.id,
        partyId,
        number: estNo,
        date,
        isGst: false,
        isInterState: false,
        subTotal: String(total),
        discountAmt: '0',
        cgstAmt: '0',
        sgstAmt: '0',
        igstAmt: '0',
        roundOff: '0',
        total: String(total),
        lines: {
          create: [
            {
              description: type === 'Proforma Invoice' ? 'Proforma items' : 'Estimate items',
              qty: '1',
              rate: String(total),
              taxableValue: String(total),
              cgstAmt: '0',
              sgstAmt: '0',
              igstAmt: '0',
              lineTotal: String(total),
            },
          ],
        },
      },
    })
    estimateCount++
  }
  console.log(`Imported ${estimateCount} estimates`)

  // ── 13. Import loans + EMI payments ──

  // Group EMI/Processing Fee by loan name
  // Categories: "Interest payment for Mano", "Interest payment for Mythily",
  //   "Interest payment for Bous Electrical", "Loan Processing fee for IOB"
  const loanNames = new Map<string, { emiRows: typeof txnData }>()

  for (const r of txnData) {
    const type = str(r[3])
    if (type !== 'Emi Txn') continue

    const cat = str(r[2])
    const lenderMatch = cat.match(/Interest payment for (.+)/i)
    if (!lenderMatch) continue
    const lender = lenderMatch[1]

    if (!loanNames.has(lender)) loanNames.set(lender, { emiRows: [] })
    loanNames.get(lender)!.emiRows.push(r)
  }

  let loanCount = 0
  let loanMaxNo = 0
  for (const [lender, { emiRows }] of loanNames) {
    loanCount++
    const loanNo = `LOAN-${1010 + loanCount}`
    const numPart = 1010 + loanCount
    if (numPart > loanMaxNo) loanMaxNo = numPart

    // First EMI date as disbursal date
    const dates = emiRows.map((r) => parseDate(str(r[0])))
    const disbursalDate = dates.reduce((a, b) => (a < b ? a : b))

    // Total paid
    const totalPaid = emiRows.reduce((s, r) => s + num(r[11]), 0)

    const loan = await prisma.loan.create({
      data: {
        businessId: business.id,
        number: loanNo,
        lenderName: lender,
        principalAmt: '0', // unknown
        interestRate: '0',
        disbursalDate,
        status: 'ACTIVE',
        payments: {
          create: emiRows
            .filter((r) => num(r[11]) > 0)
            .map((r) => ({
              date: parseDate(str(r[0])),
              amount: String(num(r[11])),
              type: 'EMI' as const,
              mode: 'BANK' as const,
            })),
        },
      },
    })
  }
  console.log(`Imported ${loanCount} loans`)

  // ── 14. Import 333 "Unused" Payment-in as unlinked Payment records ──

  let advancePaymentCount = 0
  for (const r of txnData) {
    if (str(r[3]) !== 'Payment-in') continue
    if (str(r[6]) !== 'Unused') continue

    const partyName = str(r[1])
    if (!partyName) continue
    const partyId = getPartyId(partyName)
    const date = parseDate(str(r[0]))
    const amount = num(r[10]) || num(r[8])
    const refNo = str(r[4])
    const desc = str(r[7])

    await prisma.payment.create({
      data: {
        businessId: business.id,
        invoiceId: null,
        partyId,
        date,
        amount: String(amount),
        mode: paymentMode(desc || str(r[9])),
        reference: refNo || null,
      },
    })
    advancePaymentCount++
  }
  console.log(`Imported ${advancePaymentCount} advance payments (Payment-in)`)

  // ── 15. Import 65 "Unused" Payment-out as unlinked PurchasePayment records ──

  let advancePurchasePaymentCount = 0
  for (const r of txnData) {
    if (str(r[3]) !== 'Payment-out') continue
    if (str(r[6]) !== 'Unused') continue

    const partyName = str(r[1])
    if (!partyName) continue
    const partyId = getPartyId(partyName)
    const date = parseDate(str(r[0]))
    const amount = num(r[11]) || num(r[8])
    const desc = str(r[7])

    await prisma.purchasePayment.create({
      data: {
        businessId: business.id,
        purchaseId: null,
        partyId,
        date,
        amount: String(amount),
        mode: paymentMode(desc || str(r[9])),
        reference: null,
      },
    })
    advancePurchasePaymentCount++
  }
  console.log(`Imported ${advancePurchasePaymentCount} advance payments (Payment-out)`)

  // ── 16. Update counters ──

  await prisma.business.update({
    where: { id: business.id },
    data: {
      nextInvoiceNo: maxInvNo + 1,
      nextNonGstNo: maxNonGstNo > 0 ? maxNonGstNo + 1 : 1,
      nextEstimateNo: maxEstNo + 1,
      nextCreditNoteNo: maxCrNo + 1,
      nextDebitNoteNo: maxDrNo + 1,
      nextLoanNo: loanMaxNo + 1,
    },
  })
  console.log('Updated counters')

  // ── Summary ──
  console.log('\n=== Import complete ===')
  console.log(`Business: ${business.name} (${business.id})`)
  console.log(`Parties: ${partyIdMap.size}`)
  console.log(`Items: ${itemIdMap.size}`)
  console.log(`Invoices: ${invoiceCount}`)
  console.log(`Linked payments (sale): ${linkedPaymentCount}`)
  console.log(`Credit notes: ${creditNoteCount}`)
  console.log(`Purchases: ${purchaseCount}`)
  console.log(`Linked payments (purchase): ${linkedPurchasePaymentCount}`)
  console.log(`Debit notes: ${debitNoteCount}`)
  console.log(`Expenses: ${expenseCount}`)
  console.log(`Estimates: ${estimateCount}`)
  console.log(`Loans: ${loanCount}`)
  console.log(`Advance payments in: ${advancePaymentCount}`)
  console.log(`Advance payments out: ${advancePurchasePaymentCount}`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
