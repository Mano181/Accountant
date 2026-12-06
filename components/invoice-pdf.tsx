import React from 'react'
import {
  Document,
  Image,
  Page,
  Text,
  View,
  StyleSheet,
} from '@react-pdf/renderer'
import { hsnSummary, amountInWords, formatINR } from '@/lib/gst'
import { stateLabel } from '@/lib/states'
import { Rs } from './pdf-fonts'
import { documentNoun, documentTitle, type PrintDocKind, type PrintSettings } from '@/lib/invoice-print'

const ink = '#16181d'
const muted = '#646b7a'
const line = '#c9cdd6'
const tint = '#f1f3f7'
const softLine = '#e3e6ec'

/** Theme, paper and accent turned into the sizes and colours the layout uses. */
function makeLook(settings: PrintSettings) {
  const { theme, paper, accent } = settings
  const a5 = paper === 'A5'
  const modern = theme === 'MODERN'
  const compact = theme === 'COMPACT'
  const scale = (a5 ? 0.8 : 1) * (compact ? 0.92 : 1)
  const pad = (compact ? 22 : 32) - (a5 ? 8 : 0)
  const fs = (compact ? 7.5 : 9) * (a5 ? 0.92 : 1)
  const cellPad = compact ? 2 : modern ? 4 : 3
  const w = (n: number) => Math.round(n * scale)
  const boxBorder = modern ? `0.5pt solid ${softLine}` : `1pt solid ${line}`
  const headBg = modern ? accent : tint
  const headFg = modern ? '#ffffff' : ink

  /** One table cell; `width` omitted means "take the rest of the row". */
  const cell = (width?: number, o: { right?: boolean; last?: boolean; head?: boolean } = {}) => ({
    padding: cellPad,
    ...(modern
      ? o.head ? {} : { borderBottom: `0.5pt solid ${softLine}` }
      : o.last ? {} : { borderRight: `1pt solid ${line}` }),
    ...(o.head ? { backgroundColor: headBg, color: headFg, fontWeight: 700 } : {}),
    ...(o.right ? { textAlign: 'right' as const } : {}),
    ...(width ? { width } : { flex: 1 }),
  })

  return {
    a5, modern, compact, accent, pad, fs, w, cell, boxBorder, headBg, headFg,
    page: { padding: pad, paddingBottom: pad + 12, fontSize: fs, fontFamily: 'NotoSans', color: ink },
    box: { border: boxBorder, ...(modern ? { borderRadius: 3 } : {}) },
    titleColor: modern || compact ? accent : ink,
    titleSize: compact ? 11 : modern ? 17 : 14,
    nameColor: modern ? accent : ink,
    nameSize: compact ? 10.5 : 12,
    totalBg: modern ? accent : tint,
    totalFg: modern ? '#ffffff' : ink,
    gap: compact ? 4 : 6,
  }
}

const styles = StyleSheet.create({
  bold: { fontFamily: 'NotoSans', fontWeight: 700 },
  muted: { color: muted },
  row: { flexDirection: 'row' },
  labelValue: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
  right: { textAlign: 'right' },
})

interface Business {
  name: string
  address: string | null
  phone: string | null
  email: string | null
  gstin: string | null
  stateCode: string
  invoicePrefix: string
  nonGstPrefix: string
  bankName?: string | null
  bankAccountNo?: string | null
  bankIfsc?: string | null
  upiId?: string | null
  termsAndConditions?: string | null
}

interface Party {
  name: string
  billingAddress: string | null
  phone: string | null
  gstin: string | null
  stateCode: string | null
}

interface InvoiceLine {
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
}

interface InvoicePdfProps {
  business: Business
  party: Party
  number: string
  isGst: boolean
  date: string
  dueDate: string | null
  placeOfSupplyState: string
  isInterState: boolean
  subTotal: string
  discountAmt: string
  cgstAmt: string
  sgstAmt: string
  igstAmt: string
  roundOff: string
  total: string
  amountPaid: string
  notes: string | null
  lines: InvoiceLine[]
  ewayBillNo?: string | null
  /** QR code (data URI) for the UPI payment of the amount still due. */
  upiQr?: string | null
  /** Which copies to print, e.g. ['ORIGINAL FOR RECIPIENT']. An empty label prints no copy label. */
  copies?: string[]
  /** Defaults to an invoice. */
  kind?: PrintDocKind
  /** What the due date is called, "Due" for an invoice or "Valid until" for an estimate. */
  dueLabel?: string
  settings: PrintSettings
}

