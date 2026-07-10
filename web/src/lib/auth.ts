/**
 * Current user via the SWA auth endpoint `/.auth/me`. Name-derivation matches
 * the legacy getCurrentUser(): userDetails (email) → "First Last" title-cased.
 * Falls back to a local dev user when unauthenticated (e.g. `npm run dev`).
 */
import { useQuery } from '@tanstack/react-query'

export interface CurrentUser {
  email: string
  name: string
}

interface ClientPrincipal {
  userDetails: string
  userId?: string
  identityProvider?: string
  userRoles?: string[]
}

const LOCAL_USER: CurrentUser = { email: 'local-user', name: 'Local User' }

function deriveName(email: string): string {
  const local = email.split('@')[0] ?? email
  return local
    .replace(/\./g, ' ')
    .replace(/\b\w/g, (l) => l.toUpperCase())
}

export async function fetchCurrentUser(): Promise<CurrentUser> {
  try {
    const res = await fetch('/.auth/me')
    const d = (await res.json()) as { clientPrincipal?: ClientPrincipal | null }
    if (d.clientPrincipal) {
      return { email: d.clientPrincipal.userDetails, name: deriveName(d.clientPrincipal.userDetails) }
    }
    return LOCAL_USER
  } catch {
    return LOCAL_USER
  }
}

/** Never rejects — resolves to LOCAL_USER on any failure, so the shell always renders. */
export function useCurrentUser() {
  return useQuery({
    queryKey: ['current-user'],
    queryFn: fetchCurrentUser,
    staleTime: Infinity,
  })
}
