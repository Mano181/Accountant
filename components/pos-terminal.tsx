'use client'

import { useReducer, useCallback, useEffect, useState } from 'react'
import Decimal from 'decimal.js'
import { computeInvoice, formatINR, isInterState } from '@/lib/gst'
import { completePOSSaleAction } from '@/app/(pos)/pos/actions'
import { switchUnit, type PricedItem } from '@/lib/units'
import { PartyPicker } from './party-picker'
import { Button } from './ui'
import { toast } from 'sonner'
import { PosItemSearch, type POSItem } from './pos-item-search'
import { PosCart } from './pos-cart'
import { PosPaymentPanel } from './pos-payment-panel'
import { PosReceipt } from './pos-receipt'

// ---- Types ----

export interface CartLine {
  key: number
  itemId: string
  name: string
  hsnCode: string | null
  unit: string
  qty: number
  rate: number
  discountPct: number
  gstRatePct: number
  /** In the loose unit. */
  stockQty: number
  /** Its units and prices, to switch between loose and the box. Missing on bills held before this existed. */
  item?: PricedItem
}

export interface Tender {
  mode: 'CASH' | 'UPI'
  amount: number
  reference?: string
}

export interface InvoiceTotals {
  subTotal: Decimal
  discountAmt: Decimal
  cgstAmt: Decimal
  sgstAmt: Decimal
  igstAmt: Decimal
  roundOff: Decimal
  total: Decimal
  lines: { taxableValue: Decimal; cgstAmt: Decimal; sgstAmt: Decimal; igstAmt: Decimal; lineTotal: Decimal }[]
}

export interface POSReceiptData {
  business: { name: string; address: string | null; phone: string | null; gstin: string | null }
  invoice: {
    id: string
    number: string
    date: string
    isGst: boolean
    isInterState: boolean
    partyName: string | null
    subTotal: string
    discountAmt: string
    cgstAmt: string
    sgstAmt: string
    igstAmt: string
    roundOff: string
    total: string
    lines: {
      description: string
      hsnCode: string | null
      qty: string
      unit: string
      rate: string
      discountPct: string
      gstRatePct: string
      taxableValue: string
      cgstAmt: string
      sgstAmt: string
      igstAmt: string
      lineTotal: string
    }[]
    payments: { mode: string; amount: number }[]
    change: number
  }
}

// ---- State ----

interface POSState {
  lines: CartLine[]
  nextKey: number
  paymentStep: 'cart' | 'payment' | 'receipt'
  tenders: Tender[]
  completedReceipt: POSReceiptData | null
  isProcessing: boolean
  error: string | null
}

type POSAction =
  | { type: 'ADD_ITEM'; item: POSItem }
  | { type: 'SET_QTY'; key: number; qty: number }
  | { type: 'SET_RATE'; key: number; rate: number }
  | { type: 'SET_DISCOUNT'; key: number; pct: number }
  | { type: 'SET_UNIT'; key: number; unit: string }
  | { type: 'REMOVE_LINE'; key: number }
  | { type: 'GOTO_PAYMENT' }
  | { type: 'BACK_TO_CART' }
  | { type: 'ADD_TENDER'; tender: Tender }
  | { type: 'REMOVE_TENDER'; index: number }
  | { type: 'SET_PROCESSING'; value: boolean }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'SALE_COMPLETE'; receipt: POSReceiptData }
  | { type: 'NEW_SALE' }
  | { type: 'LOAD_LINES'; lines: CartLine[] }
  | { type: 'CLEAR_CART' }