export function InvoicePdf(props: InvoicePdfProps) {
  const {
    business, party, number, isGst, date, dueDate,
    placeOfSupplyState, isInterState, subTotal, discountAmt,
    cgstAmt, sgstAmt, igstAmt, roundOff, total, amountPaid, notes, lines,
    ewayBillNo, upiQr, copies = ['ORIGINAL FOR RECIPIENT'],
    kind = 'INVOICE', dueLabel = 'Due', settings,
  } = props

  const L = makeLook(settings)
  const { cell, w } = L
  const isInvoice = kind === 'INVOICE'
  const noun = documentNoun(kind, isGst)

  const hsn = isGst ? hsnSummary(lines.map((l) => ({
    hsnCode: l.hsnCode,
    gstRatePct: l.gstRatePct,
    taxableValue: l.taxableValue,
    cgstAmt: l.cgstAmt,
    sgstAmt: l.sgstAmt,
    igstAmt: l.igstAmt,
  }))) : []

  const hasDiscount = parseFloat(discountAmt) > 0
  const hasRoundOff = Math.abs(parseFloat(roundOff)) > 0.001
  const hasPaid = parseFloat(amountPaid) > 0
  const balanceDue = (parseFloat(total) - parseFloat(amountPaid)).toFixed(2)

  const hasBank = settings.showBank && Boolean(business.bankName || business.bankAccountNo || business.upiId)

  const widths = { no: w(22), hsn: w(46), qty: w(settings.showUnit ? 52 : 40), rate: w(50), taxable: w(56), gst: w(34), amount: w(60) }
  const logo = settings.logoSrc && (
    // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop
    <Image src={settings.logoSrc} style={{ height: L.compact ? 28 : 36, objectFit: 'contain', alignSelf: 'flex-start', marginBottom: 4 }} />
  )

  return (
    <Document title={`${noun[0].toUpperCase()}${noun.slice(1)} ${number}`} author={business.name}>
      {copies.map((copyLabel, copyIndex) => (
      <Page key={copyIndex} size={settings.paper} style={L.page} wrap>
        {L.modern && (
          <View fixed style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 10, backgroundColor: L.accent }} />
        )}
        {/* Which copy this is, and the title */}
        {L.modern ? (
          <View style={[styles.row, { justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: L.gap }]}>
            <Text style={[styles.bold, { fontSize: L.titleSize, color: L.titleColor }]}>{documentTitle(kind, isGst)}</Text>
            {copyLabel ? <Text style={[styles.muted, styles.bold, { fontSize: 8 }]}>{copyLabel}</Text> : null}
          </View>
        ) : (
          <>
            {copyLabel ? <Text style={[styles.muted, styles.bold, { textAlign: 'right', fontSize: 8, marginBottom: 2 }]}>{copyLabel}</Text> : null}
            <Text style={[styles.bold, { fontSize: L.titleSize, color: L.titleColor, textAlign: 'center', marginBottom: L.compact ? 4 : 8 }]}>
              {documentTitle(kind, isGst)}
            </Text>
          </>
        )}

        {/* Header row */}
        <View style={[styles.row, L.box, { marginBottom: L.gap }]}>
          <View style={{ flex: 1, padding: 6 }}>
            {logo}
            <Text style={[styles.bold, { fontSize: L.nameSize, color: L.nameColor }]}>{business.name}</Text>
            {business.address && <Text style={{ marginTop: 2 }}>{business.address}</Text>}
            {business.phone && <Text>Phone: {business.phone}</Text>}
            {business.email && <Text>{business.email}</Text>}
            <Text style={styles.bold}>
              GSTIN: {business.gstin ?? 'Unregistered'}
            </Text>
            <Text>State: {stateLabel(business.stateCode)}</Text>
          </View>
          <View style={{ width: w(175), padding: 6, borderLeft: L.boxBorder }}>
            <Text><Text style={styles.bold}>{isInvoice ? 'Invoice #: ' : kind === 'PROFORMA' ? 'Proforma #: ' : 'Estimate #: '}</Text>{number}</Text>
            <Text><Text style={styles.bold}>Date: </Text>{date}</Text>
            {dueDate && <Text><Text style={styles.bold}>{dueLabel}: </Text>{dueDate}</Text>}
            <Text><Text style={styles.bold}>Supply: </Text>{stateLabel(placeOfSupplyState)}</Text>
            {isGst && (
              <Text><Text style={styles.bold}>Tax: </Text>{isInterState ? 'IGST' : 'CGST + SGST'}</Text>
            )}
            {isGst && isInvoice && <Text><Text style={styles.bold}>Reverse charge: </Text>No</Text>}
            {ewayBillNo && <Text><Text style={styles.bold}>E-way bill: </Text>{ewayBillNo}</Text>}
          </View>
        </View>

        {/* Party row */}
        <View style={[styles.row, { marginBottom: L.gap }]}>
          <View style={[L.box, { flex: 1, padding: 6, marginRight: 4 }]}>
            <Text style={[styles.muted, { marginBottom: 2 }]}>{isInvoice ? 'Billed to' : 'Prepared for'}</Text>
            <Text style={styles.bold}>{party.name}</Text>
            {party.billingAddress && <Text>{party.billingAddress}</Text>}
            {party.phone && <Text>{party.phone}</Text>}
          </View>
          <View style={[L.box, { flex: 1, padding: 6 }]}>
            <Text style={[styles.muted, { marginBottom: 2 }]}>Buyer GST details</Text>
            <Text>GSTIN: {party.gstin ?? '—'}</Text>
            <Text>State name and code: {stateLabel(party.stateCode)}</Text>
            <Text>Place of supply: {stateLabel(placeOfSupplyState)}</Text>
          </View>
        </View>

        {/* Line table */}
        <View style={[L.box, { marginBottom: L.gap }]}>
          {/* Header */}
          <View style={styles.row} fixed>
            <Text style={[styles.bold, cell(widths.no, { head: true })]}>#</Text>
            <Text style={[styles.bold, cell(undefined, { head: true })]}>Description</Text>
            {settings.showHsn && <Text style={[styles.bold, cell(widths.hsn, { head: true })]}>HSN</Text>}
            <Text style={[styles.bold, cell(widths.qty, { head: true, right: true })]}>Qty</Text>
            <Text style={[styles.bold, cell(widths.rate, { head: true, right: true })]}>Rate</Text>
            {isGst && <Text style={[styles.bold, cell(widths.taxable, { head: true, right: true })]}>Taxable</Text>}
            {isGst && <Text style={[styles.bold, cell(widths.gst, { head: true, right: true })]}>GST</Text>}
            <Text style={[styles.bold, cell(widths.amount, { head: true, right: true, last: true })]}>Amount</Text>
          </View>
          {/* Lines */}
          {lines.map((line, i) => (
            <View key={i} style={styles.row} wrap={false}>
              <Text style={cell(widths.no)}>{i + 1}</Text>
              <View style={cell()}>
                <Text>{line.description}</Text>
                {settings.showDiscount && parseFloat(line.discountPct) > 0 && (
                  <Text style={styles.muted}>Discount {Number(line.discountPct)}%</Text>
                )}
              </View>
              {settings.showHsn && <Text style={cell(widths.hsn)}>{line.hsnCode || '-'}</Text>}
              <Text style={cell(widths.qty, { right: true })}>{Number(line.qty)}{settings.showUnit ? ` ${line.unit}` : ''}</Text>
              <Text style={cell(widths.rate, { right: true })}>{formatINR(line.rate)}</Text>
              {isGst && <Text style={cell(widths.taxable, { right: true })}>{formatINR(line.taxableValue)}</Text>}
              {isGst && <Text style={cell(widths.gst, { right: true })}>{Number(line.gstRatePct)}%</Text>}
              <Text style={cell(widths.amount, { right: true, last: true })}>{formatINR(line.lineTotal)}</Text>
            </View>
          ))}
        </View>

        {/* Notes + Totals */}
        <View style={[styles.row, { marginBottom: L.gap }]}>
          <View style={{ flex: 1 }}>
            {notes && (
              <View style={L.box}>
                <Text style={[styles.muted, { padding: 4 }]}>Notes</Text>
                <Text style={{ padding: 4 }}>{notes}</Text>
              </View>
            )}
          </View>
          <View style={[L.box, { width: w(200), padding: 6 }]}>
            <View style={styles.labelValue}>
              <Text style={styles.muted}>{isGst ? 'Taxable value' : 'Subtotal'}</Text>
              <Text>{formatINR(subTotal)}</Text>
            </View>
            {hasDiscount && (
              <View style={styles.labelValue}>
                <Text style={styles.muted}>Discount</Text>
                <Text>−{formatINR(discountAmt)}</Text>
              </View>
            )}
            {isGst && (
              isInterState ? (
                <View style={styles.labelValue}>
                  <Text style={styles.muted}>IGST</Text>
                  <Text>{formatINR(igstAmt)}</Text>
                </View>
              ) : (
                <>
                  <View style={styles.labelValue}>
                    <Text style={styles.muted}>CGST</Text>
                    <Text>{formatINR(cgstAmt)}</Text>
                  </View>
                  <View style={styles.labelValue}>
                    <Text style={styles.muted}>SGST</Text>
                    <Text>{formatINR(sgstAmt)}</Text>
                  </View>
                </>
              )
            )}
            {hasRoundOff && (
              <View style={styles.labelValue}>
                <Text style={styles.muted}>Round off</Text>
                <Text>{formatINR(roundOff)}</Text>
              </View>
            )}
            <View style={[styles.labelValue, { backgroundColor: L.totalBg, color: L.totalFg, padding: 3, marginTop: 2 }]}>
              <Text style={styles.bold}>Total</Text>
              <Text style={styles.bold}><Rs bold />{formatINR(total)}</Text>
            </View>
            {hasPaid && (
              <>
                <View style={styles.labelValue}>
                  <Text style={styles.muted}>Received</Text>
                  <Text>{formatINR(amountPaid)}</Text>
                </View>
                <View style={styles.labelValue}>
                  <Text style={styles.bold}>Balance due</Text>
                  <Text style={styles.bold}><Rs bold />{formatINR(balanceDue)}</Text>
                </View>
              </>
            )}
          </View>
        </View>

        {/* Amount in words */}
        <View style={[L.box, { padding: 6, marginBottom: L.gap }]}>
          <Text>{amountInWords(total)}</Text>
        </View>

        {/* HSN summary */}
        {isGst && hsn.length > 0 && (
          <View style={{ marginBottom: L.gap }}>
            <Text style={[styles.bold, { marginBottom: 3 }]}>HSN / SAC summary</Text>
            <View style={L.box}>
              <View style={styles.row}>
                <Text style={[styles.bold, cell(undefined, { head: true })]}>HSN/SAC</Text>
                <Text style={[styles.bold, cell(w(50), { head: true, right: true })]}>Rate</Text>
                <Text style={[styles.bold, cell(w(80), { head: true, right: true })]}>Taxable</Text>
                {isInterState
                  ? <Text style={[styles.bold, cell(w(80), { head: true, right: true, last: true })]}>IGST</Text>
                  : <>
                      <Text style={[styles.bold, cell(w(70), { head: true, right: true })]}>CGST</Text>
                      <Text style={[styles.bold, cell(w(70), { head: true, right: true, last: true })]}>SGST</Text>
                    </>
                }
              </View>
              {hsn.map((row, i) => (
                <View key={i} style={styles.row}>
                  <Text style={cell()}>{row.hsnCode}</Text>
                  <Text style={cell(w(50), { right: true })}>{Number(row.gstRatePct)}%</Text>
                  <Text style={cell(w(80), { right: true })}>{formatINR(row.taxableValue)}</Text>
                  {isInterState
                    ? <Text style={cell(w(80), { right: true, last: true })}>{formatINR(row.igstAmt)}</Text>
                    : <>
                        <Text style={cell(w(70), { right: true })}>{formatINR(row.cgstAmt)}</Text>
                        <Text style={cell(w(70), { right: true, last: true })}>{formatINR(row.sgstAmt)}</Text>
                      </>
                  }
                </View>
              ))}
            </View>
          </View>
        )}

        {/* How to pay */}
        {hasBank && (
          <View style={[styles.row, L.box, { marginBottom: L.gap, padding: 6 }]} wrap={false}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.bold, { marginBottom: 2 }]}>Pay to</Text>
              {business.bankName && <Text>Bank: {business.bankName}</Text>}
              {business.bankAccountNo && <Text>Account no.: {business.bankAccountNo}</Text>}
              {business.bankIfsc && <Text>IFSC: {business.bankIfsc}</Text>}
              {business.upiId && <Text>UPI: {business.upiId}</Text>}
            </View>
            {upiQr && (
              <View style={{ alignItems: 'center' }}>
                {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop */}
                <Image src={upiQr} style={{ width: 64, height: 64 }} />
                <Text style={[styles.muted, { fontSize: 7, marginTop: 2 }]}>Scan to pay <Rs />{formatINR(balanceDue)}</Text>
              </View>
            )}
          </View>
        )}

        {business.termsAndConditions && (
          <View style={{ marginBottom: L.gap }} wrap={false}>
            <Text style={styles.bold}>Terms and conditions</Text>
            <Text style={styles.muted}>{business.termsAndConditions}</Text>
          </View>
        )}

        {/* Footer */}
        <View style={[styles.row, { marginBottom: 4 }]} wrap={false}>
          <View style={{ flex: 1, maxWidth: 260 }}>
            <Text style={styles.bold}>{isInvoice ? 'Declaration' : 'Note'}</Text>
            <Text style={styles.muted}>
              {isInvoice
                ? 'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.'
                : kind === 'PROFORMA'
                  ? 'This is a proforma invoice, not a tax invoice. No tax is payable on it until a tax invoice is issued.'
                  : 'This is an estimate, not a tax invoice. Prices and availability may change until the order is confirmed.'}
            </Text>
          </View>
          {settings.showSignature && (
            <View style={[L.box, { width: w(170), alignItems: 'center', padding: 6 }]}>
              <Text style={styles.bold}>For {business.name}</Text>
              {settings.signatureSrc
                // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop
                ? <Image src={settings.signatureSrc} style={{ height: 36, maxWidth: w(150), objectFit: 'contain', marginTop: 4 }} />
                : <View style={{ height: 24 }} />}
              <View style={{ borderTop: `1pt solid ${line}`, width: '100%', paddingTop: 4, alignItems: 'center' }}>
                <Text style={styles.muted}>Authorised signatory</Text>
              </View>
            </View>
          )}
        </View>

        {/* Computer generated note */}
        <Text style={[styles.muted, { fontSize: 8 }]}>
          This is a computer-generated {noun}.
          {' '}
          {!isGst
            ? 'No GST charged.'
            : isInterState
            ? 'Tax charged as IGST on an inter-state supply.'
            : 'Tax charged as CGST and SGST on an intra-state supply.'
          }
        </Text>

        <Text
          fixed
          style={[styles.muted, { position: 'absolute', bottom: 20, left: L.pad, right: L.pad, textAlign: 'center', fontSize: 8 }]}
          render={({ pageNumber, totalPages }) => `${number} · Page ${pageNumber} of ${totalPages}`}
        />
      </Page>
      ))}
    </Document>
  )
}

