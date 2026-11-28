import { Field, Input, Textarea, HelpHint } from './ui'

interface BankFieldsProps {
  defaults?: {
    bankName?: string
    bankAccountNo?: string
    bankIfsc?: string
    upiId?: string
    termsAndConditions?: string
  }
  errors?: Record<string, string>
}

/** Payment details and terms that print on every invoice. */
export function BankFields({ defaults, errors }: BankFieldsProps) {
  return (
    <fieldset className="grid gap-4 border-t border-line pt-5">
      <legend className="text-sm font-semibold">Payment details on invoices</legend>
      <p className="-mt-2 text-sm text-muted">
        Optional. Printed on the invoice PDF so customers know how to pay you.
      </p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Bank name" htmlFor="bankName" error={errors?.bankName}>
          <Input id="bankName" name="bankName" maxLength={100} defaultValue={defaults?.bankName ?? ''} />
        </Field>
        <Field label="Account number" htmlFor="bankAccountNo" error={errors?.bankAccountNo}>
          <Input id="bankAccountNo" name="bankAccountNo" inputMode="numeric" maxLength={30} defaultValue={defaults?.bankAccountNo ?? ''} />
        </Field>
        <Field label="IFSC" htmlFor="bankIfsc" error={errors?.bankIfsc}>
          <Input id="bankIfsc" name="bankIfsc" maxLength={11} className="uppercase" placeholder="HDFC0001234" defaultValue={defaults?.bankIfsc ?? ''} />
        </Field>
        <Field
          label={<>UPI ID<HelpHint text="With a UPI ID, each invoice PDF shows a QR code for the amount still due, so customers can pay from any UPI app." /></>}
          htmlFor="upiId"
          error={errors?.upiId}
        >
          <Input id="upiId" name="upiId" maxLength={100} placeholder="shopname@okbank" defaultValue={defaults?.upiId ?? ''} />
        </Field>
      </div>
      <Field label="Terms and conditions" htmlFor="termsAndConditions" error={errors?.termsAndConditions} hint="Printed at the bottom of every invoice.">
        <Textarea id="termsAndConditions" name="termsAndConditions" maxLength={1000} defaultValue={defaults?.termsAndConditions ?? ''} />
      </Field>
    </fieldset>
  )
}
