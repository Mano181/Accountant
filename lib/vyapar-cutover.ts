import Decimal from 'decimal.js'
import { prisma } from './db'
import { totalReceivable, totalPayable } from './balances'
import { accountBalances } from './accounts'
import { balanceSheet } from './reports'
import { verifyLedger } from './ledger'
import { todayIST } from './dates'
import { parseCutoverSummary, type CutoverFigures } from './vyapar-import'

export interface CutoverCheck {
  /** What the owner's Vyapar files and typed balances said at import (null where not given). */
  vyapar: CutoverFigures | null
  app: { receivable: string; payable: string; stockValue: string; cashBank: string }
  ledgerProblems: number
  balanceDifference: string
  balanced: boolean
  capital: string
}

/** The latest figure of each kind from the Vyapar imports, so a re-run that skipped a file doesn't blank it. */
async function latestFigures(businessId: string): Promise<CutoverFigures | null> {
  const logs = await prisma.auditLog.findMany({
    where: { businessId, action: 'vyapar.import' }, orderBy: { createdAt: 'desc' }, take: 10, select: { summary: true },
  })
  let out: CutoverFigures | null = null
  for (const l of logs) {
    const f = parseCutoverSummary(l.summary)
    if (!f) continue
    out = out ?? { ...f }
    for (const k of ['receivable', 'payable', 'stockValue', 'cashBank'] as const) if (out[k] === null) out[k] = f[k]
  }
  return out
}

export async function cutoverCheck(businessId: string): Promise<CutoverCheck> {
  const tomorrow = new Date(todayIST().getTime() + 86_400_000)
  const [vyapar, receivable, payable, stock, accounts, problems, sheet] = await Promise.all([
    latestFigures(businessId),
    totalReceivable(businessId),
    totalPayable(businessId),
    prisma.item.aggregate({ where: { businessId }, _sum: { stockValue: true } }),
    accountBalances(businessId),
    verifyLedger(businessId),
    balanceSheet(businessId, tomorrow),
  ])
  return {
    vyapar,
    app: {
      receivable: receivable.toFixed(2),
      payable: payable.toFixed(2),
      stockValue: new Decimal(stock._sum.stockValue?.toString() ?? 0).toFixed(2),
      cashBank: accounts.cash.plus(accounts.bank).toFixed(2),
    },
    ledgerProblems: problems.length,
    balanceDifference: sheet.difference.toFixed(2),
    balanced: sheet.balanced,
    capital: sheet.capital.toFixed(2),
  }
}
