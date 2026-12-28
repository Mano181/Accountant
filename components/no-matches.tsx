import { EmptyState, LinkButton } from './ui'

/** The empty state of a list that has records, when the search or filters hide them all. */
export function NoMatches({ clearHref }: { clearHref: string }) {
  return (
    <EmptyState
      title="Nothing matches"
      description="Try another search, status or date range."
      action={<LinkButton href={clearHref} variant="secondary">Clear filters</LinkButton>}
    />
  )
}
