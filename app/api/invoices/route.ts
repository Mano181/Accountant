import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { currentUserId } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { ACTIVE_BUSINESS_COOKIE } from '@/lib/tenant'
import { invoiceSchema } from '@/lib/schemas/invoice'
import { createInvoiceCore, InvoiceStockError } from '@/lib/create-invoice'

/** POST /api/invoices — called by the service worker to sync offline drafts. */
export async function POST(req: NextRequest) {
  // Auth
  const userId = await currentUserId()
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Resolve active business (mirrors requireBusiness() without redirect)
  const jar = await cookies()
  const cookieBizId = jar.get(ACTIVE_BUSINESS_COOKIE)?.value

  let business = null

  if (cookieBizId) {
    const m = await prisma.membership.findUnique({
      where: { userId_businessId: { userId, businessId: cookieBizId } },
      include: { business: true },
    })
    if (m) business = m.business
  }

  if (!business) {
    const m = await prisma.membership.findFirst({
      where: { userId },
      orderBy: { business: { createdAt: 'asc' } },
      include: { business: true },
    })
    if (!m) return NextResponse.json({ error: 'No business found' }, { status: 401 })
    business = m.business
  }

  // Parse and validate body
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = invoiceSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', issues: parsed.error.flatten() },
      { status: 422 },
    )
  }

  // Validate party and items belong to this business
  const d = parsed.data

  if (d.partyId) {
    const party = await prisma.party.findFirst({
      where: { id: d.partyId, businessId: business.id },
    })
    if (!party) {
      return NextResponse.json({ error: 'Invalid customer' }, { status: 422 })
    }
  }

  const itemIds = d.lines.map((l) => l.itemId).filter(Boolean) as string[]
  if (itemIds.length > 0) {
    const items = await prisma.item.findMany({
      where: { id: { in: itemIds }, businessId: business.id },
    })
    if (items.length !== new Set(itemIds).size) {
      return NextResponse.json({ error: 'One or more items no longer exist' }, { status: 422 })
    }
  }

  // Create the invoice
  try {
    const invoiceId = await createInvoiceCore(d, business)
    revalidatePath('/invoices')
    revalidatePath('/items')
    revalidatePath('/dashboard')
    return NextResponse.json({ invoiceId })
  } catch (err) {
    if (err instanceof InvoiceStockError) {
      return NextResponse.json({ error: err.message }, { status: 422 })
    }
    throw err
  }
}
