'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import type { ImportState } from '@/lib/item-import'
import { Button, FormError, Table, Th, Td } from './ui'

interface Props {
  action: (prev: ImportState, formData: FormData) => Promise<ImportState>
}

export function ItemImportForm({ action }: Props) {
  const [state, formAction, pending] = useActionState(action, { status: 'idle' } as ImportState)

  return (
    <div className="grid gap-6">
      <form action={formAction} className="grid gap-4">
        <FormError message={state.status === 'error' ? state.message : undefined} />
        <input
          type="file"
          name="file"
          accept=".xlsx,.xls,.csv"
          required
          className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-transparent file:px-3 file:py-2 file:text-sm"
        />
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending ? 'Importing…' : 'Import items'}
          </Button>
        </div>
      </form>

      {state.status === 'done' && (
        <div className="grid gap-3" role="status">
          <p className="font-medium">
            Imported {state.created} {state.created === 1 ? 'item' : 'items'}
            {state.skipped.length > 0 && `, skipped ${state.skipped.length}`}.{' '}
            <Link href="/items" className="underline">View items</Link>
          </p>
          {state.skipped.length > 0 && (
            <Table>
              <thead>
                <tr>
                  <Th>Row</Th>
                  <Th>Item</Th>
                  <Th>Why it was skipped</Th>
                </tr>
              </thead>
              <tbody>
                {state.skipped.map((s) => (
                  <tr key={s.row}>
                    <Td>{s.row}</Td>
                    <Td>{s.name || '—'}</Td>
                    <Td>{s.reason}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      )}
    </div>
  )
}
