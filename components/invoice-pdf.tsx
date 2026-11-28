import React from 'react'
import path from 'node:path'
import {
  Document,
  Font,
  Image,
  Page,
  Text,
  View,
  StyleSheet,
} from '@react-pdf/renderer'
import { hsnSummary, amountInWords, formatINR } from '@/lib/gst'
import { stateLabel } from '@/lib/states'

// Noto Sans: the Latin file has the letters and digits, the Latin-extended file has the rupee sign
const fontDir = path.join(process.cwd(), 'assets', 'fonts')
Font.register({
  family: 'NotoSans',
  fonts: [
    { src: path.join(fontDir, 'noto-sans-latin-400.woff'), fontWeight: 400 },
    { src: path.join(fontDir, 'noto-sans-latin-700.woff'), fontWeight: 700 },
  ],
})
Font.register({
  family: 'NotoSansExt',
  fonts: [
    { src: path.join(fontDir, 'noto-sans-ext-400.woff'), fontWeight: 400 },
    { src: path.join(fontDir, 'noto-sans-ext-700.woff'), fontWeight: 700 },
  ],
})

/** ₹ drawn from the font that has it. */
function Rs({ bold }: { bold?: boolean }) {
  return <Text style={{ fontFamily: 'NotoSansExt', fontWeight: bold ? 700 : 400 }}>₹</Text>
}

const ink = '#16181d'
const muted = '#646b7a'
const line = '#c9cdd6'
const tint = '#f1f3f7'

