import { apiGet } from '../lib/apiFetch'

export interface UserClaim {
  type: string
  value: string
}

// BffEndpoints.MapGet("/bff/user") returns 401 when the session cookie is
// missing or expired -- that's a real, expected "not logged in" outcome,
// not an error.
//
// In-flight requests are shared between callers. /bff/user is the one
// endpoint several independent components ask on mount -- ChatSidebar on
// every page, RequireAuth on the /cart, /checkout and /user/orders
// subtrees, UserMenu and the login/logout pages -- so a signed-out
// /checkout load asked WebBFF the same question four times and logged four
// identical 401 lines, and StrictMode's development double-mount doubled
// that again on the landing page. Sharing the request collapses all of
// them to one.
//
// Cleared as soon as it settles, so this dedupes *overlapping* callers
// rather than caching the session: a later mount (or a login/logout) reads
// the session again instead of reusing claims from a request that already
// finished.
let sessionRequest: Promise<UserClaim[] | null> | null = null

export function getCurrentUser(): Promise<UserClaim[] | null> {
  if (!sessionRequest) {
    sessionRequest = apiGet<UserClaim[]>('/bff/user', { treatAsNull: [401] }).finally(() => {
      sessionRequest = null
    })
  }
  return sessionRequest
}
