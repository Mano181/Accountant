'use client'

import { factorOf, priceIn, rateIn, stockText, switchUnit, unitsFor } from '@/lib/units'
import { useState, useActionState, useEffect } from 'react'
import { useFormGuard } from '@/components/use-form-guard'
import Link from 'next/link'
import { Plus, Trash2, WifiOff, ArrowLeftRight } from 'lucide-react'
import { idleState, type ActionState } from '@/lib/action-result'
import { GST_STATES, GST_RATES } from '@/lib/states'
import { stateLabel } from '@/lib/states'
import { computeInvoice, isInterState, formatINR, formatRupees } from '@/lib/gst'
import { Button, Field, Input, Select, Textarea, Card, CardHeader, FormError, HelpHint } from './ui'
import { PartyPicker, type PickerParty } from './party-picker'
import { BarcodeScanner } from './barcode-scanner'
import { ItemSearchInput, type CatalogItem } from './item-search-input'
import { getOfflineDb } from '@/lib/offline-db'
import { SplitSaveButton } from './split-save-button'
import { PaymentNow } from './payment-now'
import { DraftBanner, useFormDraft } from './draft-recovery'
import { handleLineEntryKey, LineEntryHint } from './line-entry'
import { BillProfit, LineHint, useLastRates, useShowProfit } from './bill-hints'

interface ItemOption {
  id: string
  name: string
  barcode?: string
  hsnCode: string
  unit: string
  packUnit?: string
  packSize?: string
  packPrice?: string
  salePrice: string
  wholesalePrice?: string
  gstRatePct: string
  stockQty: string
  /** Cost per unit, sent to the owner only ('' when not known). */
  cost?: string
}

interface PartyOption {
  id: string
  name: string
  stateCode: string | null
  priceLevel?: 'RETAIL' | 'WHOLESALE'
}

export interface InvoiceDefaultValues {
  partyId: string
  date: string
  dueDate: string
  placeOfSupplyState: string
  isGst: boolean
  notes: string
  ewayBillNo?: string
  lines: Omit<LineRow, 'key' | 'rateMode' | 'totalIncTax'>[]
}

interface InvoiceFormProps {
  /** The invoice being edited, so its own rates are not offered back as the last ones. */
  invoiceId?: string
  /** The sale order this invoice bills; the order's progress follows the invoice. */
  saleOrderId?: string
  /** The estimate this invoice converts; it is marked accepted when the invoice is saved. */
  estimateId?: string
  /** Delivery challans this invoice bills (comma-separated ids); they are marked Billed when it is saved. */
  challanIds?: string
  /** Create screens only: split save button, "Received now" and draft recovery. */
  splitSave?: boolean
  /** Show "Save & new" among the save choices. */
  saveAndNew?: boolean
  /** Money accounts, for "Received now" (account picker appears when there is more than one). */
  accounts?: { id: string; name: string }[]
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  parties: PartyOption[]
  items: ItemOption[]
  businessStateCode: string
  businessId: string
  /** True when the business has a GSTIN (GST-registered). */
  businessHasGstin?: boolean
  today: string
  defaultValues?: InvoiceDefaultValues
  /** Starts a blank invoice for this customer (`?party=`). */
  initialPartyId?: string
  partyOutstanding?: Record<string, string>
  /** Credit limit and current dues for customers who have a limit (new invoices only). */
  creditInfo?: Record<string, { limit: number; due: number }>
  defaultPaymentTermsDays?: number | null
}

interface LineRow {
  key: number
  itemId: string
  description: string
  hsnCode: string
  qty: string
  unit: string
  rate: string
  discountPct: string
  gstRatePct: string
  /** 'rate' = enter price excl. tax (default); 'total' = enter tax-inclusive total, rate is back-calculated */
  rateMode: 'rate' | 'total'
  /** Tax-inclusive total entered by user when rateMode === 'total' */
  totalIncTax: string
}

let nextKey = 1

function blankRow(): LineRow {
  return {
    key: nextKey++,
    itemId: '',
    description: '',
    hsnCode: '',
    qty: '1',
    unit: 'PCS',
    rate: '',
    discountPct: '0',
    gstRatePct: '18',
    rateMode: 'rate',
    totalIncTax: '',
  }
}

