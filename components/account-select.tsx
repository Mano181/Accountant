import { Field, Select } from './ui'

/**
 * Optional "Account" choice on forms that move money. Left on automatic, cash goes to the Cash
 * account and everything else to the main bank account. Hidden until there is a real choice.
 */
export function AccountSelect({
  accounts,
  label = 'Account',
  defaultValue = '',
}: {
  accounts?: { id: string; name: string }[]
  label?: string
  defaultValue?: string
}) {
  if (!accounts || accounts.length < 2) return null
  return (
    <Field label={label} htmlFor="accountId" hint="Leave on automatic unless you use more than one bank or UPI account.">
      <Select id="accountId" name="accountId" defaultValue={defaultValue}>
        <option value="">Automatic</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>{a.name}</option>
        ))}
      </Select>
    </Field>
  )
}
