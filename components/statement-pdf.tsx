import React from 'react'
import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer'
import { Rs } from './pdf-fonts'

const ink = '#16181d'
const muted = '#646b7a'
const line = '#c9cdd6'
const tint = '#f1f3f7'

const s = StyleSheet.create({
  page: { padding: 32, paddingBottom: 44, fontSize: 9, fontFamily: 'NotoSans', color: ink },
  bold: { fontFamily: 'NotoSans', fontWeight: 700 },
  muted: { color: muted },
  row: { flexDirection: 'row' },
  th: { backgroundColor: tint, padding: 4, fontFamily: 'NotoSans', fontWeight: 700 },
  td: { padding: 4, borderTop: `1pt solid ${line}` },
  right: { textAlign: 'right' },
})

export interface StatementPdfRow {
  date: string
  particulars: string
  charged: string // amount added to what is owed ('' when none)
  paid: string // amount that reduced it ('' when none)
  balance: string
}

interface Props {
  business: { name: string; address: string | null; phone: string | null; gstin: string | null }
  partyName: string
  partyDetail: string | null
  /** 'customer' = what they owe us; 'supplier' = what we owe them. */
  perspective: 'customer' | 'supplier'
  chargedLabel: string
  paidLabel: string
  asOf: string
  opening: string
  rows: StatementPdfRow[]
  closing: string
  /** True when the closing balance is in the party's favour. */
  closingInFavour: boolean
}

export function StatementPdf(p: Props) {
  const owesLine =
    p.perspective === 'customer'
      ? p.closingInFavour ? 'We owe you (advance)' : 'Amount due from you'
      : p.closingInFavour ? 'You owe us (advance)' : 'Amount we owe you'
  return (
    <Document title={`Statement ${p.partyName}`} author={p.business.name}>
      <Page size="A4" style={s.page} wrap>
        <Text style={[s.bold, { fontSize: 14, marginBottom: 2 }]}>Statement of account</Text>
        <Text style={s.muted}>As of {p.asOf}</Text>

        <View style={[s.row, { marginTop: 10, marginBottom: 10 }]}>
          <View style={{ flex: 1 }}>
            <Text style={[s.muted, { marginBottom: 2 }]}>From</Text>
            <Text style={s.bold}>{p.business.name}</Text>
            {p.business.address && <Text>{p.business.address}</Text>}
            {p.business.phone && <Text>Phone: {p.business.phone}</Text>}
            {p.business.gstin && <Text>GSTIN: {p.business.gstin}</Text>}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[s.muted, { marginBottom: 2 }]}>For</Text>
            <Text style={s.bold}>{p.partyName}</Text>
            {p.partyDetail && <Text>{p.partyDetail}</Text>}
          </View>
        </View>

        <View style={{ border: `1pt solid ${line}` }}>
          <View style={s.row} fixed>
            <Text style={[s.th, { width: 62 }]}>Date</Text>
            <Text style={[s.th, { flex: 1 }]}>Particulars</Text>
            <Text style={[s.th, s.right, { width: 74 }]}>{p.chargedLabel}</Text>
            <Text style={[s.th, s.right, { width: 74 }]}>{p.paidLabel}</Text>
            <Text style={[s.th, s.right, { width: 82 }]}>Balance</Text>
          </View>
          <View style={s.row} wrap={false}>
            <Text style={[s.td, { width: 62 }]} />
            <Text style={[s.td, s.bold, { flex: 1 }]}>Opening balance</Text>
            <Text style={[s.td, { width: 74 }]} />
            <Text style={[s.td, { width: 74 }]} />
            <Text style={[s.td, s.right, s.bold, { width: 82 }]}>{p.opening}</Text>
          </View>
          {p.rows.map((r, i) => (
            <View key={i} style={s.row} wrap={false}>
              <Text style={[s.td, { width: 62 }]}>{r.date}</Text>
              <Text style={[s.td, { flex: 1 }]}>{r.particulars}</Text>
              <Text style={[s.td, s.right, { width: 74 }]}>{r.charged}</Text>
              <Text style={[s.td, s.right, { width: 74 }]}>{r.paid}</Text>
              <Text style={[s.td, s.right, { width: 82 }]}>{r.balance}</Text>
            </View>
          ))}
        </View>

        <View style={[s.row, { justifyContent: 'flex-end', marginTop: 10 }]} wrap={false}>
          <View style={{ backgroundColor: tint, padding: 8, minWidth: 220 }}>
            <Text style={s.muted}>{owesLine}</Text>
            <Text style={[s.bold, { fontSize: 13 }]}><Rs bold />{p.closing}</Text>
          </View>
        </View>

        <Text
          fixed
          style={[s.muted, { position: 'absolute', bottom: 20, left: 32, right: 32, textAlign: 'center', fontSize: 8 }]}
          render={({ pageNumber, totalPages }) => `${p.partyName} · Page ${pageNumber} of ${totalPages}`}
        />
      </Page>
    </Document>
  )
}