function reducer(state: POSState, action: POSAction): POSState {
  switch (action.type) {
    case 'ADD_ITEM': {
      const existing = state.lines.findIndex((l) => l.itemId === action.item.id)
      if (existing !== -1) {
        return {
          ...state,
          lines: state.lines.map((l, i) =>
            i === existing ? { ...l, qty: l.qty + 1 } : l
          ),
        }
      }
      const newLine: CartLine = {
        key: state.nextKey,
        itemId: action.item.id,
        name: action.item.name,
        hsnCode: action.item.hsnCode,
        unit: action.item.unit,
        qty: 1,
        rate: parseFloat(action.item.salePrice),
        discountPct: 0,
        gstRatePct: parseFloat(action.item.gstRatePct),
        stockQty: parseFloat(action.item.stockQty),
        item: { unit: action.item.unit, packUnit: action.item.packUnit, packSize: action.item.packSize, packPrice: action.item.packPrice, price: action.item.salePrice },
      }
      return { ...state, lines: [...state.lines, newLine], nextKey: state.nextKey + 1 }
    }
    case 'SET_QTY':
      return { ...state, lines: state.lines.map((l) => l.key === action.key ? { ...l, qty: action.qty } : l) }
    case 'SET_RATE':
      return { ...state, lines: state.lines.map((l) => l.key === action.key ? { ...l, rate: action.rate } : l) }
    case 'SET_DISCOUNT':
      return { ...state, lines: state.lines.map((l) => l.key === action.key ? { ...l, discountPct: action.pct } : l) }
    case 'SET_UNIT':
      return { ...state, lines: state.lines.map((l) => {
        if (l.key !== action.key) return l
        const next = switchUnit(l.item, { unit: l.unit, rate: String(l.rate) }, action.unit)
        return { ...l, unit: next.unit, rate: Number(next.rate) }
      }) }
    case 'REMOVE_LINE':
      return { ...state, lines: state.lines.filter((l) => l.key !== action.key) }
    case 'GOTO_PAYMENT':
      return { ...state, paymentStep: 'payment', tenders: [], error: null }
    case 'BACK_TO_CART':
      return { ...state, paymentStep: 'cart', tenders: [], error: null }
    case 'ADD_TENDER':
      return { ...state, tenders: [...state.tenders, action.tender] }
    case 'REMOVE_TENDER':
      return { ...state, tenders: state.tenders.filter((_, i) => i !== action.index) }
    case 'SET_PROCESSING':
      return { ...state, isProcessing: action.value }
    case 'SET_ERROR':
      return { ...state, error: action.error }
    case 'SALE_COMPLETE':
      return { ...state, paymentStep: 'receipt', completedReceipt: action.receipt, isProcessing: false }
    case 'NEW_SALE':
      return { ...initialState }
    case 'LOAD_LINES':
      return {
        ...state,
        lines: action.lines,
        nextKey: Math.max(state.nextKey, ...action.lines.map((l) => l.key + 1), 0),
      }
    case 'CLEAR_CART':
      return { ...state, lines: [], tenders: [], paymentStep: 'cart', error: null }
    default:
      return state
  }
}

const initialState: POSState = {
  lines: [],
  nextKey: 0,
  paymentStep: 'cart',
  tenders: [],
  completedReceipt: null,
  isProcessing: false,
  error: null,
}

// ---- Props ----

interface Props {
  business: {
    id: string
    name: string
    stateCode: string
    address: string | null
    phone: string | null
    gstin: string | null
  }
  customers: { id: string; name: string }[]
}

// ---- Component ----

