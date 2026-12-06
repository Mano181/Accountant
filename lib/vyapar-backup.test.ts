import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { zipSync } from 'fflate'
import { readVyaparBackup, extractDatabase, VyaparBackupError, VYB_MAX_UNCOMPRESSED } from './vyapar-backup'
import { makeVyb, makeVypBytes, FIXTURE_GSTIN } from '../tests/vyb-fixture'

describe('readVyaparBackup', () => {
  it('reads parties, items and totals from a .vyb', async () => {
    const r = await readVyaparBackup(await makeVyb())
    expect(r.firmName).toBe('Test Firm')
    expect(r.userVersion).toBe(110)
    expect(r.backupRange).toEqual({ from: '2026-04-01', to: '2026-06-30' })
    expect(r.modifiedOn).toBe('2026-07-01')

    expect(r.totals.parties).toEqual({ receivable: '1300.00', payable: '2150.00', count: 5, customers: 2, suppliers: 2, both: 1 })
    const p = (n: string) => r.parties.find((x) => x.name === n)!
    expect(p('Party A')).toMatchObject({ type: 'CUSTOMER', direction: 'RECEIVABLE', amount: '1000.00', phone: '9876543210', gstin: FIXTURE_GSTIN, stateCode: '33', creditLimit: '5000.00' })
    expect(p('Party A').address).toBe('1 Test Street 600001')
    expect(p('Party B')).toMatchObject({ type: 'SUPPLIER', direction: 'PAYABLE', amount: '2000.00' })
    expect(p('Party C')).toMatchObject({ type: 'BOTH', direction: 'RECEIVABLE', stateCode: '34' })
    expect(p('Party E')).toMatchObject({ type: 'CUSTOMER', direction: 'NONE', stateCode: '33' })
    // a payable balance can't be a BOTH party's opening, so it is a supplier
    expect(p('Party F')).toMatchObject({ type: 'SUPPLIER', direction: 'PAYABLE' })
    expect(r.parties.find((x) => x.name === 'Party D')).toBeUndefined()
    expect(r.parties.find((x) => x.name === 'Category 1')).toBeUndefined()
    expect(r.skippedCounts).toEqual({ inactiveParties: 1, inactiveItems: 1, services: 1, nonParties: 1 })

    expect(r.totals.items).toEqual({ count: 6, qty: '19', negativeCount: 1, zeroCount: 1, noCostCount: 1, value: '620.00' })
    expect(r.totals.vyaparStockValue).toBe('220.00')
    const i = (n: string) => r.items.find((x) => x.name === n)!
    expect(i('Item X')).toMatchObject({ qty: '10', cost: '20', salePrice: '50', wholesalePrice: '45.00', hsn: '8536', gstRatePct: '18', lowStockAt: '3', unit: 'PCS', category: 'Cat 1' })
    expect(i('Item Y')).toMatchObject({ fileQty: '-2', qty: '0' })
    expect(i('Item Y').warnings.join()).toMatch(/Negative stock/)
    expect(i('Item Z').cost).toBe('')
    expect(i('Item Z').warnings.join()).toMatch(/No cost/)
    // tax-inclusive prices are converted to exclusive; SGST rows hold half the GST rate
    expect(i('Item W')).toMatchObject({ salePrice: '200', cost: '100', gstRatePct: '18' })
    expect(i('Item W').warnings.join()).toMatch(/included GST/)
    expect(i('Item V').unit).toBe('KGS')
    expect(i('Item U')).toMatchObject({ unit: 'PCS', cost: '10' })
    expect(i('Item U').warnings.join()).toMatch(/Coil/)

    expect(r.accounts).toEqual({ cashOpening: '100.50', banks: [{ name: 'Test Bank', opening: '2000.00' }] })
    expect(r.loans).toEqual([{ name: 'Loan 1', opening: '5000.00' }])
  })

  it('reads a bare .vyp too', async () => {
    const r = await readVyaparBackup(await makeVypBytes())
    expect(r.parties).toHaveLength(5)
  })
})

describe('refusing bad files', () => {
  const msg = async (b: Uint8Array) => { try { await readVyaparBackup(b); return '' } catch (e) { expect(e).toBeInstanceOf(VyaparBackupError); return (e as Error).message } }

  it('not a zip or SQLite', async () => {
    expect(await msg(new Uint8Array([1, 2, 3, 4, 5]))).toMatch(/not a Vyapar backup/)
    expect(await msg(new Uint8Array(0))).toMatch(/empty/)
    expect(await msg(new TextEncoder().encode('Party,Amount\nA,10\n'))).toMatch(/not a Vyapar backup/)
  })
  it('wrong user_version or a missing table', async () => {
    expect(await msg(await makeVyb({ userVersion: 99 }))).toMatch(/unsupported Vyapar version \(user_version 99\).*report import/)
    expect(await msg(await makeVyb({ dropTable: 'loan_accounts' }))).toMatch(/unsupported Vyapar version.*loan_accounts/)
  })
  it('a zip with two entries or a non-database entry', async () => {
    const db = await makeVypBytes()
    expect(await msg(zipSync({ 'a.vyp': db, 'b.vyp': db }))).toMatch(/more than one file/)
    expect(await msg(zipSync({ 'a.txt': new TextEncoder().encode('hello') }))).toMatch(/does not hold a Vyapar database/)
    expect(await msg(zipSync({ 'a.vyp': new TextEncoder().encode('not sqlite at all') }))).toMatch(/not a Vyapar database/)
  })
  it('a declared or actual size over the limit (zip bomb)', async () => {
    const big = new Uint8Array(VYB_MAX_UNCOMPRESSED + 1024)
    big.set(new TextEncoder().encode('SQLite format 3\0'))
    const zip = zipSync({ 'a.vyp': big }, { level: 9 })
    expect(zip.length).toBeLessThan(10 * 1024 * 1024)
    expect(await msg(zip)).toMatch(/too large/)
    expect(() => extractDatabase(new Uint8Array(11 * 1024 * 1024))).toThrow(/over 10 MB/)
  })
  it('a truncated file', async () => {
    const zip = await makeVyb()
    expect(await msg(zip.slice(0, Math.floor(zip.length / 2)))).not.toBe('')
    const db = await makeVypBytes()
    expect(await msg(db.slice(0, 2000))).not.toBe('')
  })
})

const REAL = process.env.VYB_SAMPLE_PATH
describe.skipIf(!REAL || !existsSync(REAL ?? ''))('real Vyapar backup (only when VYB_SAMPLE_PATH is set)', () => {
  it('is self-consistent', async () => {
    const r = await readVyaparBackup(new Uint8Array(readFileSync(REAL!)))
    const sum = (xs: string[]) => xs.reduce((t, x) => t + Number(x), 0)
    expect(r.totals.parties.count).toBe(r.parties.length)
    expect(sum(r.parties.filter((p) => p.direction === 'RECEIVABLE').map((p) => p.amount))).toBeCloseTo(Number(r.totals.parties.receivable), 2)
    expect(sum(r.parties.filter((p) => p.direction === 'PAYABLE').map((p) => p.amount))).toBeCloseTo(Number(r.totals.parties.payable), 2)
    expect(sum(r.items.map((i) => String(Number(i.qty) * Number(i.cost || 0))))).toBeCloseTo(Number(r.totals.items.value), 1)
    expect(Math.abs(Number(r.totals.items.value) - Number(r.totals.vyaparStockValue))).toBeLessThan(5)
    expect(r.parties.every((p) => p.type !== 'BOTH' || p.direction !== 'PAYABLE')).toBe(true)
  })
})
