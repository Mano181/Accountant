'use client'

import { useReducer, useCallback, useState } from 'react'
import Decimal from 'decimal.js'
import { computeInvoice, isInterState } from '@/lib/gst'
import { completePOSSaleAction } from '@/app/(pos)/pos/actions'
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
  stockQty: number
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
  | { type: 'REMOVE_LINE'; key: number }
  | { type: 'GOTO_PAYMENT' }
  | { type: 'BACK_TO_CART' }
  | { type: 'ADD_TENDER'; tender: Tender }
  | { type: 'REMOVE_TENDER'; index: number }
  | { type: 'SET_PROCESSING'; value: boolean }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'SALE_COMPLETE'; receipt: POSReceiptData }
  | { type: 'NEW_SALE' }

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
      }
      return { ...state, lines: [...state.lines, newLine], nextKey: state.nextKey + 1 }
    }
    case 'SET_QTY':
      return { ...state, lines: state.lines.map((l) => l.key === action.key ? { ...l, qty: action.qty } : l) }
    case 'SET_RATE':
      return { ...state, lines: state.lines.map((l) => l.key === action.key ? { ...l, rate: action.rate } : l) }
    case 'SET_DISCOUNT':
      return { ...state, lines: state.lines.map((l) => l.key === action.key ? { ...l, discountPct: action.pct } : l) }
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
    gstRatePct: l.gstRatePct,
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
      isGst: true,
      lines: state.lines.map((l) => ({
        itemId: l.itemId,
        description: l.name,
        hsnCode: l.hsnCode ?? undefined,
        qty: l.qty,
        unit: l.unit,
        rate: l.rate,
        discountPct: l.discountPct,
        gstRatePct: l.gstRatePct,
      })),
      tenders: state.tenders,
    })

    if (!result.ok) {
      dispatch({ type: 'SET_PROCESSING', value: false })
      dispatch({ type: 'SET_ERROR', error: result.error })
      return
    }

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
        isGst: true,
        isInterState: interState,
        partyName: partyId ? (customers.find((c) => c.id === partyId)?.name ?? null) : null,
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
          gstRatePct: String(l.gstRatePct),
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
          className={`flex-1 min-h-[44px] py-3 text-sm font-medium transition-colors ${
            mobileTab === 'items' ? 'border-b-2 border-brand text-brand' : 'text-muted'
          }`}
        >
          Items
        </button>
        <button
          onClick={() => setMobileTab('cart')}
          className={`flex-1 min-h-[44px] py-3 text-sm font-medium transition-colors ${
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
        <select
          value={partyId}
          onChange={(e) => setPartyId(e.target.value)}
          className="w-full rounded-md border border-line bg-surface px-3 py-3 text-sm outline-none focus:ring-2 focus:ring-brand focus:border-brand"
        >
          <option value="">Walk-in customer</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <PosItemSearch onItemPick={(item) => { handleItemPick(item); setMobileTab('cart') }} />
        <div className="text-xs text-muted mt-1">
          {partyId ? customers.find((c) => c.id === partyId)?.name : 'Walk-in sale'} · {business.stateCode} (intra-state)
        </div>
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
            onQtyChange={(key, qty) => dispatch({ type: 'SET_QTY', key, qty })}
            onRateChange={(key, rate) => dispatch({ type: 'SET_RATE', key, rate })}
            onDiscountChange={(key, pct) => dispatch({ type: 'SET_DISCOUNT', key, pct })}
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
