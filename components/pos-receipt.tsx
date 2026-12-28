'use client'

import { useEffect, useState } from 'react'
import { Printer, ShoppingCart, Bluetooth } from 'lucide-react'
import { amountInWords, hsnSummary, formatINR } from '@/lib/gst'
import { EscPos, CMD } from '@/lib/escpos'
import { connectPrinter, printData, type BluetoothPrinter } from '@/lib/bt-printer'
import type { POSReceiptData } from './pos-terminal'

interface Props {
  data: POSReceiptData
  /** Without it (an invoice reprinted from its page) there is no "New Sale" button. */
  onNewSale?: () => void
  heading?: string
}

export function PosReceipt({ data, onNewSale, heading }: Props) {
  const { business, invoice } = data
  const [printer, setPrinter] = useState<BluetoothPrinter | null>(null)
  const [btStatus, setBtStatus] = useState<'idle' | 'connecting' | 'printing' | 'done' | 'error'>('idle')
  const [btError, setBtError] = useState<string | null>(null)

  // Paper width of the counter's thermal printer (58mm = 32 chars a line, 80mm = 48), kept on this device
  const [paper, setPaper] = useState<'58' | '80'>('58')
  useEffect(() => {
    try {
      const saved = localStorage.getItem('pos-paper-width')
      if (saved === '58' || saved === '80') setPaper(saved)
    } catch { /* storage unavailable */ }
  }, [])
  function choosePaper(v: '58' | '80') {
    setPaper(v)
    try { localStorage.setItem('pos-paper-width', v) } catch { /* storage unavailable */ }
  }
  // Known only in the browser: read after mounting, so the server's HTML matches
  const [btSupported, setBtSupported] = useState(false)
  useEffect(() => setBtSupported('bluetooth' in navigator), [])

  async function handleBtPrint() {
    setBtError(null)
    try {
      let p = printer
      if (!p) {
        setBtStatus('connecting')
        p = await connectPrinter()
        setPrinter(p)
      }
      setBtStatus('printing')
      await printData(p.characteristic, buildEscPos(data, paper === '80' ? 48 : 32))
      setBtStatus('done')
      setTimeout(() => setBtStatus('idle'), 2000)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setBtError(msg)
      setBtStatus('error')
    }
  }

  const hsnRows = invoice.isGst ? hsnSummary(
    invoice.lines.map((l) => ({
      hsnCode: l.hsnCode ?? '',
      taxableValue: l.taxableValue,
      cgstAmt: l.cgstAmt,
      sgstAmt: l.sgstAmt,
      igstAmt: l.igstAmt,
      gstRatePct: l.gstRatePct,
    }))
  ) : []

  return (
    <div className="flex flex-col h-full bg-surface">
      {/* Actions (hidden on print) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <span className="font-semibold text-sm text-positive">{heading ?? `Sale complete — ${invoice.number}`}</span>
        <div className="flex flex-wrap gap-2">
          <label className="flex items-center gap-1.5 text-sm text-muted">
            Paper
            <select
              value={paper}
              onChange={(e) => choosePaper(e.target.value as '58' | '80')}
              className="rounded-lg border border-line bg-surface px-2 py-2 text-sm text-ink"
            >
              <option value="58">58 mm</option>
              <option value="80">80 mm</option>
            </select>
          </label>
          {btSupported && (
            <button
              onClick={handleBtPrint}
              disabled={btStatus === 'connecting' || btStatus === 'printing'}
              className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm hover:bg-canvas disabled:opacity-50"
              title={printer ? 'Print via Bluetooth' : 'Pair Bluetooth printer'}
            >
              <Bluetooth className="h-4 w-4" />
              {btStatus === 'connecting' ? 'Connecting…' :
               btStatus === 'printing' ? 'Printing…' :
               btStatus === 'done' ? 'Sent!' :
               printer ? 'BT Print' : 'BT Pair & Print'}
            </button>
          )}
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm hover:bg-canvas"
          >
            <Printer className="h-4 w-4" /> Print
          </button>
          {onNewSale && (
            <button
              onClick={onNewSale}
              className="flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-brand-fg hover:bg-brand/90"
            >
              <ShoppingCart className="h-4 w-4" /> New Sale
            </button>
          )}
        </div>
      </div>

      {btError && (
        <div className="no-print border-b border-line bg-danger/5 px-4 py-2 text-xs text-danger">
          Bluetooth error: {btError}
        </div>
      )}

      {/* Paper: white with dark text in both themes */}
      <div id="pos-receipt" className="flex-1 overflow-auto bg-white p-4 text-black">
        <div className="mx-auto max-w-xs font-mono text-xs print:max-w-none">
          {/* Header */}
          <div className="text-center mb-3">
            <div className="text-base font-bold">{business.name}</div>
            {business.address && <div className="text-gray-600">{business.address}</div>}
            {business.phone && <div className="text-gray-600">Ph: {business.phone}</div>}
            {business.gstin && <div>GSTIN: {business.gstin}</div>}
          </div>

          <div className="border-t border-dashed border-gray-400 my-2" />

          <div className="mb-2">
            <div className="font-bold">{invoice.isGst ? 'TAX INVOICE' : 'BILL'}</div>
            <div>No: {invoice.number}</div>
            <div>Date: {new Date(invoice.date).toLocaleDateString('en-IN')}</div>
            {invoice.partyName && <div>Customer: {invoice.partyName}</div>}
          </div>

          <div className="border-t border-dashed border-gray-400 my-2" />

          {/* Lines */}
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-400">
                <th className="text-left pb-1">Item</th>
                <th className="text-right pb-1">Amt</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((line, i) => {
                const lineTotal = Number(line.lineTotal)
                return (
                  <tr key={i}>
                    <td className="pt-1 align-top">
                      <div>{line.description}</div>
                      <div className="text-gray-600">
                        {Number(line.qty)} {line.unit} × ₹{Number(line.rate).toLocaleString('en-IN')}
                        {Number(line.discountPct) > 0 && ` (${line.discountPct}% off)`}
                      </div>
                    </td>
                    <td className="pt-1 text-right align-top">
                      ₹{lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <div className="border-t border-dashed border-gray-400 my-2" />

          {/* Totals */}
          <div className="space-y-0.5">
            <TRow label="Subtotal" value={invoice.subTotal} />
            {Number(invoice.discountAmt) > 0 && (
              <TRow label="Discount" value={-Number(invoice.discountAmt)} />
            )}
            {invoice.isGst && invoice.isInterState ? (
              <TRow label="IGST" value={invoice.igstAmt} />
            ) : invoice.isGst ? (
              <>
                <TRow label="CGST" value={invoice.cgstAmt} />
                <TRow label="SGST" value={invoice.sgstAmt} />
              </>
            ) : null}
            {Number(invoice.roundOff) !== 0 && (
              <TRow label="Round off" value={invoice.roundOff} />
            )}
          </div>

          <div className="border-t border-gray-400 my-1" />
          <div className="flex justify-between font-bold">
            <span>TOTAL</span>
            <span>{formatINR(invoice.total)}</span>
          </div>
          <div className="text-gray-600 text-xs">{amountInWords(Number(invoice.total))}</div>

          <div className="border-t border-dashed border-gray-400 my-2" />

          {/* Payment */}
          {invoice.payments.map((p, i) => (
            <div key={i} className="flex justify-between">
              <span>Paid ({p.mode})</span>
              <span>{formatINR(p.amount)}</span>
            </div>
          ))}
          {invoice.change > 0 && (
            <div className="flex justify-between font-semibold">
              <span>Change</span>
              <span>{formatINR(invoice.change)}</span>
            </div>
          )}

          {/* HSN summary */}
          {hsnRows.length > 0 && (
            <>
              <div className="border-t border-dashed border-gray-400 my-2" />
              <div className="text-gray-600 mb-1">HSN Summary</div>
              {hsnRows.map((row) => (
                <div key={`${row.hsnCode}|${row.gstRatePct}`} className="flex justify-between text-xs">
                  <span>{row.hsnCode} @{Number(row.gstRatePct)}%</span>
                  <span>₹{row.cgstAmt.plus(row.sgstAmt).plus(row.igstAmt).toFixed(2)}</span>
                </div>
              ))}
            </>
          )}

          <div className="border-t border-dashed border-gray-400 my-2" />
          <div className="text-center text-gray-600">Thank you for your purchase!</div>
        </div>
      </div>

      {/* Print styles */}
      <style>{`
        @media print {
          .no-print { display: none !important; }
          body * { visibility: hidden; }
          #pos-receipt, #pos-receipt * { visibility: visible; }
          #pos-receipt { position: fixed; left: 0; top: 0; width: ${paper}mm; }
        }
      `}</style>
    </div>
  )
}

function TRow({ label, value }: { label: string; value: number | string }) {
  const num = Number(value)
  return (
    <div className="flex justify-between">
      <span>{label}</span>
      <span>{num < 0 ? '-' : ''}₹{Math.abs(num).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
    </div>
  )
}

function buildEscPos(data: POSReceiptData, W: number): Uint8Array {
  const { business, invoice } = data

  const doc = new EscPos()
    .append(CMD.INIT)
    .append(CMD.ALIGN_CENTER)
    .append(CMD.BOLD_ON)
    .append(CMD.DOUBLE_HEIGHT_WIDTH)
    .line(business.name)
    .append(CMD.NORMAL_SIZE)
    .append(CMD.BOLD_OFF)

  if (business.address) doc.line(business.address)
  if (business.phone) doc.line(`Ph: ${business.phone}`)
  if (business.gstin) doc.line(`GSTIN: ${business.gstin}`)

  doc.append(CMD.ALIGN_LEFT)
    .divider('-', W)
    .line(invoice.isGst ? 'TAX INVOICE' : 'BILL')
    .line(`No: ${invoice.number}`)
    .line(`Date: ${new Date(invoice.date).toLocaleDateString('en-IN')}`)

  if (invoice.partyName) doc.line(`Customer: ${invoice.partyName}`)

  doc.divider('-', W)

  for (const line of invoice.lines) {
    const lineTotal = Number(line.lineTotal)
    const desc = line.description.substring(0, W - 10)
    const amt = `Rs${lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
    doc.row(desc, amt, W)
    const detail = `  ${Number(line.qty)} ${line.unit} x Rs${Number(line.rate).toLocaleString('en-IN')}`
    doc.line(detail)
  }

  doc.divider('-', W)
    .row('Subtotal', `Rs${Number(invoice.subTotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, W)

  if (Number(invoice.discountAmt) > 0) {
    doc.row('Discount', `-Rs${Number(invoice.discountAmt).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, W)
  }
  if (invoice.isGst) {
    if (invoice.isInterState) {
      doc.row('IGST', `Rs${Number(invoice.igstAmt).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, W)
    } else {
      doc.row('CGST', `Rs${Number(invoice.cgstAmt).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, W)
        .row('SGST', `Rs${Number(invoice.sgstAmt).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, W)
    }
  }

  doc.divider('=', W)
    .append(CMD.BOLD_ON)
    .row('TOTAL', `Rs${Number(invoice.total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, W)
    .append(CMD.BOLD_OFF)
    .divider('-', W)

  for (const p of invoice.payments) {
    doc.row(`Paid (${p.mode})`, `Rs${Number(p.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, W)
  }
  if (invoice.change > 0) {
    doc.row('Change', `Rs${Number(invoice.change).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, W)
  }

  doc.divider('-', W)
    .append(CMD.ALIGN_CENTER)
    .line('Thank you!')
    .append(CMD.LINE_FEED)
    .append(CMD.LINE_FEED)
    .append(CMD.LINE_FEED)
    .append(CMD.CUT_PARTIAL)

  return doc.toUint8Array()
}
