/**
 * Fix "Used" payment-outs that were skipped during import.
 *
 * For 4 suppliers (Ensol, Radha, Sree, Sunward), the import created synthetic
 * linked PurchasePayments at purchase dates. The real payment dates/amounts are
 * in the "Used" Payment-out records of all_transactions.json.
 *
 * This script:
 *  1. Deletes synthetic linked payments for those 4 suppliers
 *  2. Resets purchase amountPaid = 0, status = UNPAID
 *  3. Applies "Used" payment-outs in date order (oldest purchase first)
 *  4. Creates new linked PurchasePayment records with actual dates
 *  5. Any leftover after all purchases are paid → unlinked advance
 *
 * Usage: DATABASE_URL=postgresql://accountant:accountant@localhost:5433/accountant npx tsx prisma/fix-used-payment-outs.ts
 */

import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import fs from 'fs'
import Decimal from 'decimal.js'

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! })
const prisma = new PrismaClient({ adapter })

function parseDate(s: string): Date {
  const [d, m, y] = s.split('/')
  return new Date(`${y}-${m}-${d}`)
}

function money(v: unknown): Decimal {
  return new Decimal(String(v).replace(/,/g, '') || '0')
}

function invoiceStatus(total: Decimal, paid: Decimal): 'PAID' | 'PARTIAL' | 'UNPAID' {
  if (paid.greaterThanOrEqualTo(total)) return 'PAID'
  if (paid.greaterThan(0)) return 'PARTIAL'
  return 'UNPAID'
}

const PARTY_NAMES = [
  'Ensol lighting',
  'Radha Electro company',
  'Sree Electricals Parrys',
  'sunward enterprises',
]

async function main() {
  // Load all_transactions.json
  const raw = JSON.parse(fs.readFileSync('Excelsheet/all_transactions.json', 'utf8'))
  const sheet: unknown[][] = Object.values(raw)[0] as unknown[][]
  const rows = sheet.slice(7) // skip headers

  // Build map: party name → sorted list of "Used" payment-outs
  const usedPaymentOuts = new Map<string, { date: Date; amount: Decimal; mode: string }[]>()
  for (const row of rows) {
    const party = String(row[1] ?? '').trim()
    const txtype = String(row[3] ?? '').trim()
    const status = String(row[6] ?? '').trim()
    const dateStr = String(row[0] ?? '').trim()
    const amt = money(row[8])
    const mode = String(row[9] ?? 'Cash').trim()

    if (txtype === 'Payment-out' && status === 'Used' && PARTY_NAMES.includes(party)) {
      if (!usedPaymentOuts.has(party)) usedPaymentOuts.set(party, [])
      usedPaymentOuts.get(party)!.push({ date: parseDate(dateStr), amount: amt, mode })
    }
  }

  // Sort by date
  for (const [, list] of usedPaymentOuts) {
    list.sort((a, b) => a.date.getTime() - b.date.getTime())
  }

  // Get business ID
  const business = await prisma.business.findFirst()
  if (!business) throw new Error('No business found')

  for (const partyName of PARTY_NAMES) {
    const payments = usedPaymentOuts.get(partyName) ?? []
    console.log(`\n=== ${partyName}: ${payments.length} Used payment-outs ===`)

    const party = await prisma.party.findFirst({
      where: { name: partyName, businessId: business.id },
    })
    if (!party) { console.log('  Party not found, skipping'); continue }

    // 1. Delete existing synthetic linked payments (purchaseId IS NOT NULL)
    const deleted = await prisma.purchasePayment.deleteMany({
      where: { partyId: party.id, businessId: business.id, purchaseId: { not: null } },
    })
    console.log(`  Deleted ${deleted.count} synthetic linked payments`)

    // 2. Reset all purchases to amountPaid=0, status=UNPAID
    const purchases = await prisma.purchase.findMany({
      where: { partyId: party.id, businessId: business.id },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    })
    await prisma.purchase.updateMany({
      where: { partyId: party.id, businessId: business.id },
      data: { amountPaid: '0', status: 'UNPAID' },
    })
    console.log(`  Reset ${purchases.length} purchases`)

    // 3. Apply payments using oldest-first allocation
    const queue = purchases.map(p => ({
      id: p.id,
      total: money(p.total),
      remaining: money(p.total),
    }))

    let totalCreated = 0
    let totalAdvance = new Decimal(0)

    for (const pay of payments) {
      let payRemaining = pay.amount
      const modeUpper = pay.mode.toUpperCase().replace(' ', '_') as 'CASH' | 'BANK' | 'UPI' | 'CHEQUE' | 'OTHER'
      const payMode = ['CASH','BANK','UPI','CHEQUE','OTHER'].includes(modeUpper) ? modeUpper : 'CASH'

      while (payRemaining.greaterThan(0) && queue.length > 0) {
        const oldest = queue[0]

        if (oldest.remaining.lessThanOrEqualTo(0)) {
          queue.shift()
          continue
        }

        const allocAmt = Decimal.min(oldest.remaining, payRemaining)

        await prisma.purchasePayment.create({
          data: {
            businessId: business.id,
            partyId: party.id,
            purchaseId: oldest.id,
            date: pay.date,
            amount: allocAmt.toFixed(2),
            mode: payMode as any,
            reference: null,
          },
        })
        totalCreated++

        oldest.remaining = oldest.remaining.minus(allocAmt)
        payRemaining = payRemaining.minus(allocAmt)

        if (oldest.remaining.lessThanOrEqualTo(0)) queue.shift()
      }

      // Leftover → unlinked advance
      if (payRemaining.greaterThan(0)) {
        await prisma.purchasePayment.create({
          data: {
            businessId: business.id,
            partyId: party.id,
            purchaseId: null,
            date: pay.date,
            amount: payRemaining.toFixed(2),
            mode: payMode as any,
            reference: null,
          },
        })
        totalAdvance = totalAdvance.plus(payRemaining)
        console.log(`  Leftover ₹${payRemaining.toFixed(2)} on ${pay.date.toLocaleDateString('en-IN')} → unlinked advance`)
      }
    }

    console.log(`  Created ${totalCreated} linked payment records`)
    if (totalAdvance.greaterThan(0)) console.log(`  Created unlinked advance total: ₹${totalAdvance.toFixed(2)}`)

    // 4. Update purchase amountPaid + status based on allocations
    const allLinked = await prisma.purchasePayment.findMany({
      where: { partyId: party.id, businessId: business.id, purchaseId: { not: null } },
      select: { purchaseId: true, amount: true },
    })
    const paidMap = new Map<string, Decimal>()
    for (const p of allLinked) {
      paidMap.set(p.purchaseId!, (paidMap.get(p.purchaseId!) ?? new Decimal(0)).plus(money(p.amount)))
    }

    for (const p of purchases) {
      const paid = paidMap.get(p.id) ?? new Decimal(0)
      const status = invoiceStatus(money(p.total), paid)
      await prisma.purchase.update({
        where: { id: p.id },
        data: { amountPaid: paid.toFixed(2), status },
      })
    }

    // Summary
    const outstanding = purchases.reduce((acc, p) => {
      const paid = paidMap.get(p.id) ?? new Decimal(0)
      return acc.plus(money(p.total)).minus(paid)
    }, new Decimal(0))
    console.log(`  Purchase outstanding (excl. opening+advance): ₹${outstanding.toFixed(2)}`)
  }

  console.log('\nDone.')
  await prisma.$disconnect()
}

main().catch(e => { console.error(e); process.exit(1) })