const styles = StyleSheet.create({
  page: { padding: 32, paddingBottom: 44, fontSize: 9, fontFamily: 'NotoSans', color: ink },
  center: { textAlign: 'center' },
  bold: { fontFamily: 'NotoSans', fontWeight: 700 },
  muted: { color: muted },
  row: { flexDirection: 'row' },
  border: { border: `1pt solid ${line}` },
  tintBg: { backgroundColor: tint },
  headerLeft: { flex: 1 },
  headerRight: { width: 175, paddingLeft: 8 },
  sectionTitle: { fontFamily: 'NotoSans', fontWeight: 700, fontSize: 14, textAlign: 'center', marginBottom: 8 },
  labelValue: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
  tableHeaderCell: { backgroundColor: tint, borderRight: `1pt solid ${line}`, padding: 3, fontFamily: 'NotoSans', fontWeight: 700 },
  tableCell: { borderRight: `1pt solid ${line}`, padding: 3 },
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
  /** Data URI or https URL of the logo. */
  logoSrc?: string | null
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
  /** Which copies to print, e.g. ['ORIGINAL FOR RECIPIENT']. */
  copies?: string[]
}

export function InvoicePdf(props: InvoicePdfProps) {
  const {
    business, party, number, isGst, date, dueDate,
    placeOfSupplyState, isInterState, subTotal, discountAmt,
    cgstAmt, sgstAmt, igstAmt, roundOff, total, amountPaid, notes, lines,
    ewayBillNo, upiQr, copies = ['ORIGINAL FOR RECIPIENT'],
  } = props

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

  const hasBank = Boolean(business.bankName || business.bankAccountNo || business.upiId)

  return (
    <Document title={`Invoice ${number}`} author={business.name}>
      {copies.map((copyLabel) => (
      <Page key={copyLabel} size="A4" style={styles.page} wrap>
        {/* Which copy this is */}
        <Text style={[styles.muted, styles.bold, { textAlign: 'right', fontSize: 8, marginBottom: 2 }]}>{copyLabel}</Text>
        {/* Title */}
        <Text style={styles.sectionTitle}>
          {isGst ? 'TAX INVOICE' : 'BILL'}
        </Text>

        {/* Header row */}
        <View style={[styles.row, styles.border, { marginBottom: 6 }]}>
          <View style={[styles.headerLeft, { padding: 6 }]}>
            {business.logoSrc && (
              <Image src={business.logoSrc} style={{ height: 36, objectFit: 'contain', alignSelf: 'flex-start', marginBottom: 4 }} />
            )}
            <Text style={[styles.bold, { fontSize: 12 }]}>{business.name}</Text>
            {business.address && <Text style={{ marginTop: 2 }}>{business.address}</Text>}
            {business.phone && <Text>Phone: {business.phone}</Text>}
            {business.email && <Text>{business.email}</Text>}
            <Text style={styles.bold}>
              GSTIN: {business.gstin ?? 'Unregistered'}
            </Text>
            <Text>State: {stateLabel(business.stateCode)}</Text>
          </View>
          <View style={[styles.headerRight, { padding: 6, borderLeft: `1pt solid ${line}` }]}>
            <Text><Text style={styles.bold}>Invoice #: </Text>{number}</Text>
            <Text><Text style={styles.bold}>Date: </Text>{date}</Text>
            {dueDate && <Text><Text style={styles.bold}>Due: </Text>{dueDate}</Text>}
            <Text><Text style={styles.bold}>Supply: </Text>{stateLabel(placeOfSupplyState)}</Text>
            {isGst && (
              <Text><Text style={styles.bold}>Tax: </Text>{isInterState ? 'IGST' : 'CGST + SGST'}</Text>
            )}
            {isGst && <Text><Text style={styles.bold}>Reverse charge: </Text>No</Text>}
            {ewayBillNo && <Text><Text style={styles.bold}>E-way bill: </Text>{ewayBillNo}</Text>}
          </View>
        </View>

        {/* Party row */}
        <View style={[styles.row, { marginBottom: 6 }]}>
          <View style={[styles.border, { flex: 1, padding: 6, marginRight: 4 }]}>
            <Text style={[styles.muted, { marginBottom: 2 }]}>Billed to</Text>
            <Text style={styles.bold}>{party.name}</Text>
            {party.billingAddress && <Text>{party.billingAddress}</Text>}
            {party.phone && <Text>{party.phone}</Text>}
          </View>
          <View style={[styles.border, { flex: 1, padding: 6 }]}>
            <Text style={[styles.muted, { marginBottom: 2 }]}>Buyer GST details</Text>
            <Text>GSTIN: {party.gstin ?? '—'}</Text>
            <Text>State name and code: {stateLabel(party.stateCode)}</Text>
            <Text>Place of supply: {stateLabel(placeOfSupplyState)}</Text>
          </View>
        </View>

        {/* Line table */}
        <View style={[styles.border, { marginBottom: 6 }]}>
          {/* Header */}
          <View style={[styles.row, styles.tintBg]} fixed>
            <Text style={[styles.tableHeaderCell, { width: 22 }]}>#</Text>
            <Text style={[styles.tableHeaderCell, { flex: 1 }]}>Description</Text>
            <Text style={[styles.tableHeaderCell, { width: 46 }]}>HSN</Text>
            <Text style={[styles.tableHeaderCell, styles.right, { width: 52 }]}>Qty</Text>
            <Text style={[styles.tableHeaderCell, styles.right, { width: 50 }]}>Rate</Text>
            {isGst && <Text style={[styles.tableHeaderCell, styles.right, { width: 56 }]}>Taxable</Text>}
            {isGst && <Text style={[styles.tableHeaderCell, styles.right, { width: 34 }]}>GST</Text>}
            <Text style={[{ ...styles.tableHeaderCell, borderRight: undefined }, styles.right, { width: 60 }]}>Amount</Text>
          </View>
          {/* Lines */}
          {lines.map((line, i) => (
            <View key={i} style={styles.row} wrap={false}>
              <Text style={[styles.tableCell, { width: 22 }]}>{i + 1}</Text>
              <View style={[styles.tableCell, { flex: 1 }]}>
                <Text>{line.description}</Text>
                {parseFloat(line.discountPct) > 0 && (
                  <Text style={styles.muted}>Discount {Number(line.discountPct)}%</Text>
                )}
              </View>
              <Text style={[styles.tableCell, { width: 46 }]}>{line.hsnCode || '-'}</Text>
              <Text style={[styles.tableCell, styles.right, { width: 52 }]}>{Number(line.qty)} {line.unit}</Text>
              <Text style={[styles.tableCell, styles.right, { width: 50 }]}>{formatINR(line.rate)}</Text>
              {isGst && <Text style={[styles.tableCell, styles.right, { width: 56 }]}>{formatINR(line.taxableValue)}</Text>}
              {isGst && <Text style={[styles.tableCell, styles.right, { width: 34 }]}>{Number(line.gstRatePct)}%</Text>}
              <Text style={[{ ...styles.tableCell, borderRight: undefined }, styles.right, { width: 60 }]}>{formatINR(line.lineTotal)}</Text>
            </View>
          ))}
        </View>

        {/* Notes + Totals */}
        <View style={[styles.row, { marginBottom: 6 }]}>
          <View style={{ flex: 1 }}>
            {notes && (
              <View style={styles.border}>
                <Text style={[styles.muted, { padding: 4 }]}>Notes</Text>
                <Text style={{ padding: 4 }}>{notes}</Text>
              </View>
            )}
          </View>
          <View style={[styles.border, { width: 200, borderLeft: `1pt solid ${line}`, padding: 6 }]}>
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
            <View style={[styles.labelValue, styles.tintBg, { padding: 3, marginTop: 2 }]}>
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
        <View style={[styles.border, { padding: 6, marginBottom: 6 }]}>
          <Text>{amountInWords(total)}</Text>
        </View>

        {/* HSN summary */}
        {isGst && hsn.length > 0 && (
          <View style={{ marginBottom: 6 }}>
            <Text style={[styles.bold, { marginBottom: 3 }]}>HSN / SAC summary</Text>
            <View style={styles.border}>
              <View style={[styles.row, styles.tintBg]}>
                <Text style={[styles.tableHeaderCell, { flex: 1 }]}>HSN/SAC</Text>
                <Text style={[styles.tableHeaderCell, styles.right, { width: 50 }]}>Rate</Text>
                <Text style={[styles.tableHeaderCell, styles.right, { width: 80 }]}>Taxable</Text>
                {isInterState
                  ? <Text style={[{ ...styles.tableHeaderCell, borderRight: undefined }, styles.right, { width: 80 }]}>IGST</Text>
                  : <>
                      <Text style={[styles.tableHeaderCell, styles.right, { width: 70 }]}>CGST</Text>
                      <Text style={[{ ...styles.tableHeaderCell, borderRight: undefined }, styles.right, { width: 70 }]}>SGST</Text>
                    </>
                }
              </View>
              {hsn.map((row, i) => (
                <View key={i} style={styles.row}>
                  <Text style={[styles.tableCell, { flex: 1 }]}>{row.hsnCode}</Text>
                  <Text style={[styles.tableCell, styles.right, { width: 50 }]}>{Number(row.gstRatePct)}%</Text>
                  <Text style={[styles.tableCell, styles.right, { width: 80 }]}>{formatINR(row.taxableValue)}</Text>
                  {isInterState
                    ? <Text style={[{ ...styles.tableCell, borderRight: undefined }, styles.right, { width: 80 }]}>{formatINR(row.igstAmt)}</Text>
                    : <>
                        <Text style={[styles.tableCell, styles.right, { width: 70 }]}>{formatINR(row.cgstAmt)}</Text>
                        <Text style={[{ ...styles.tableCell, borderRight: undefined }, styles.right, { width: 70 }]}>{formatINR(row.sgstAmt)}</Text>
                      </>
                  }
                </View>
              ))}
            </View>
          </View>
        )}

        {/* How to pay */}
        {hasBank && (
          <View style={[styles.row, styles.border, { marginBottom: 6, padding: 6 }]} wrap={false}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.bold, { marginBottom: 2 }]}>Pay to</Text>
              {business.bankName && <Text>Bank: {business.bankName}</Text>}
              {business.bankAccountNo && <Text>Account no.: {business.bankAccountNo}</Text>}
              {business.bankIfsc && <Text>IFSC: {business.bankIfsc}</Text>}
              {business.upiId && <Text>UPI: {business.upiId}</Text>}
            </View>
            {upiQr && (
              <View style={{ alignItems: 'center' }}>
                <Image src={upiQr} style={{ width: 64, height: 64 }} />
                <Text style={[styles.muted, { fontSize: 7, marginTop: 2 }]}>Scan to pay <Rs />{formatINR(balanceDue)}</Text>
              </View>
            )}
          </View>
        )}

        {business.termsAndConditions && (
          <View style={{ marginBottom: 6 }} wrap={false}>
            <Text style={styles.bold}>Terms and conditions</Text>
            <Text style={styles.muted}>{business.termsAndConditions}</Text>
          </View>
        )}

        {/* Footer */}
        <View style={[styles.row, { marginBottom: 4 }]}>
          <View style={{ flex: 1, maxWidth: 260 }}>
            <Text style={styles.bold}>Declaration</Text>
            <Text style={styles.muted}>
              We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.
            </Text>
          </View>
          <View style={[styles.border, { width: 170, alignItems: 'center', padding: 6 }]}>
            <Text style={styles.bold}>For {business.name}</Text>
            <View style={{ borderTop: `1pt solid ${line}`, width: '100%', marginTop: 24, paddingTop: 4, alignItems: 'center' }}>
              <Text style={styles.muted}>Authorised signatory</Text>
            </View>
          </View>
        </View>

        {/* Computer generated note */}
        <Text style={[styles.muted, { fontSize: 8 }]}>
          This is a computer-generated {isGst ? 'invoice' : 'bill'}.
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
          style={[styles.muted, { position: 'absolute', bottom: 20, left: 32, right: 32, textAlign: 'center', fontSize: 8 }]}
          render={({ pageNumber, totalPages }) => `${number} · Page ${pageNumber} of ${totalPages}`}
        />
      </Page>
      ))}
    </Document>
  )
}
