/** Server-to-server API credentials are not user access tokens. */
export function supabaseRestHeaders(key: string): Record<string, string> {
  // New opaque keys are accepted on apikey. Keep JWT compatibility while
  // old deployments are being migrated, without treating opaque keys as JWTs.
  const legacyJwt = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)
  return legacyJwt ? { apikey: key, Authorization: 'Bearer ' + key } : { apikey: key }
}
