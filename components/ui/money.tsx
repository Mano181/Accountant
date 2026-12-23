import { formatINR } from '@/lib/gst'
import { cn } from '@/lib/utils'

type MoneyValue = Parameters<typeof formatINR>[0]

interface MoneyProps {
  value: MoneyValue
  /** Drop the ₹ sign (e.g. inside a column already headed "₹"). */
  bare?: boolean
  className?: string
}

/** The one place an amount is shown as rupees: Indian grouping, two decimals, tabular figures. */
export function Money({ value, bare, className }: MoneyProps) {
  return (
    <span className={cn('money', className)}>
      {!bare && <span className="mr-px font-normal opacity-60">₹</span>}
      {formatINR(value)}
    </span>
  )
}
