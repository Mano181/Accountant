'use client'

import { useActionState } from 'react'
import { uploadPrintAssetAction, removePrintAssetAction } from './actions'
import { idleState } from '@/lib/action-result'
import { Button, Card, CardHeader, FormError } from '@/components/ui'

function ImageCard({ kind, label, hint, stamp }: { kind: 'logo' | 'signature'; label: string; hint: string; stamp: number | null }) {
  const [state, action, pending] = useActionState(uploadPrintAssetAction, idleState)

  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-semibold">{label}</h3>
      <div className="flex h-24 items-center justify-center rounded-md border border-dashed border-line bg-white p-2">
        {stamp ? (
          // eslint-disable-next-line @next/next/no-img-element -- served by our own authenticated route
          <img src={`/api/business-assets/${kind}?v=${stamp}`} alt={`${label} preview`} className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-xs text-muted">None uploaded</span>
        )}
      </div>
      <form action={action} data-status={state.status} className="grid gap-2">
        <input type="hidden" name="kind" value={kind} />
        <input
          type="file"
          name="file"
          accept="image/png,image/jpeg"
          required
          aria-label={`Choose ${label.toLowerCase()} file`}
          className="text-sm text-ink file:mr-3 file:h-9 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:text-sm file:text-ink"
        />
        <p className="text-xs text-muted">{hint} PNG or JPEG, up to 500 KB.</p>
        <FormError message={state.status === 'error' ? state.message : undefined} />
        {state.status === 'success' && <p className="text-sm text-positive">{state.message}</p>}
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" disabled={pending}>{pending ? 'Uploading…' : 'Upload'}</Button>
        </div>
      </form>
      {stamp && (
        <form action={removePrintAssetAction}>
          <input type="hidden" name="kind" value={kind} />
          <Button type="submit" variant="ghost">Remove {label.toLowerCase()}</Button>
        </form>
      )}
    </div>
  )
}

export function PrintImages({ logoStamp, signatureStamp }: { logoStamp: number | null; signatureStamp: number | null }) {
  return (
    <Card>
      <CardHeader title="Logo and signature" description="Printed on invoices and estimates. Only you and your staff can see them." />
      <div className="grid gap-6 p-4 sm:grid-cols-2">
        <ImageCard kind="logo" label="Logo" hint="Shown at the top left." stamp={logoStamp} />
        <ImageCard kind="signature" label="Signature" hint="Printed above Authorised signatory." stamp={signatureStamp} />
      </div>
    </Card>
  )
}
