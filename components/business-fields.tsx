import { GST_STATES } from '@/lib/states'
import { syncStateFromGstin } from '@/lib/gstin-dom'
import { Field, Input, Textarea, Select, HelpHint } from './ui'

interface BusinessFieldsProps {
  defaults?: {
    name?: string
    stateCode?: string
    gstin?: string
    address?: string
    phone?: string
    email?: string
    invoicePrefix?: string
    nonGstPrefix?: string
    defaultPaymentTermsDays?: string
  }
  errors?: Record<string, string>
}

export function BusinessFields({ defaults, errors }: BusinessFieldsProps) {
  return (
    <>
      <Field label="Business name" htmlFor="name" error={errors?.name} required>
        <Input
          id="name"
          name="name"
          maxLength={150}
          placeholder="Raman Traders"
          defaultValue={defaults?.name ?? ''}
          required
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label="State"
          htmlFor="stateCode"
          error={errors?.stateCode}
          hint="Decides CGST/SGST vs IGST on your invoices."
          required
        >
          <Select
            id="stateCode"
            name="stateCode"
            defaultValue={defaults?.stateCode ?? ''}
            required
          >
            <option value="" disabled>
              Select a state
            </option>
            {GST_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code} - {s.name}
              </option>
            ))}
          </Select>
        </Field>

        <Field
          label={<>GSTIN<HelpHint text="Your own 15-character GST registration number. It prints on your invoices. Leave blank if you are not registered for GST." /></>}
          htmlFor="gstin"
          error={errors?.gstin}
          hint="Optional. Leave blank if unregistered."
        >
          <Input
            id="gstin"
            name="gstin"
            maxLength={15}
            className="uppercase"
            placeholder="33AAAAA0000A1Z5"
            defaultValue={defaults?.gstin ?? ''}
            onInput={(e) => syncStateFromGstin(e.currentTarget.value.toUpperCase())}
          />
        </Field>
      </div>

      <Field label="Address" htmlFor="address" error={errors?.address}>
        <Textarea
          id="address"
          name="address"
          maxLength={500}
          placeholder="Shop address, city, PIN"
          defaultValue={defaults?.address ?? ''}
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Phone" htmlFor="phone" error={errors?.phone}>
          <Input
            id="phone"
            name="phone"
            type="tel"
            defaultValue={defaults?.phone ?? ''}
          />
        </Field>

        <Field label="Email" htmlFor="email" error={errors?.email}>
          <Input
            id="email"
            name="email"
            type="email"
            defaultValue={defaults?.email ?? ''}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label="Invoice prefix"
          htmlFor="invoicePrefix"
          error={errors?.invoicePrefix}
          hint="Invoice numbers look like INV/26-27/0001 and restart each financial year."
        >
          <Input
            id="invoicePrefix"
            name="invoicePrefix"
            maxLength={12}
            defaultValue={defaults?.invoicePrefix ?? 'INV-'}
          />
        </Field>

        <Field
          label="Non-GST bill prefix"
          htmlFor="nonGstPrefix"
          error={errors?.nonGstPrefix}
          hint="Bills without GST are numbered separately, like BOS/26-27/0001."
        >
          <Input
            id="nonGstPrefix"
            name="nonGstPrefix"
            maxLength={12}
            defaultValue={defaults?.nonGstPrefix ?? 'BOS-'}
          />
        </Field>
      </div>

      <Field
        label="Default payment terms (days)"
        htmlFor="defaultPaymentTermsDays"
        error={errors?.defaultPaymentTermsDays}
        hint="Auto-fills the due date on new invoices. Leave blank for no default."
      >
        <Input
          id="defaultPaymentTermsDays"
          name="defaultPaymentTermsDays"
          type="number"
          min={0}
          max={365}
          placeholder="e.g. 30"
          defaultValue={defaults?.defaultPaymentTermsDays ?? ''}
        />
      </Field>
    </>
  )
}
