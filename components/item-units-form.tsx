'use client'

import { useActionState, useState } from 'react'
import { idleState, type ActionState } from '@/lib/action-result'
import { UNITS } from '@/lib/states'
import { stockText } from '@/lib/units'
import { Button, Field, FormError, Input, Select } from './ui'

interface PackFieldsProps {
  unit: string
  packUnit: string
  packSize: string
  onPackUnit: (v: string) => void
  onPackSize: (v: string) => void
  packPriceDefault?: string
  errors?: Record<string, string>
}

/** "1 BOX = 100 PCS", and what a BOX sells for. Shared by the new-item form and the item's page. */
export function PackFields({ unit, packUnit, packSize, onPackUnit, onPackSize, packPriceDefault, errors }: PackFieldsProps) {
  return (
    <>
      <Field label="Bigger unit" htmlFor="packUnit" error={errors?.packUnit} hint="Optional: BOX, or ROL for a coil of wire.">
        <Select id="packUnit" name="packUnit" value={packUnit} onChange={(e) => onPackUnit(e.target.value)}>
          <option value="">None, one unit only</option>
          {UNITS.filter((u) => u !== unit).map((u) => <option key={u} value={u}>{u}</option>)}
        </Select>
      </Field>
      {packUnit && (
        <>
          <Field label={`How many ${unit} in 1 ${packUnit}`} htmlFor="packSize" error={errors?.packSize} required>
            <Input id="packSize" name="packSize" type="number" inputMode="decimal" step="0.001" min="1" value={packSize} onChange={(e) => onPackSize(e.target.value)} placeholder="100" required />
          </Field>
          <Field label={`Sale price per ${packUnit}`} htmlFor="packPrice" error={errors?.packPrice} hint={`Optional. Blank means the ${unit} price × ${packSize || 'the number above'}.`}>
            <Input id="packPrice" name="packPrice" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={packPriceDefault} />
          </Field>
        </>
      )}
    </>
  )
}

interface Props {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  item: { unit: string; packUnit: string; packSize: string; packPrice: string; salePrice: string; stockQty: string }
}

/** Set up selling an item loose and by the box, on an item that already has stock. */
export function ItemUnitsForm({ action, item }: Props) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  const [unit, setUnit] = useState(item.unit)
  const [packUnit, setPackUnit] = useState(item.packUnit)
  const [packSize, setPackSize] = useState(item.packSize)

  const converting = unit !== item.unit
  const size = Number(packSize)
  const newStock = converting ? String(Math.round(Number(item.stockQty) * size * 1000) / 1000) : item.stockQty
  const ready = packUnit !== '' && size > 1

  function pickLoose(next: string) {
    setUnit(next)
    // The unit it is counted in today becomes the bigger one
    if (next !== item.unit) setPackUnit(item.unit)
    else setPackUnit(item.packUnit)
  }

  return (
    <form
      action={formAction}
      data-status={state.status}
      className="grid gap-4"
      onSubmit={(e) => {
        if (converting && !window.confirm(`Count this item in ${unit} from now on? Its stock becomes ${stockText(newStock, { unit, packUnit, packSize })}. Its value and old bills stay the same.`)) e.preventDefault()
      }}
    >
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Loose unit" htmlFor="looseUnit" error={errors?.unit} hint="The smallest you sell. Stock is counted in this.">
          <Select id="looseUnit" name="unit" value={unit} onChange={(e) => pickLoose(e.target.value)}>
            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </Select>
        </Field>
        <PackFields unit={unit} packUnit={packUnit} packSize={packSize} onPackUnit={setPackUnit} onPackSize={setPackSize} packPriceDefault={item.packPrice || (converting && Number(item.salePrice) > 0 ? item.salePrice : '')} errors={errors} key={String(converting)} />
        {converting && (
          <Field label={`Sale price per ${unit}`} htmlFor="looseSalePrice" error={errors?.salePrice} hint={`Optional. Blank means the ${item.unit} price ÷ ${packSize || 'the number above'}.`}>
            <Input id="looseSalePrice" name="salePrice" type="number" inputMode="decimal" step="0.01" min="0" />
          </Field>
        )}
      </div>
      {ready && (
        <p className="rounded-md bg-canvas px-3 py-2 text-sm">
          1 {packUnit} = {packSize} {unit}. Stock {converting ? 'becomes' : 'is'} <span className="font-medium">{stockText(newStock, { unit, packUnit, packSize })}</span>.
        </p>
      )}
      <Button type="submit" variant="secondary" size="sm" disabled={pending} className="justify-self-start">{pending ? 'Saving…' : 'Save units'}</Button>
    </form>
  )
}
