import { Card, CardHeader, Skeleton, Table, Th, Td } from '@/components/ui'

interface TablePageSkeletonProps {
  columns?: number
  rows?: number
  searchBar?: boolean
  columnWidths?: string[]
}

export function TablePageSkeleton({
  columns = 6,
  rows = 8,
  searchBar = true,
  columnWidths,
}: TablePageSkeletonProps) {
  return (
    <Card>
      {searchBar && (
        <div className="px-4 pt-4 pb-2">
          <Skeleton className="h-9 w-64" />
        </div>
      )}
      <Table>
        <thead>
          <tr>
            {Array.from({ length: columns }, (_, i) => (
              <Th key={i}><Skeleton className="h-3 w-16" /></Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, rowIdx) => (
            <tr key={rowIdx}>
              {Array.from({ length: columns }, (_, colIdx) => {
                const w = columnWidths?.[colIdx] ?? 'w-20'
                return (
                  <Td key={colIdx}><Skeleton className={`h-4 ${w}`} /></Td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  )
}

export function DashboardSkeleton() {
  return (
    <div className="grid gap-6">
      {/* Stat cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <Card key={i} className="p-4">
            <Skeleton className="h-3 w-24 mb-2" />
            <Skeleton className="h-6 w-28 mt-1" />
          </Card>
        ))}
      </div>

      {/* Recent invoices + Low stock */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader
              title="Recent invoices"
              action={<Skeleton className="h-8 w-16" />}
            />
            <Table>
              <thead>
                <tr>
                  {Array.from({ length: 5 }, (_, i) => (
                    <Th key={i}><Skeleton className="h-3 w-16" /></Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: 5 }, (_, i) => (
                  <tr key={i}>
                    {Array.from({ length: 5 }, (_, j) => (
                      <Td key={j}><Skeleton className="h-4 w-20" /></Td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </div>

        <div>
          <Card>
            <CardHeader title="Low stock" description="At or below the level you set." />
            <div className="divide-y divide-line">
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="px-4 py-2 flex justify-between items-center">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-4 w-10" />
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
