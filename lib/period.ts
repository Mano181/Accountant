/**
 * Locked periods: once the owner locks a month (e.g. after GST is filed), no document dated on
 * or before the lock date can be created, edited or cancelled.
 */
export function periodLockError(
  business: { lockedThrough?: Date | null },
  ...dates: (Date | null | undefined)[]
): string | null {
  const locked = business.lockedThrough
  if (!locked) return null
  for (const d of dates) {
    if (d && d.getTime() <= locked.getTime()) {
      return `Books are locked up to ${locked.toLocaleDateString('en-IN')}. Ask the owner to unlock before changing documents dated on or before then.`
    }
  }
  return null
}