export function PosTerminal({ business, customers }: Props) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const [mobileTab, setMobileTab] = useState<'items' | 'cart'>('items')
  const [partyId, setPartyId] = useState('')
  const [pickedName, setPickedName] = useState('') // name of a customer added from the picker
  // A GST bill charges tax and uses the GST invoice series; a non-GST bill charges none
  const [isGst, setIsGst] = useState(true)

  // Held bills: parked on this device so the counter can serve the next customer
  interface HeldBill { id: string; label: string; partyId: string; partyName: string; lines: CartLine[]; savedAt: number }
  const heldKey = `pos-held:${business.id}`
  const [held, setHeld] = useState<HeldBill[]>([])
  const [heldOpen, setHeldOpen] = useState(false)
  useEffect(() => {
    try { setHeld(JSON.parse(localStorage.getItem(heldKey) ?? '[]')) } catch { setHeld([]) }
  }, [heldKey])
  function saveHeld(next: HeldBill[]) {
    setHeld(next)
    try { localStorage.setItem(heldKey, JSON.stringify(next)) } catch { /* storage unavailable */ }
  }
  function nameOf(id: string) {
    return id ? (customers.find((c) => c.id === id)?.name ?? pickedName) : ''
  }
  function holdBill() {
    if (state.lines.length === 0) return
    const partyName = nameOf(partyId)
    saveHeld([
      ...held,
      {
        id: crypto.randomUUID(),
        label: partyName || `Bill ${held.length + 1}`,
        partyId,
        partyName,
        lines: state.lines,
        savedAt: Date.now(),
      },
    ])
    dispatch({ type: 'CLEAR_CART' })
    setPartyId('')
    setPickedName('')
  }
  function resumeBill(h: HeldBill) {
    dispatch({ type: 'LOAD_LINES', lines: h.lines })
    setPartyId(h.partyId)
    setPickedName(h.partyName)
    saveHeld(held.filter((x) => x.id !== h.id))
    setHeldOpen(false)
  }

  // Live totals — derived from cart lines
  const placeOfSupplyState = business.stateCode // walk-in defaults to business state
  const interState = isInterState(business.stateCode, placeOfSupplyState)
  const computeLines = state.lines.map((l) => ({
    itemId: l.itemId,
    description: l.name,
    hsnCode: l.hsnCode ?? undefined,
    qty: l.qty,
    unit: l.unit,
    rate: l.rate,
    discountPct: l.discountPct,
    gstRatePct: isGst ? l.gstRatePct : 0,
  }))
  const totals: InvoiceTotals = state.lines.length > 0
    ? computeInvoice(computeLines, interState)
    : {
        subTotal: new Decimal(0), discountAmt: new Decimal(0),
        cgstAmt: new Decimal(0), sgstAmt: new Decimal(0), igstAmt: new Decimal(0),
        roundOff: new Decimal(0), total: new Decimal(0), lines: [],
      }

  const handleItemPick = useCallback((item: POSItem) => {
    dispatch({ type: 'ADD_ITEM', item })
  }, [])

  async function handleComplete() {
    dispatch({ type: 'SET_PROCESSING', value: true })
    dispatch({ type: 'SET_ERROR', error: null })

    const result = await completePOSSaleAction({
      partyId: partyId || undefined,
      placeOfSupplyState,
      isGst,
      lines: state.lines.map((l) => ({
        itemId: l.itemId,
        description: l.name,
        hsnCode: l.hsnCode ?? undefined,
        qty: l.qty,
        unit: l.unit,
        rate: l.rate,
        discountPct: l.discountPct,
        gstRatePct: isGst ? l.gstRatePct : 0,
      })),
      tenders: state.tenders,
    })

    if (!result.ok) {
      dispatch({ type: 'SET_PROCESSING', value: false })
      dispatch({ type: 'SET_ERROR', error: result.error })
      return
    }

    // The sale went through; tell the cashier if stock went below zero
    if (result.warning) toast.warning(result.warning)

    // Build receipt data from current state (server has the authoritative data
    // but we can build the receipt from what we know to avoid an extra round-trip)
    const cashTenders = state.tenders.filter((t) => t.mode === 'CASH')
    const cashTotal = cashTenders.reduce((s, t) => s + t.amount, 0)
    const change = Math.max(0, cashTotal - totals.total.toNumber())

    const receipt: POSReceiptData = {
      business: {
        name: business.name,
        address: business.address,
        phone: business.phone,
        gstin: business.gstin,
      },
      invoice: {
        id: result.invoiceId,
        number: result.invoiceNumber,
        date: new Date().toISOString(),
        isGst,
        isInterState: interState,
        partyName: partyId ? (customers.find((c) => c.id === partyId)?.name ?? (pickedName || null)) : null,
        subTotal: totals.subTotal.toFixed(2),
        discountAmt: totals.discountAmt.toFixed(2),
        cgstAmt: totals.cgstAmt.toFixed(2),
        sgstAmt: totals.sgstAmt.toFixed(2),
        igstAmt: totals.igstAmt.toFixed(2),
        roundOff: totals.roundOff.toFixed(2),
        total: totals.total.toFixed(2),
        lines: state.lines.map((l, i) => ({
          description: l.name,
          hsnCode: l.hsnCode,
          qty: String(l.qty),
          unit: l.unit,
          rate: String(l.rate),
          discountPct: String(l.discountPct),
          gstRatePct: String(isGst ? l.gstRatePct : 0),
          taxableValue: totals.lines[i]?.taxableValue.toFixed(2) ?? '0',
          cgstAmt: totals.lines[i]?.cgstAmt.toFixed(2) ?? '0',
          sgstAmt: totals.lines[i]?.sgstAmt.toFixed(2) ?? '0',
          igstAmt: totals.lines[i]?.igstAmt.toFixed(2) ?? '0',
          lineTotal: totals.lines[i]?.lineTotal.toFixed(2) ?? '0',
        })),
        payments: state.tenders.map((t) => ({ mode: t.mode, amount: t.amount })),
        change,
      },
    }

    dispatch({ type: 'SALE_COMPLETE', receipt })
  }

  // ---- Render ----

  if (state.paymentStep === 'receipt' && state.completedReceipt) {
    return (
      <div className="h-full">
        <PosReceipt
          data={state.completedReceipt}
          onNewSale={() => dispatch({ type: 'NEW_SALE' })}
        />
      </div>
    )
  }

  const cartCount = state.lines.length

  return (
    <div className="flex h-full flex-col md:flex-row">
      {/* Mobile tab toggle */}
      <div className="flex border-b border-line bg-surface md:hidden">
        <button
          onClick={() => setMobileTab('items')}
          className={`flex-1 min-h-[44px] py-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand ${
            mobileTab === 'items' ? 'border-b-2 border-brand text-brand' : 'text-muted'
          }`}
        >
          Items
        </button>
        <button
          onClick={() => setMobileTab('cart')}
          className={`flex-1 min-h-[44px] py-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand ${
            mobileTab === 'cart' ? 'border-b-2 border-brand text-brand' : 'text-muted'
          }`}
        >
          Cart{cartCount > 0 ? ` (${cartCount})` : ''}
        </button>
      </div>

      {/* Left: search */}
      <div
        className={`flex flex-col border-line bg-surface p-4 gap-3 md:flex md:w-1/2 md:border-r ${
          mobileTab === 'items' ? 'flex flex-1' : 'hidden'
        }`}
      >
        <label htmlFor="pos-customer" className="sr-only">Customer</label>
        <PartyPicker
          id="pos-customer"
          name="posPartyId"
          parties={customers}
          value={partyId}
          onChange={(id, picked) => { setPartyId(id); setPickedName(picked?.name ?? '') }}
          noneLabel="Walk-in customer"
          kind="CUSTOMER"
        />
        <label className="flex min-h-[44px] items-center gap-2 rounded-md border border-line px-3 text-sm">
          <input
            type="checkbox"
            checked={isGst}
            onChange={(e) => setIsGst(e.target.checked)}
            className="h-4 w-4 accent-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          />
          <span className="font-medium">GST bill</span>
          <span className="text-muted">{isGst ? 'Tax invoice with GST' : 'Plain bill, no GST'}</span>
        </label>
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" onClick={holdBill} disabled={state.lines.length === 0} className="flex-1">
            Hold this bill
          </Button>
          <Button type="button" variant="secondary" onClick={() => setHeldOpen((o) => !o)} aria-expanded={heldOpen} className="flex-1">
            Held bills ({held.length})
          </Button>
        </div>
        {heldOpen && (
          <ul className="grid gap-1 rounded-md border border-line p-2" aria-label="Held bills">
            {held.length === 0 && <li className="px-2 py-1 text-sm text-muted">No held bills.</li>}
            {held.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-2 px-2 py-1 text-sm">
                <span className="min-w-0 truncate">
                  {h.label} <span className="text-xs text-muted">· {h.lines.length} item{h.lines.length === 1 ? '' : 's'}</span>
                </span>
                <span className="flex shrink-0 gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => resumeBill(h)}
                    disabled={state.lines.length > 0}
                    title={state.lines.length > 0 ? 'Hold or clear the current bill first' : undefined}
                    className="text-brand hover:text-brand"
                  >
                    Resume
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => saveHeld(held.filter((x) => x.id !== h.id))}
                    className="text-danger hover:text-danger"
                    aria-label={`Discard held bill ${h.label}`}
                  >
                    Discard
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <PosItemSearch onItemPick={handleItemPick} />
        <div className="text-xs text-muted mt-1">
          {partyId ? (customers.find((c) => c.id === partyId)?.name ?? pickedName) : 'Walk-in sale'}
          {isGst && (interState ? ' · other state, IGST' : ' · same state, CGST + SGST')}
        </div>
        {/* Phones: keep adding items here, then go to the cart */}
        {cartCount > 0 && (
          <Button type="button" onClick={() => setMobileTab('cart')} className="mt-auto w-full md:hidden">
            View cart · {cartCount} item{cartCount === 1 ? '' : 's'} · ₹{formatINR(totals.total)}
          </Button>
        )}
      </div>

      {/* Right: cart or payment */}
      <div
        className={`flex flex-col bg-surface md:flex md:w-1/2 ${
          mobileTab === 'cart' ? 'flex flex-1' : 'hidden'
        }`}
      >
        {state.paymentStep === 'cart' ? (
          <PosCart
            lines={state.lines}
            totals={totals}
            isInterState={interState}
            isGst={isGst}
            onQtyChange={(key, qty) => dispatch({ type: 'SET_QTY', key, qty })}
            onRateChange={(key, rate) => dispatch({ type: 'SET_RATE', key, rate })}
            onDiscountChange={(key, pct) => dispatch({ type: 'SET_DISCOUNT', key, pct })}
            onUnitChange={(key, unit) => dispatch({ type: 'SET_UNIT', key, unit })}
            onRemove={(key) => dispatch({ type: 'REMOVE_LINE', key })}
            onCheckout={() => dispatch({ type: 'GOTO_PAYMENT' })}
          />
        ) : (
          <PosPaymentPanel
            totals={totals}
            tenders={state.tenders}
            isProcessing={state.isProcessing}
            error={state.error}
            onAddTender={(tender) => dispatch({ type: 'ADD_TENDER', tender })}
            onRemoveTender={(index) => dispatch({ type: 'REMOVE_TENDER', index })}
            onComplete={handleComplete}
            onBack={() => dispatch({ type: 'BACK_TO_CART' })}
          />
        )}
      </div>
    </div>
  )
}
