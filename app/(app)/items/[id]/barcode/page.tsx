import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { code128Svg } from '@/lib/code128'
import { formatINR } from '@/lib/gst'
import { PrintButton } from '@/components/print-button'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Print Barcode — Accountant' }

const DEFAULT_COPIES = 24

export default async function PrintBarcodePage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ copies?: string; price?: string }> }
) {
  const { id } = await props.params
  const { copies: copiesStr, price: priceParam } = await props.searchParams
  const showPrice = priceParam === '1'
  const { business } = await requireBusiness()

  const item = await prisma.item.findFirst({ where: { id, businessId: business.id } })
  if (!item) notFound()

  if (!item.barcode) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-center">
        <div>
          <p className="text-sm font-medium">No barcode set for this item.</p>
          <p className="mt-1 text-xs text-muted">
            Go back and add a barcode / SKU in the edit form first.
          </p>
          <a href={`/items/${id}`} className="mt-4 inline-block text-sm text-brand hover:underline">
            ← Edit item
          </a>
        </div>
      </div>
    )
  }

  const copies = Math.min(100, Math.max(1, parseInt(copiesStr ?? String(DEFAULT_COPIES), 10) || DEFAULT_COPIES))

  let barcodeSvg: string
  try {
    barcodeSvg = code128Svg(item.barcode, { moduleWidth: 2, height: 50 })
  } catch {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-center">
        <p className="text-sm text-danger">
          Barcode value contains characters that cannot be encoded. Please use ASCII letters, digits, and symbols only.
        </p>
      </div>
    )
  }

  return (
    <>
      {/* Controls — hidden when printing */}
      <div className="no-print fixed inset-x-0 top-0 z-10 flex items-center gap-4 border-b border-line bg-surface px-4 py-2 shadow-sm">
        <a href={`/items/${id}`} className="text-sm text-brand hover:underline">
          ← Back to item
        </a>
        <span className="text-sm text-muted">
          {item.name} · {copies} labels
        </span>
        <div className="flex items-center gap-4 ml-auto">
          <div className="flex items-center gap-2">
            <label className="text-xs text-muted">Copies:</label>
            {[6, 12, 24, 48].map((n) => (
              <a
                key={n}
                href={`?copies=${n}${showPrice ? '&price=1' : ''}`}
                className={`rounded px-2 py-1 text-xs ${copies === n ? 'bg-brand text-brand-fg' : 'border border-line hover:bg-canvas'}`}
              >
                {n}
              </a>
            ))}
          </div>
          <a
            href={`?copies=${copies}${showPrice ? '' : '&price=1'}`}
            className={`rounded px-2 py-1 text-xs border ${showPrice ? 'bg-brand text-brand-fg border-brand' : 'border-line hover:bg-canvas'}`}
          >
            {showPrice ? 'Price: on' : 'Price: off'}
          </a>
        </div>
        <PrintButton />
      </div>

      {/* Label grid */}
      <div
        className="mt-16 grid gap-2 p-4"
        style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}
      >
        {Array.from({ length: copies }).map((_, i) => (
          <div
            key={i}
            className="flex flex-col items-center rounded border border-dashed border-line bg-surface p-2 text-ink print:bg-white print:text-black"
            style={{ pageBreakInside: 'avoid' }}
          >
            <p className="max-w-full truncate text-center text-xs font-semibold leading-tight">
              {item.name}
            </p>
            <div
              className="my-1 overflow-hidden rounded-sm bg-white"
              dangerouslySetInnerHTML={{ __html: barcodeSvg }}
            />
            <p className="font-mono text-[10px] tracking-widest text-muted print:text-black">
              {item.barcode}
            </p>
            {showPrice && (
              <p className="money text-xs font-semibold">
                ₹{formatINR(item.salePrice)}
              </p>
            )}
          </div>
        ))}
      </div>

      {/* Print styles */}
      <style>{`
        @media print {
          body { margin: 0; }
          .no-print { display: none !important; }
          div[style*="margin-top: 64px"],
          div[class*="mt-16"] { margin-top: 0 !important; }
          .grid { gap: 4px !important; padding: 4px !important; }
          .border-dashed { border-style: dashed !important; }
        }
      `}</style>
    </>
  )
}
