'use client'

import { createContext, useContext } from 'react'

const RoleContext = createContext<'OWNER' | 'STAFF'>('OWNER')

/** Lets deep client components (e.g. the item dialog) hide owner-only fields such as cost price. */
export function RoleProvider({ role, children }: { role: 'OWNER' | 'STAFF'; children: React.ReactNode }) {
  return <RoleContext.Provider value={role}>{children}</RoleContext.Provider>
}

export function useIsOwner() {
  return useContext(RoleContext) === 'OWNER'
}