interface ChallanPdfProps {
  business: Business
  party: Party
  number: string
  date: string
  vehicleNo: string | null
  transport: string | null
  notes: string | null
  lines: { description: string; hsnCode: string | null; qty: string; unit: string }[]
  settings: PrintSettings
}

/** A delivery challan in the same look as the invoice: what was sent, no rates or tax, and a "Received by" box. */
export function ChallanPdf({ business, party, number, date, vehicleNo, transport, notes, lines, settings }: ChallanPdfProps) {
  const L = makeLook(settings)
  const { cell, w } = L
  const logo = settings.logoSrc && (
    // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop
    <Image src={settings.logoSrc} style={{ height: L.compact ? 28 : 36, objectFit: 'contain', alignSelf: 'flex-start', marginBottom: 4 }} />
  )
  const widths = { no: w(24), hsn: w(60), qty: w(60), unit: w(50) }
  const showHsn = settings.showHsn && lines.some((l) => l.hsnCode)
  const totalQty = lines.reduce((t, l) => t + (Number(l.qty) || 0), 0)

  return (
    <Document title={`Delivery challan ${number}`} author={business.name}>
      <Page size={settings.paper} style={L.page} wrap>
        {L.modern && <View fixed style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 10, backgroundColor: L.accent }} />}
        <Text style={[styles.bold, { fontSize: L.titleSize, color: L.titleColor, textAlign: L.modern ? 'left' : 'center', marginBottom: L.compact ? 4 : 8 }]}>
          {documentTitle('CHALLAN', false)}
        </Text>

        <View style={[styles.row, L.box, { marginBottom: L.gap }]}>
          <View style={{ flex: 1, padding: 6 }}>
            {logo}
            <Text style={[styles.bold, { fontSize: L.nameSize, color: L.nameColor }]}>{business.name}</Text>
            {business.address && <Text style={{ marginTop: 2 }}>{business.address}</Text>}
            {business.phone && <Text>Phone: {business.phone}</Text>}
            {business.gstin && <Text style={styles.bold}>GSTIN: {business.gstin}</Text>}
          </View>
          <View style={{ width: w(190), padding: 6, borderLeft: L.boxBorder }}>
            <Text><Text style={styles.bold}>Challan #: </Text>{number}</Text>
            <Text><Text style={styles.bold}>Date: </Text>{date}</Text>
            {vehicleNo && <Text><Text style={styles.bold}>Vehicle no.: </Text>{vehicleNo}</Text>}
            {transport && <Text><Text style={styles.bold}>Transport: </Text>{transport}</Text>}
          </View>
        </View>

        <View style={[L.box, { padding: 6, marginBottom: L.gap }]}>
          <Text style={[styles.muted, { marginBottom: 2 }]}>Delivered to</Text>
          <Text style={styles.bold}>{party.name}</Text>
          {party.billingAddress && <Text>{party.billingAddress}</Text>}
          {party.phone && <Text>{party.phone}</Text>}
          {party.gstin && <Text>GSTIN: {party.gstin}</Text>}
        </View>

        <View style={[L.box, { marginBottom: L.gap }]}>
          <View style={styles.row} fixed>
            <Text style={[styles.bold, cell(widths.no, { head: true })]}>#</Text>
            <Text style={[styles.bold, cell(undefined, { head: true })]}>Item</Text>
            {showHsn && <Text style={[styles.bold, cell(widths.hsn, { head: true })]}>HSN</Text>}
            <Text style={[styles.bold, cell(widths.qty, { head: true, right: true })]}>Qty</Text>
            <Text style={[styles.bold, cell(widths.unit, { head: true, last: true })]}>Unit</Text>
          </View>
          {lines.map((l, i) => (
            <View key={i} style={styles.row} wrap={false}>
              <Text style={cell(widths.no)}>{i + 1}</Text>
              <Text style={cell()}>{l.description}</Text>
              {showHsn && <Text style={cell(widths.hsn)}>{l.hsnCode || '-'}</Text>}
              <Text style={cell(widths.qty, { right: true })}>{Number(l.qty)}</Text>
              <Text style={cell(widths.unit, { last: true })}>{l.unit}</Text>
            </View>
          ))}
          <View style={styles.row} wrap={false}>
            <Text style={[styles.bold, cell(widths.no)]} />
            <Text style={[styles.bold, cell(undefined)]}>Total quantity</Text>
            {showHsn && <Text style={cell(widths.hsn)} />}
            <Text style={[styles.bold, cell(widths.qty, { right: true })]}>{Number(totalQty.toFixed(3))}</Text>
            <Text style={cell(widths.unit, { last: true })} />
          </View>
        </View>

        {notes && (
          <View style={[L.box, { marginBottom: L.gap }]}>
            <Text style={[styles.muted, { padding: 4 }]}>Notes</Text>
            <Text style={{ padding: 4 }}>{notes}</Text>
          </View>
        )}

        <View style={[styles.row, { marginTop: 8, marginBottom: 4 }]} wrap={false}>
          <View style={[L.box, { width: w(200), alignItems: 'center', padding: 6, marginRight: 8 }]}>
            <Text style={styles.bold}>Received by</Text>
            <View style={{ height: 36 }} />
            <View style={{ borderTop: `1pt solid ${line}`, width: '100%', paddingTop: 4, alignItems: 'center' }}>
              <Text style={styles.muted}>Name, signature and date</Text>
            </View>
          </View>
          <View style={{ flex: 1 }} />
          {settings.showSignature && (
            <View style={[L.box, { width: w(170), alignItems: 'center', padding: 6 }]}>
              <Text style={styles.bold}>For {business.name}</Text>
              {settings.signatureSrc
                // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop
                ? <Image src={settings.signatureSrc} style={{ height: 36, maxWidth: w(150), objectFit: 'contain', marginTop: 4 }} />
                : <View style={{ height: 36 }} />}
              <View style={{ borderTop: `1pt solid ${line}`, width: '100%', paddingTop: 4, alignItems: 'center' }}>
                <Text style={styles.muted}>Authorised signatory</Text>
              </View>
            </View>
          )}
        </View>

        <Text style={[styles.muted, { fontSize: 8 }]}>This is a delivery challan, not a tax invoice. Goods are billed separately.</Text>
        <Text
          fixed
          style={[styles.muted, { position: 'absolute', bottom: 20, left: L.pad, right: L.pad, textAlign: 'center', fontSize: 8 }]}
          render={({ pageNumber, totalPages }) => `${number} · Page ${pageNumber} of ${totalPages}`}
        />
      </Page>
    </Document>
  )
}
