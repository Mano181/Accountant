import { requireBusiness, listBusinesses } from '@/lib/tenant'
import { AppShell } from '@/components/app-shell'
import { Toaster } from 'sonner'
import { RoleProvider } from '@/components/role-context'
import { SearchParamToast } from '@/components/search-param-toast'

export const dynamic = 'force-dynamic'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { userId, business, role } = await requireBusiness()
  const businesses = await listBusinesses(userId)

  return (
    <>
      <RoleProvider role={role}>
        <AppShell business={business} businesses={businesses} role={role}>
          {children}
        </AppShell>
      </RoleProvider>
      <Toaster position="bottom-center" richColors mobileOffset={{ bottom: 72 }} />
      <SearchParamToast />
    </>
  )
}
