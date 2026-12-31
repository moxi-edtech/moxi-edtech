// Public credentials can be either legacy JWTs or opaque publishable keys.
// Opaque keys have no project claim: verify them against the fixed stage
// gateway before any authenticated QA request; never accept backend keys.
const STAGE = "https://hjmcxqchhqrjxdwrootk.supabase.co";
export function opaqueStagePublicKey(key) {
  return typeof key === "string" && /^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(key);
}
export function publicOnlyHeaders(key, accessToken) {
  return { apikey: key, ...((accessToken || !opaqueStagePublicKey(key)) ? { Authorization: "Bearer " + (accessToken || key) } : {}) };
}
export async function verifyOpaqueStagePublicKey(key, request = fetch) {
  if (!opaqueStagePublicKey(key)) return;
  const path = STAGE + "/auth/v1/health";
  for (const [headers, expected] of [[{ apikey: key }, 200], [{}, 401]]) {
    const result = await request(path, { headers, redirect: "error", signal: AbortSignal.timeout(20000) });
    if (result.status !== expected) throw new Error("STAGE_PUBLIC_KEY_GATEWAY_UNVERIFIED");
    await result.body?.cancel();
  }
}
