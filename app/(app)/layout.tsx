import { requireBusiness, listBusinesses } from '@/lib/tenant'
import { AppShell } from '@/components/app-shell'
import { Toaster } from 'sonner'
import { SearchParamToast } from '@/components/search-param-toast'

export const dynamic = 'force-dynamic'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { userId, business, role } = await requireBusiness()
  const businesses = await listBusinesses(userId)

  return (
    <>
      <AppShell business={business} businesses={businesses} role={role}>
        {children}
      </AppShell>
      <Toaster position="bottom-center" richColors />
      <SearchParamToast />
    </>
  )
}
