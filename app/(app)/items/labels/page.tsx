import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import { code128Svg } from '@/lib/code128'
import { formatINR } from '@/lib/gst'
import { PrintButton } from '@/components/print-button'
import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Print labels — Accountant' }

const MAX_LABELS = 600

/** Labels for every item with a barcode that matches the filter, N copies each. */
export default async function PrintLabelsPage(props: {
  searchParams: Promise<{ category?: string; q?: string; copies?: string; price?: string }>
}) {
  const { category, q, copies: copiesStr, price } = await props.searchParams
  const showPrice = price === '1'
  const copies = Math.min(50, Math.max(1, parseInt(copiesStr ?? '1', 10) || 1))
  const { business } = await requireBusiness()

  const where: Prisma.ItemWhereInput = {
    businessId: business.id,
    barcode: { not: null },
    ...(category ? { category } : {}),
    ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
  }
  const items = await prisma.item.findMany({ where, orderBy: { name: 'asc' }, take: Math.ceil(MAX_LABELS / copies) })

  const labels: { id: string; name: string; barcode: string; price: string; svg: string }[] = []
  const skipped: string[] = []
  for (const it of items) {
    try {
      labels.push({ id: it.id, name: it.name, barcode: it.barcode!, price: formatINR(it.salePrice), svg: code128Svg(it.barcode!, { moduleWidth: 2, height: 50 }) })
    } catch {
      skipped.push(it.name)
    }
  }

  const base = new URLSearchParams({ ...(category ? { category } : {}), ...(q ? { q } : {}) })
  const link = (c: number, p: boolean) => {
    const sp = new URLSearchParams(base)
    sp.set('copies', String(c))
    if (p) sp.set('price', '1')
    return `?${sp}`
  }

  return (
    <>
      <div className="no-print fixed inset-x-0 top-0 z-10 flex flex-wrap items-center gap-4 border-b border-line bg-surface px-4 py-2 shadow-sm">
        <Link href="/items" className="text-sm text-brand hover:underline">← Items</Link>
        <span className="text-sm text-muted">
          {labels.length} item{labels.length === 1 ? '' : 's'} × {copies} = {labels.length * copies} labels
          {category ? ` · ${category}` : ''}
        </span>
        <div className="ml-auto flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted">Copies each:</span>
            {[1, 2, 4, 6].map((n) => (
              <a key={n} href={link(n, showPrice)} className={`rounded px-2 py-1 text-xs ${copies === n ? 'bg-brand text-brand-fg' : 'border border-line hover:bg-canvas'}`}>{n}</a>
            ))}
          </div>
          <a href={link(copies, !showPrice)} className={`rounded border px-2 py-1 text-xs ${showPrice ? 'border-brand bg-brand text-brand-fg' : 'border-line hover:bg-canvas'}`}>
            {showPrice ? 'Price: on' : 'Price: off'}
          </a>
          <PrintButton />
        </div>
      </div>

      <div className="mt-16 p-4">
        {labels.length === 0 && (
          <p className="text-sm text-muted">No items with a barcode match. Add a barcode on the item&apos;s page first.</p>
        )}
        {skipped.length > 0 && (
          <p className="no-print mb-3 text-sm text-danger" role="alert">
            Skipped, because their barcode has characters that cannot be encoded: {skipped.join(', ')}.
          </p>
        )}
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
          {labels.flatMap((l) =>
            Array.from({ length: copies }).map((_, i) => (
              <div key={`${l.id}-${i}`} className="flex flex-col items-center rounded border border-dashed border-line bg-surface p-2 text-ink print:bg-white print:text-black" style={{ pageBreakInside: 'avoid' }}>
                <p className="max-w-full truncate text-center text-xs font-semibold leading-tight">{l.name}</p>
                <div className="my-1 overflow-hidden rounded-sm bg-white" dangerouslySetInnerHTML={{ __html: l.svg }} />
                <p className="font-mono text-[10px] tracking-widest text-muted print:text-black">{l.barcode}</p>
                {showPrice && <p className="money text-xs font-semibold">₹{l.price}</p>}
              </div>
            )),
          )}
        </div>
      </div>

      <style>{`@media print { .no-print { display: none !important; } body { background: #fff; } }`}</style>
    </>
  )
}
