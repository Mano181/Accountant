export type SortDir = 'asc' | 'desc'

/** Validate ?sort= against the allowed columns and ?dir= against asc/desc. */
export function listSort<T extends string>(
  sort: string | undefined,
  dir: string | undefined,
  allowed: readonly T[],
  fallback: T,
  defaultDir: SortDir = 'desc',
): { col: T; dir: SortDir } {
  const col = allowed.find((c) => c === sort) ?? fallback
  return { col, dir: dir === 'asc' || dir === 'desc' ? dir : defaultDir }
}

/** Date columns tie-break on createdAt so same-day rows stay in a stable order. */
export function dateOrder(dir: SortDir) {
  return [{ date: dir }, { createdAt: dir }]
}
