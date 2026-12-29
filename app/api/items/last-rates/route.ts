import { NextRequest, NextResponse } from 'next/server'
import { requireBusiness } from '@/lib/tenant'
import { lastRates } from '@/lib/last-rates'

/** Last sale rates for the invoice form: ?party=<customer id>, ?exclude=<invoice being edited>. Sale rates only, never cost. */
export async function GET(req: NextRequest) {
  const { business } = await requireBusiness()
  const p = req.nextUrl.searchParams
  return NextResponse.json(await lastRates(business.id, p.get('party') || null, p.get('exclude') || undefined))
}
