'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import type { ImportState } from '@/lib/item-import'
import { Button, FormError, Table, Th, Td } from './ui'

interface Props {
  action: (prev: ImportState, formData: FormData) => Promise<ImportState>
  /** What is being imported, singular and plural, and where to see the result. */
  noun?: { one: string; many: string; listHref: string; listLabel: string }
}

export function ItemImportForm({ action, noun = { one: 'item', many: 'items', listHref: '/items', listLabel: 'View items' } }: Props) {
  const [state, formAction, pending] = useActionState(action, { status: 'idle' } as ImportState)

  return (
    <div className="grid gap-6">
      <form action={formAction} data-status={state.status} className="grid gap-4">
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
            {pending ? 'Importing…' : `Import ${noun.many}`}
          </Button>
        </div>
      </form>

      {state.status === 'done' && (
        <div className="grid gap-3" role="status">
          <p className="font-medium">
            Imported {state.created} {state.created === 1 ? noun.one : noun.many}
            {state.skipped.length > 0 && `, skipped ${state.skipped.length}`}.{' '}
            <Link href={noun.listHref} className="underline">{noun.listLabel}</Link>
          </p>
          {state.skipped.length > 0 && (
            <Table>
              <thead>
                <tr>
                  <Th>Row</Th>
                  <Th>{noun.one[0].toUpperCase() + noun.one.slice(1)}</Th>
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
