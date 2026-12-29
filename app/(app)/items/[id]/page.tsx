import { ItemUnitsForm } from '@/components/item-units-form'
import { packFields, stockText } from '@/lib/units'
import { notFound } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { itemCategories } from '@/lib/item-categories'
import { isOwner } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { STOCK_REASON_LABEL } from '@/lib/invoice-display'
import { updateItemAction, setItemUnitsAction, adjustStockAction, deleteItemAction } from '../actions'
import { ItemForm } from '@/components/item-form'
import { StockAdjustForm } from '@/components/stock-adjust-form'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import {
  PageHeader,
  Card,
  CardHeader,
  FormError,
  LinkButton,
} from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Item — Accountant' }

export default async function ItemDetailPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }
) {
  const { id } = await props.params
  const { error } = await props.searchParams
  const { business, role } = await requireBusiness()

  const item = await prisma.item.findFirst({
    where: { id, businessId: business.id },
  })
  if (!item) notFound()
  const categories = await itemCategories(business.id)

  const ledger = await prisma.stockLedger.findMany({
    where: { itemId: id, businessId: business.id },
    orderBy: { createdAt: 'desc' },
    take: 10,
  })

  const invoiceLineCount = await prisma.invoiceLine.count({
    where: { itemId: id, invoice: { businessId: business.id } },
  })

  const boundUpdateAction = updateItemAction.bind(null, id)
  const boundAdjustAction = adjustStockAction.bind(null, id)

  return (
    <div className="grid gap-6">
      <PageHeader
        title={item.name}
        description={`${stockText(String(item.stockQty), { unit: item.unit, ...packFields(item) })} in stock`}
        action={item.barcode ? <LinkButton href={`/items/${id}/barcode`}>Print barcode</LinkButton> : undefined}
      />

      {error === 'has-invoices' && (
        <FormError message="This item appears on invoices, so it cannot be deleted. Edit its details instead." />
      )}

      {/* Edit */}
      <Card className="p-6">
        <h2 className="mb-4 text-sm font-semibold">Edit item</h2>
        <ItemForm
          action={boundUpdateAction}
          submitLabel="Save changes"
          hideCost={!isOwner(role)}
          categories={categories}
          defaults={{
            name: item.name,
            hsnCode: item.hsnCode ?? '',
            barcode: item.barcode ?? '',
            unit: item.unit,
            packUnit: item.packUnit ?? '',
            salePrice: String(item.salePrice),
            wholesalePrice: item.wholesalePrice ? String(item.wholesalePrice) : '',
            category: item.category ?? '',
            purchasePrice: item.purchasePrice ? String(item.purchasePrice) : '',
            gstRatePct: String(item.gstRatePct),
            lowStockAt: item.lowStockAt ? String(item.lowStockAt) : '',
          }}
        />
      </Card>

      {/* Loose and bigger unit (owner only) */}
      {isOwner(role) && (
        <Card id="units" className="scroll-mt-20">
          <CardHeader title="Sell loose and by the box" description="Give the item a second, bigger unit, then choose either one on any bill." />
          <div className="p-4">
            <ItemUnitsForm
              // Start over from the saved units after a change
              key={`${item.unit}|${item.packUnit}|${item.packSize}`}
              action={setItemUnitsAction.bind(null, id)}
              item={{ unit: item.unit, ...packFields(item), salePrice: String(item.salePrice), stockQty: String(Number(item.stockQty)) }}
            />
          </div>
        </Card>
      )}

      {/* Stock adjust (owner only) */}
      {isOwner(role) && (
        <Card className="p-6">
          <CardHeader
            title="Correct stock"
            description="Enter the quantity you actually counted; the difference is recorded as an adjustment."
          />
          <div className="p-4">
            <StockAdjustForm
              action={boundAdjustAction}
              currentQty={String(item.stockQty)}
              unit={item.unit}
            />
          </div>
        </Card>
      )}

      {/* Ledger */}
      <Card>
        <CardHeader title="Recent stock movement" />
        <div className="divide-y divide-line">
          {ledger.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted">No movements yet.</p>
          ) : (
            ledger.map((row) => {
              const delta = new Decimal(row.qtyDelta)
              return (
                <div key={row.id} className="flex items-center justify-between px-4 py-2 text-sm">
                  <span className="text-muted">
                    {row.date.toLocaleDateString('en-IN')} · {STOCK_REASON_LABEL[row.reason]}
                  </span>
                  <span className={delta.greaterThan(0) ? 'text-positive font-medium' : 'text-danger font-medium'}>
                    {delta.greaterThan(0) ? '+' : ''}{Number(delta)} {item.unit}
                  </span>
                </div>
              )
            })
          )}
        </div>
      </Card>

      {/* Delete */}
      {isOwner(role) && (
        <Card className="p-6">
          <h2 className="mb-1 text-sm font-semibold">Delete this item</h2>
          <p className="mb-4 text-xs text-muted">
            {invoiceLineCount > 0
              ? 'Not available while invoices reference this item.'
              : 'This cannot be undone.'}
          </p>
          <ConfirmDeleteButton
            action={deleteItemAction}
            hiddenFields={{ itemId: id }}
            triggerLabel="Delete item"
            title="Delete this item?"
            description="Permanently removes the item from your catalogue. This cannot be undone."
            confirmLabel="Delete item"
            cancelLabel="Keep item"
            disabled={invoiceLineCount > 0}
          />
        </Card>
      )}
    </div>
  )
}
