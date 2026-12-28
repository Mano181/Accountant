'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { addCategoryAction, deleteCategoryAction, renameCategoryAction } from '@/app/(app)/items/categories/actions'
import { idleState } from '@/lib/action-result'
import { ConfirmDeleteButton } from './confirm-delete-button'
import { Button, Field, FormError, Input } from './ui'

export function AddCategoryForm() {
  const [state, formAction, pending] = useActionState(addCategoryAction, idleState)
  const error = state.status === 'error' ? state.fieldErrors?.name : undefined
  return (
    <form action={formAction} data-status={state.status} className="flex flex-wrap items-end gap-3">
      <FormError message={state.status === 'error' && !error ? state.message : undefined} />
      <Field label="New category" htmlFor="name" error={error}>
        <Input id="name" name="name" maxLength={60} required placeholder="e.g. Fans" />
      </Field>
      <Button type="submit" disabled={pending}>{pending ? 'Adding…' : 'Add category'}</Button>
      {state.status === 'success' && <p role="status" className="text-sm text-muted">{state.message}</p>}
    </form>
  )
}

export function CategoryRow({ name, count, names }: { name: string; count: number; names: string[] }) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
        <Link href={`/items?category=${encodeURIComponent(name)}`} className="font-medium text-brand hover:underline">{name}</Link>
        <span className="ml-2 text-xs text-muted">{count} item{count === 1 ? '' : 's'}</span>
      </div>
      <form
        // A fresh row after a rename, so the box never shows the old name
        key={name}
        action={renameCategoryAction}
        className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none"
        onSubmit={(e) => {
          const to = String(new FormData(e.currentTarget).get('to')).trim().toLowerCase()
          const other = names.find((n) => n !== name && n.toLowerCase() === to)
          if (other && !window.confirm(`Merge "${name}" into "${other}"? This can't be undone.`)) e.preventDefault()
        }}
      >
        <input type="hidden" name="from" value={name} />
        <Input name="to" defaultValue={name} maxLength={60} required aria-label={`New name for ${name}`} />
        <Button type="submit" variant="secondary" size="sm">Rename</Button>
      </form>
      <ConfirmDeleteButton
        action={deleteCategoryAction}
        hiddenFields={{ name }}
        triggerLabel="Delete"
        triggerVariant="ghost"
        title={`Delete "${name}"?`}
        description={`${count} item${count === 1 ? '' : 's'} will have no category. The items themselves are not deleted.`}
        confirmLabel="Delete category"
      />
    </li>
  )
}
