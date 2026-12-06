/** Text for a spreadsheet cell: a leading = + - @ tab or CR would be run as a formula, so it gets a quote. */
export function defuseFormula(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
}

/** Escape one CSV cell. Defuses spreadsheet formula injection and quotes special chars. */
export function csvCell(value: string | number | null | undefined): string {
  let v = defuseFormula(value === null || value === undefined ? '' : String(value))
  if (/[",\r\n]/.test(v)) v = `"${v.replace(/"/g, '""')}"`
  return v
}

/** Parse a YYYY-MM-DD query param to a UTC-midnight date, or null if missing/invalid. */
export function parseDateParam(v: string | null): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const d = new Date(`${v}T00:00:00.000Z`)
  return isNaN(d.getTime()) ? null : d
}

/** One CSV line from raw cells. Every cell goes through csvCell. */
export function csvLine(cells: (string | number | null | undefined)[]): string {
  return cells.map(csvCell).join(',')
}

/** Build a CSV download response. */
export function csvDownload(filename: string, header: string[], rows: (string | number | null | undefined)[][]): Response {
  const csv = [csvLine(header), ...rows.map(csvLine)].join('\n')
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}

/** Prisma `date` filter from ?from= & ?to= (YYYY-MM-DD). Invalid or missing values are ignored. */
export function dateRangeFilter(params: URLSearchParams): { date?: { gte?: Date; lte?: Date } } {
  const gte = parseDateParam(params.get('from'))
  const lte = parseDateParam(params.get('to'))
  if (!gte && !lte) return {}
  return { date: { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) } }
}

const DOC_STATUSES = ['UNPAID', 'PARTIAL', 'PAID', 'CANCELLED'] as const
export type DocStatus = (typeof DOC_STATUSES)[number]

/** ?status= restricted to the known document statuses; anything else is ignored. */
export function statusParam(v: string | null): DocStatus | undefined {
  return DOC_STATUSES.find((s) => s === v)
}
