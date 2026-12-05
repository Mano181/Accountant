import { PageHeader } from './ui'
import { InvoiceMoreMenu } from './invoice-more-menu'

interface DetailHeaderProps {
  title: string
  /** Usually a StatusBadge. */
  badge?: React.ReactNode
  /** Party, date and what is due. */
  summary?: React.ReactNode
  /** The one thing to do next. */
  primary?: React.ReactNode
  /** Print / PDF / Share. */
  secondary?: React.ReactNode
  /** Everything else, in the "More" menu. */
  more?: { href: string; label: string; target?: string }[]
}

/** The header every document page shares: title + status + summary, one primary action, a "More" menu. */
export function DetailHeader({ title, badge, summary, primary, secondary, more }: DetailHeaderProps) {
  return (
    <PageHeader
      title={title}
      badge={badge}
      description={summary}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {secondary}
          {primary}
          {more && more.length > 0 && <InvoiceMoreMenu items={more} />}
        </div>
      }
    />
  )
}
