/**
 * Startup facts captured ONCE, at module load, from the initial URL/session —
 * BEFORE normalizeLegacyHash() rewrites the hash and BEFORE FEVault stamps the
 * once-per-session flag. Import this before those side effects run.
 */
import { PRODUCT_BY_ID } from './nav'

/** True on the first app load of this browser session (drives the vault intro + exec landing). */
export const FRESH_SESSION: boolean = (() => {
  try {
    return !sessionStorage.getItem('fe_vault_seen')
  } catch {
    return false
  }
})()

/** True if the initial URL is an external deep link (`#product` / `#product/subpage`). */
export const HAS_DEEP_LINK: boolean = (() => {
  const seg = (window.location.hash || '').replace(/^#\/?/, '').split('/')[0]
  return !!seg && !!PRODUCT_BY_ID[seg]
})()