/**
 * Back-calculate the per-unit rate (excl. tax) from a tax-inclusive line total.
 * lineTotal = qty × rate × (1 − disc/100) × (1 + gst/100)
 * => rate = lineTotal / (qty × (1 − disc/100) × (1 + gst/100))
 */
function rateFromTotal(totalIncTax: string, qty: string, discountPct: string, gstRatePct: string, isGst: boolean): string {
  const t = parseFloat(totalIncTax)
  const q = parseFloat(qty) || 1
  const d = parseFloat(discountPct) || 0
  const g = isGst ? (parseFloat(gstRatePct) || 0) : 0
  if (!t || q === 0) return ''
  const rate = t / (q * (1 - d / 100) * (1 + g / 100))
  return isNaN(rate) || !isFinite(rate) ? '' : rate.toFixed(2)
}

export function InvoiceForm({ invoiceId, saleOrderId, estimateId, challanIds, splitSave, saveAndNew, accounts, action, parties, items, businessStateCode, businessId, businessHasGstin, today, defaultValues, initialPartyId, partyOutstanding, creditInfo, defaultPaymentTermsDays }: InvoiceFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const formRef = useFormGuard()
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  const [isOnline, setIsOnline] = useState(true)
  const [savedOffline, setSavedOffline] = useState(false)

  useEffect(() => {
    setIsOnline(navigator.onLine)
    const goOnline = () => setIsOnline(true)
    const goOffline = () => setIsOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [])

  const [partyId, setPartyId] = useState(defaultValues?.partyId ?? initialPartyId ?? '')
  const [placeOfSupply, setPlaceOfSupply] = useState(
    defaultValues?.placeOfSupplyState ?? parties.find((p) => p.id === initialPartyId)?.stateCode ?? businessStateCode,
  )
  const [invoiceDate, setInvoiceDate] = useState(defaultValues?.date ?? today)
  const isOldDate = (() => {
    if (!invoiceDate) return false
    return Date.now() - new Date(invoiceDate).getTime() > 60 * 24 * 60 * 60 * 1000
  })()
  const [lines, setLines] = useState<LineRow[]>(
    defaultValues?.lines.map((l) => ({ ...l, key: nextKey++, rateMode: 'rate' as const, totalIncTax: '' })) ?? [blankRow()]
  )
  const [isGst, setIsGst] = useState(defaultValues?.isGst ?? true)
  const [ewayBillNo, setEwayBillNo] = useState(defaultValues?.ewayBillNo ?? '')

  // Draft recovery (new, blank invoices only): autosave to localStorage, offer to restore on reopen
  type InvoiceDraft = {
    partyId: string; placeOfSupply: string; isGst: boolean; ewayBillNo: string
    date: string; dueDate: string; notes: string; lines: Omit<LineRow, 'key'>[]
  }
  const fieldValue = (name: string) => (formRef.current?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? ''
  const draft = useFormDraft<InvoiceDraft>({
    storageKey: `draft:${businessId}:invoice`,
    enabled: Boolean(splitSave) && !defaultValues,
    formRef,
    collect: () => ({
      partyId, placeOfSupply, isGst, ewayBillNo,
      date: fieldValue('date'), dueDate: fieldValue('dueDate'), notes: fieldValue('notes'),
      lines: lines.map((l) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== 'key')) as Omit<LineRow, 'key'>),
    }),
    isEmpty: (v) => !v.partyId && v.lines.every((l) => l.description.trim() === '' && l.rate === '') && !v.notes,
    deps: [partyId, placeOfSupply, isGst, ewayBillNo, lines],
  })
  useEffect(() => { if (state.status === 'error') draft.resave() }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  function restoreDraft() {
    const v = draft.pending
    if (!v) return
    setPartyId(v.partyId)
    setPlaceOfSupply(v.placeOfSupply)
    setIsGst(v.isGst)
    setEwayBillNo(v.ewayBillNo)
    setInvoiceDate(v.date || today)
    setPriceLevel(parties.find((p) => p.id === v.partyId)?.priceLevel ?? 'RETAIL')
    setLines(v.lines.length ? v.lines.map((l) => ({ ...l, key: nextKey++ })) : [blankRow()])
    for (const [name, value] of [['date', v.date], ['dueDate', v.dueDate], ['notes', v.notes]] as const) {
      const el = formRef.current?.elements.namedItem(name) as HTMLInputElement | null
      if (el && value !== undefined) el.value = value
    }
    draft.restored()
  }
  const draftBanner = draft.pending ? <DraftBanner onRestore={restoreDraft} onDiscard={draft.discard} /> : null

  const interState = isInterState(businessStateCode, placeOfSupply)

  // Items created from a line this session join the catalogue for the later rows
  const [createdItems, setCreatedItems] = useState<CatalogItem[]>([])
  // Map items to CatalogItem shape (salePrice → price)
  const catalogItems: CatalogItem[] = [...items.map((i) => ({
    id: i.id,
    name: i.name,
    hsnCode: i.hsnCode,
    unit: i.unit,
    packUnit: i.packUnit,
    packSize: i.packSize,
    packPrice: i.packPrice,
    price: i.salePrice,
    wholesalePrice: i.wholesalePrice ?? '',
    gstRatePct: i.gstRatePct,
    stockQty: i.stockQty,
    barcode: i.barcode ?? '',
  })), ...createdItems]

  // Wholesale customers get an item's wholesale price when it has one; everyone else the sale price
  type Level = 'RETAIL' | 'WHOLESALE'
  const [priceLevel, setPriceLevel] = useState<Level>(
    parties.find((p) => p.id === (defaultValues?.partyId ?? initialPartyId))?.priceLevel ?? 'RETAIL',
  )
  const priceFor = (it: CatalogItem, level: Level = priceLevel, unit = it.unit) => priceIn(it, unit, level)

  // What this customer last paid for each item, else what anyone did
  const lastRates = useLastRates(partyId, invoiceId)
  /** The last rate, restated for the unit on the line (last sold by the box, now loose). */
  const lastFor = (item: CatalogItem | undefined, unit: string) => {
    const last = item && (lastRates.party[item.id] ?? lastRates.anyone[item.id])
    return last && { ...last, rate: rateIn(last.rate, last.unitFactor, factorOf(item, unit)) }
  }
  /** An item with no price of its own starts at the last rate, unless that was on the other kind of bill. */
  const startPrice = (it: CatalogItem) => {
    const last = lastFor(it, it.unit)
    const usable = last && (last.isGst === isGst || Number(it.gstRatePct) === 0)
    return Number(priceFor(it)) > 0 || !usable ? { rate: priceFor(it) } : { rate: last.rate, discountPct: last.discountPct }
  }

  // Cost and profit: only the owner's page is sent costs
  const costs = new Map(items.map((i) => [i.id, i.cost]))
  /** Cost of one of the line's unit: a box costs as much as the loose units in it. */
  const costFor = (l: LineRow) => {
    const cost = costs.get(l.itemId)
    return cost ? String(Number(cost) * Number(factorOf(catalogItems.find((i) => i.id === l.itemId), l.unit))) : ''
  }
  const seesCost = items.some((i) => i.cost !== undefined)
  const [showProfit, setShowProfit] = useShowProfit()

  // Barcode scanning: add the scanned item, or bump its quantity if it is already on the bill
  const [scanning, setScanning] = useState(false)
  const [scanMsg, setScanMsg] = useState('')
  function addScanned(code: string) {
    setScanning(false)
    const it = catalogItems.find((i) => i.barcode && i.barcode === code)
    if (!it) { setScanMsg(`No item has barcode ${code}.`); return }
    setScanMsg(`Added ${it.name}.`)
    setLines((prev) => {
      const same = prev.findIndex((l) => l.itemId === it.id)
      if (same >= 0) {
        return prev.map((l, i) => (i === same ? { ...l, qty: String((parseFloat(l.qty) || 0) + 1) } : l))
      }
      const blank = prev.findIndex((l) => l.description.trim() === '' && l.rate === '')
      const base = blank >= 0 ? prev[blank] : blankRow()
      const row = { ...base, itemId: it.id, description: it.name, hsnCode: it.hsnCode, unit: it.unit, ...startPrice(it), gstRatePct: it.gstRatePct, qty: '1' }
      return blank >= 0 ? prev.map((l, i) => (i === blank ? row : l)) : [...prev, row]
    })
  }

  const filledLines = lines.filter((l) => l.description.trim() !== '' && l.rate !== '')
  const totals = computeInvoice(
    filledLines.map((l) => ({
      qty: Number(l.qty) || 0,
      rate: Number(l.rate) || 0,
      discountPct: Number(l.discountPct) || 0,
      gstRatePct: isGst ? Number(l.gstRatePct) || 0 : 0,
    })),
    interState,
  )

  function updateLine(key: number, patch: Partial<LineRow>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }

  function removeLine(key: number) {
    setLines((prev) => prev.filter((l) => l.key !== key))
  }

  function addLine() {
    setLines((prev) => [...prev, blankRow()])
  }

  function copyRow(from: LineRow, toKey: number) {
    setLines((prev) => prev.map((l) => (l.key === toKey ? { ...from, key: l.key } : l)))
  }

  function handlePartyChange(id: string, picked?: PickerParty) {
    setPartyId(id)
    const party = id === '' ? undefined : (parties.find((p) => p.id === id) ?? picked)
    setPlaceOfSupply(party?.stateCode ?? businessStateCode)

    // Moving to a customer on a different price level re-prices the lines still at the old level's price
    const next: Level = (parties.find((p) => p.id === id)?.priceLevel ?? 'RETAIL') as Level
    if (next !== priceLevel) {
      setLines((prev) =>
        prev.map((l) => {
          const item = catalogItems.find((i) => i.id === l.itemId)
          if (!item || l.rateMode !== 'rate' || l.rate !== priceFor(item, priceLevel, l.unit)) return l
          return { ...l, rate: priceFor(item, next, l.unit) }
        }),
      )
      setPriceLevel(next)
    }
  }

  const submittableLines = filledLines.map((l) => ({
    itemId: l.itemId || undefined,
    description: l.description,
    hsnCode: l.hsnCode || undefined,
    qty: Number(l.qty),
    unit: l.unit,
    rate: Number(l.rate),
    discountPct: Number(l.discountPct),
    gstRatePct: Number(l.gstRatePct),
  }))

  const taxHint = interState
    ? `Different state — IGST applies.`
    : `Same state as your business — CGST + SGST apply.`

  // Goods (anything not a 99xxxx service code) above ₹50,000 usually need an e-way bill
  const needsEway =
    isGst && totals.total.greaterThan(50000) && filledLines.some((l) => !(l.hsnCode || '').startsWith('99'))
  // A registered business normally charges GST; a non-GST bill is for exempt or nil-rated goods
  const billOfSupplyWarning =
    !isGst &&
    Boolean(businessHasGstin) &&
    filledLines.some((l) => Number(catalogItems.find((i) => i.id === l.itemId)?.gstRatePct ?? 0) > 0)

  const taxDesc = isGst
    ? `Tax shown as ${interState ? 'IGST' : 'CGST + SGST'} for ${stateLabel(placeOfSupply)}.`
    : 'No GST on this bill.'

  async function handleOfflineSubmit(e: React.FormEvent<HTMLFormElement>) {
    if (isOnline) return // let React Server Action handle it normally
    e.preventDefault()

    const fd = new FormData(e.currentTarget)
    const draftId = crypto.randomUUID()
    const draft = {
      id: draftId,
      tempNumber: `DRAFT-${Date.now()}`,
      createdAt: Date.now(),
      status: 'pending' as const,
      payload: {
        partyId: (fd.get('partyId') as string) || undefined,
        placeOfSupplyState: fd.get('placeOfSupplyState') as string,
        date: fd.get('date') as string,
        dueDate: (fd.get('dueDate') as string) || undefined,
        isGst: fd.get('isGst') as string,
        lines: fd.get('lines') as string,
        notes: (fd.get('notes') as string) || undefined,
        ewayBillNo: (fd.get('ewayBillNo') as string) || undefined,
        saleOrderId: (fd.get('saleOrderId') as string) || undefined,
        challanIds: (fd.get('challanIds') as string) || undefined,
        businessId,
        clientId: draftId, // idempotency key: a retried sync can't create a duplicate
      },
    }

    const db = getOfflineDb()
    await db.drafts.add(draft)

    // Request Background Sync if SW supports it
    try {
      const reg = await navigator.serviceWorker?.ready
      await (reg as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } }).sync?.register('invoice-create')
    } catch {
      // SW not available (dev mode / browser unsupported) — manual sync via indicator
    }

    window.dispatchEvent(new CustomEvent('offline-queue-changed'))
    setSavedOffline(true)
  }

  if (savedOffline) {
    return (
      <div className="rounded-xl border border-line bg-surface p-8 text-center grid gap-3">
        <div className="text-3xl">📋</div>
        <h2 className="text-base font-semibold">Invoice saved offline</h2>
        <p className="text-sm text-muted">
          It will be submitted automatically when your connection returns.
          You can also tap <strong>pending</strong> in the header to sync manually.
        </p>
        <Link href="/invoices" className="mt-2 text-sm text-brand hover:underline">
          Back to invoices
        </Link>
      </div>
    )
  }

  return (
    <form ref={formRef} action={formAction} data-status={state.status} onSubmit={handleOfflineSubmit} className="grid gap-5">
      {!isOnline && (
        <div className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          <WifiOff className="h-4 w-4 shrink-0" />
          You&apos;re offline. The invoice will be saved locally and synced when you reconnect.
        </div>
      )}
      {errors?.lines && <FormError message={errors.lines} />}
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />

      <input type="hidden" name="lines" value={JSON.stringify(submittableLines)} />
      <input type="hidden" name="isGst" value={isGst ? 'true' : 'false'} />
      {saleOrderId && <input type="hidden" name="saleOrderId" value={saleOrderId} />}
      {estimateId && <input type="hidden" name="estimateId" value={estimateId} />}
      {challanIds && <input type="hidden" name="challanIds" value={challanIds} />}
      {draftBanner}

      {/* Details card */}
      <Card className="p-5">
        <div className="grid gap-4">
          <Field label="Customer" htmlFor="partyId" error={errors?.partyId}>
            <PartyPicker
              id="partyId"
              parties={parties}
              value={partyId}
              onChange={handlePartyChange}
              noneLabel="Walk-in / Cash sale"
              kind="CUSTOMER"
            />
            {partyId && partyOutstanding?.[partyId] && (
              <p className="mt-1 text-xs text-warning">
                Outstanding: ₹{partyOutstanding[partyId]}
              </p>
            )}
            {(() => {
              const credit = partyId ? creditInfo?.[partyId] : undefined
              if (!credit || credit.due + totals.total.toNumber() <= credit.limit) return null
              return (
                <p className="mt-1 text-xs text-danger" role="alert">
                  This bill takes them over their credit limit of ₹{credit.limit.toLocaleString('en-IN')} (they owe ₹{credit.due.toLocaleString('en-IN')} already).
                </p>
              )
            })()}
          </Field>

          <Field
            label={<>Place of supply<HelpHint text="The state where the goods are delivered or the service is used. If it differs from your state, IGST applies instead of CGST + SGST." /></>}
            htmlFor="placeOfSupplyState"
            error={errors?.placeOfSupplyState}
            hint={taxHint}
          >
            <Select
              id="placeOfSupplyState"
              name="placeOfSupplyState"
              value={placeOfSupply}
              onChange={(e) => setPlaceOfSupply(e.target.value)}
            >
              {GST_STATES.map((s) => (
                <option key={s.code} value={s.code}>{s.code} - {s.name}</option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Invoice date" htmlFor="date" error={errors?.date} required>
              <Input
                id="date"
                name="date"
                type="date"
                defaultValue={defaultValues?.date ?? today}
                required
                onChange={(e) => setInvoiceDate(e.target.value)}
              />
              {isOldDate && (
                <p className="mt-1 text-xs text-warning">
                  Date is more than 60 days ago — confirm the GST period has not been filed.
                </p>
              )}
            </Field>
            <Field
              label={<>E-way bill no.<HelpHint text="Goods worth more than ₹50,000 moved by road normally need an e-way bill from the GST portal. Enter its 12-digit number here and it prints on the invoice. Optional." /></>}
              htmlFor="ewayBillNo"
              error={errors?.ewayBillNo}
              hint={needsEway && !ewayBillNo ? 'This invoice is above ₹50,000. If the goods are moving, generate an e-way bill and enter its number.' : 'Optional.'}
            >
              <Input
                id="ewayBillNo"
                name="ewayBillNo"
                inputMode="numeric"
                maxLength={12}
                value={ewayBillNo}
                onChange={(e) => setEwayBillNo(e.target.value.replace(/\D/g, ''))}
              />
            </Field>
            <Field label="Due date" htmlFor="dueDate" error={errors?.dueDate} hint="Optional.">
              <Input id="dueDate" name="dueDate" type="date" defaultValue={defaultValues?.dueDate ?? (defaultPaymentTermsDays ? (() => { const d = new Date(invoiceDate || today); d.setDate(d.getDate() + defaultPaymentTermsDays); return d.toISOString().slice(0, 10) })() : '')} />
            </Field>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isGst}
              onChange={(e) => setIsGst(e.target.checked)}
              className="accent-brand"
            />
            <span className="whitespace-nowrap font-medium">GST invoice</span>
            <span className="text-muted">
              {isGst
                ? 'Numbered in your GST invoice series, with tax.'
                : 'Non-GST bill: no tax, numbered in its own series and left out of GST reports.'}
            </span>
          </label>
          {billOfSupplyWarning && (
            <p className="text-sm text-warning" role="alert">
              You are registered for GST, and some items on this bill normally carry GST. A non-GST bill is only for
              exempt or nil-rated goods. Check with your CA before issuing it.
            </p>
          )}
        </div>
      </Card>

      {/* Items card */}
      <Card>
        <CardHeader
          title="Items"
          description={taxDesc}
          action={
            <Button type="button" variant="secondary" size="sm" onClick={() => { setScanMsg(''); setScanning(true) }}>
              Scan barcode
            </Button>
          }
        />
        {scanMsg && <p className="px-4 py-1 text-xs text-muted" role="status">{scanMsg}</p>}
        {scanning && <BarcodeScanner onScan={addScanned} onClose={() => setScanning(false)} />}
        <div
          className="overflow-x-auto"
          onKeyDown={(e) => handleLineEntryKey(e, { lines, addLine, copyRow })}
        >
          {/* Column headers */}
          <div className="hidden items-center gap-2 border-b border-line bg-canvas px-3 py-1.5 text-xs font-medium text-muted md:flex md:min-w-[720px]">
            <span className="min-w-[200px] flex-1">Description</span>
            <span className="w-16 text-center">Qty</span>
            <span className="w-24 text-center">Unit</span>
            <span className="w-24 text-center flex items-center justify-center gap-1">
              Rate
              <button
                type="button"
                title="Toggle all rows between rate and total (incl. tax) entry"
                className="text-muted hover:text-brand"
                onClick={() => {
                  const newMode = lines[0]?.rateMode === 'rate' ? 'total' as const : 'rate' as const
                  setLines((prev) => prev.map((l) => {
                    if (newMode === 'total') {
                      const q = parseFloat(l.qty) || 1
                      const r = parseFloat(l.rate) || 0
                      const d = parseFloat(l.discountPct) || 0
                      const g = isGst ? (parseFloat(l.gstRatePct) || 0) : 0
                      const lineTotal = q * r * (1 - d / 100) * (1 + g / 100)
                      return { ...l, rateMode: newMode, totalIncTax: r ? lineTotal.toFixed(2) : '' }
                    }
                    return { ...l, rateMode: newMode, totalIncTax: '' }
                  }))
                }}
              >
                <ArrowLeftRight className="h-3 w-3" />
              </button>
            </span>
            <span className="w-16 text-center">Disc%</span>
            <span className="w-24 text-center">GST%</span>
            <span className="w-20 text-center">HSN</span>
            <span className="w-24 text-right">Amount</span>
            <span className="w-8" />
          </div>

          {/* Rows */}
          {lines.map((line) => {
            const item = catalogItems.find((i) => i.id === line.itemId)
            const totalBilled = lines
              .filter((l) => l.itemId === line.itemId && line.itemId !== '')
              .reduce((acc, l) => acc + (Number(l.qty) || 0) * Number(factorOf(item, l.unit)), 0)
            const showStockWarning = item && totalBilled > Number(item.stockQty)
            const stockTitle = item
              ? `${stockText(item.stockQty, item)} in stock${showStockWarning ? ` — ${totalBilled} ${item.unit} on this invoice` : ''}`
              : undefined

            const lineIdx = filledLines.findIndex((fl) => fl.key === line.key)
            const lineTotals = lineIdx >= 0 ? totals.lines[lineIdx] : null

            return (
              <div key={line.key} data-line-row={line.key} className="flex flex-wrap items-start gap-x-2 gap-y-2 border-b border-line px-3 py-3 last:border-b-0 md:flex-nowrap md:py-1.5 md:min-w-[720px]">
                <div className="min-w-0 basis-full md:min-w-[200px] md:flex-1 md:basis-auto">
                  <ItemSearchInput
                    items={catalogItems}
                    description={line.description}
                    itemId={line.itemId}
                    onDescriptionChange={(desc) => updateLine(line.key, { description: desc })}
                    onItemPick={(picked) =>
                      updateLine(line.key, {
                        itemId: picked.id,
                        description: picked.name,
                        hsnCode: picked.hsnCode,
                        unit: picked.unit,
                        ...startPrice(picked),
                        gstRatePct: picked.gstRatePct,
                      })
                    }
                    onItemClear={() => updateLine(line.key, { itemId: '' })}
                    onItemCreated={(it) => setCreatedItems((c) => [...c, it])}
                    placeholder={stockTitle ?? 'Search items or type description…'}
                  />
                  {line.itemId && (
                    <LineHint
                      last={lastFor(item, line.unit)}
                      lastIsOwn={line.itemId in lastRates.party}
                      rate={line.rate}
                      discountPct={line.discountPct}
                      // With no GST on the item, the kind of bill makes no difference to its rate
                      isGst={Number(line.gstRatePct) === 0 ? (lastFor(item, line.unit)?.isGst ?? isGst) : isGst}
                      onUse={(last) => updateLine(line.key, { rate: last.rate, discountPct: last.discountPct, rateMode: 'rate', totalIncTax: '' })}
                      cost={seesCost && showProfit ? costFor(line) : undefined}
                      taxable={lineTotals?.taxableValue.toString()}
                      qty={line.qty}
                    />
                  )}
                </div>
                <label className="flex w-[29%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">Qty</span>
                <Input
                  data-line-field="qty"
                  className="!w-full shrink-0 text-center md:!w-16"
                  type="number"
                  step="0.001"
                  min="0"
                  value={line.qty}
                  onChange={(e) => {
                    const qty = e.target.value
                    if (line.rateMode === 'total' && line.totalIncTax) {
                      updateLine(line.key, { qty, rate: rateFromTotal(line.totalIncTax, qty, line.discountPct, line.gstRatePct, isGst) })
                    } else {
                      updateLine(line.key, { qty })
                    }
                  }}
                />
                </label>
                <label className="flex w-[31%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">Unit</span>
                <Select
                  className="!w-full shrink-0 md:!w-24"
                  value={line.unit}
                  onChange={(e) => updateLine(line.key, switchUnit(item, line, e.target.value, priceLevel))}
                >
                  {unitsFor(item, line.unit).map((u) => <option key={u} value={u}>{u}</option>)}
                </Select>
                </label>
                <label className="flex w-[32%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">Rate</span>
                {line.rateMode === 'rate' ? (
                  <Input
                    data-line-field="rate"
                    className="!w-full shrink-0 text-right md:!w-24"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Rate"
                    value={line.rate}
                    onChange={(e) => updateLine(line.key, { rate: e.target.value })}
                  />
                ) : (
                  <Input
                    data-line-field="rate"
                    className="!w-full shrink-0 text-right md:!w-24"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Total"
                    value={line.totalIncTax}
                    onChange={(e) => {
                      const totalIncTax = e.target.value
                      const rate = rateFromTotal(totalIncTax, line.qty, line.discountPct, line.gstRatePct, isGst)
                      updateLine(line.key, { totalIncTax, rate })
                    }}
                  />
                )}
                </label>
                <label className="flex w-[29%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">Disc %</span>
                <Input
                  className="!w-full shrink-0 text-center md:!w-16"
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={line.discountPct}
                  onChange={(e) => {
                    const discountPct = e.target.value
                    if (line.rateMode === 'total' && line.totalIncTax) {
                      updateLine(line.key, { discountPct, rate: rateFromTotal(line.totalIncTax, line.qty, discountPct, line.gstRatePct, isGst) })
                    } else {
                      updateLine(line.key, { discountPct })
                    }
                  }}
                />
                </label>
                <label className="flex w-[31%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">GST</span>
                <Select
                  className="!w-full shrink-0 md:!w-24"
                  value={line.gstRatePct}
                  disabled={!isGst}
                  onChange={(e) => {
                    const gstRatePct = e.target.value
                    if (line.rateMode === 'total' && line.totalIncTax) {
                      updateLine(line.key, { gstRatePct, rate: rateFromTotal(line.totalIncTax, line.qty, line.discountPct, gstRatePct, isGst) })
                    } else {
                      updateLine(line.key, { gstRatePct })
                    }
                  }}
                >
                  {GST_RATES.map((r) => <option key={r} value={String(r)}>{r}%</option>)}
                </Select>
                </label>
                <label className="flex w-[32%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">HSN</span>
                <Input
                  className="!w-full shrink-0 md:!w-20"
                  maxLength={10}
                  value={line.hsnCode}
                  onChange={(e) => updateLine(line.key, { hsnCode: e.target.value })}
                />
                </label>
                <div className="flex basis-full items-center justify-between md:contents">
                  <span className="text-sm money md:w-24 md:shrink-0 md:self-center md:text-right">
                    <span className="mr-1 text-xs text-muted md:hidden">Amount</span>
                    {lineTotals ? `₹${formatINR(lineTotals.lineTotal)}` : '—'}
                  </span>
                  {lines.length > 1 ? (
                    <button
                      type="button"
                      aria-label="Remove this row"
                      className="flex h-11 w-11 shrink-0 items-center justify-center text-muted hover:text-danger md:h-auto md:w-8 md:self-center"
                      onClick={() => removeLine(line.key)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  ) : (
                    <span className="hidden w-8 shrink-0 md:block" />
                  )}
                </div>
              </div>
            )
          })}

          {/* Add row — below items */}
          <div className="px-3 py-2">
            <Button type="button" variant="ghost" size="sm" onClick={addLine}>
              <Plus className="h-4 w-4" /> Add row
            </Button>
          </div>
          <LineEntryHint />
        </div>
      </Card>

      {/* Notes + Totals */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-4">
          <Field label="Notes" htmlFor="notes" hint="Printed at the bottom of the invoice.">
            <Textarea id="notes" name="notes" placeholder="Terms, delivery details…" defaultValue={defaultValues?.notes ?? ''} />
          </Field>
        </Card>

        <Card className="p-4">
          <h3 className="mb-3 text-sm font-semibold">Totals</h3>
          <div className="grid gap-1 text-sm">
            <div className="flex justify-between">
              <span className="text-muted">Taxable value</span>
              <span className="money">₹{formatINR(totals.subTotal)}</span>
            </div>
            {totals.discountAmt.greaterThan(0) && (
              <div className="flex justify-between">
                <span className="text-muted">Discount given</span>
                <span className="money">−₹{formatINR(totals.discountAmt)}</span>
              </div>
            )}
            {isGst && (
              interState ? (
                <div className="flex justify-between">
                  <span className="text-muted">IGST</span>
                  <span className="money">₹{formatINR(totals.igstAmt)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between">
                    <span className="text-muted">CGST</span>
                    <span className="money">₹{formatINR(totals.cgstAmt)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">SGST</span>
                    <span className="money">₹{formatINR(totals.sgstAmt)}</span>
                  </div>
                </>
              )
            )}
            {!totals.roundOff.isZero() && (
              <div className="flex justify-between">
                <span className="text-muted">Round off<HelpHint text="Rounds the total to the nearest rupee. The small difference is shown here so the books still add up." /></span>
                <span className="money">{formatRupees(totals.roundOff)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-line pt-1 font-semibold text-base">
              <span>Total</span>
              <span className="money">₹{formatINR(totals.total)}</span>
            </div>
          </div>

          {seesCost && filledLines.length > 0 && (
            <BillProfit
              show={showProfit}
              onShow={setShowProfit}
              lines={filledLines.map((l, i) => ({ taxable: totals.lines[i].taxableValue.toString(), qty: l.qty || '0', cost: costFor(l) }))}
            />
          )}

          {splitSave && (
            <PaymentNow kind="received" total={totals.total.toFixed(2)} accounts={accounts} error={errors?.receivedAmount ?? errors?.splits} />
          )}
          {splitSave ? (
            <SplitSaveButton
              storageKey="split-save:invoice"
              options={[...(saveAndNew ? ['new' as const] : []), 'print', 'whatsapp']}
              pending={pending}
              disabled={filledLines.length === 0}
              saveLabel={isGst ? 'Create invoice' : 'Create bill'}
            />
          ) : (
            <Button type="submit" className="mt-4 w-full" disabled={pending || filledLines.length === 0}>
              {pending ? 'Saving…' : defaultValues && !splitSave ? 'Save changes' : isGst ? 'Create invoice' : 'Create bill'}
            </Button>
          )}
          {filledLines.length === 0 && (
            <p className="mt-1 text-xs text-muted text-center">
              Add a description and rate to at least one row.
            </p>
          )}
        </Card>
      </div>
    </form>
  )
}
