/**
 * Persistent presentation preference for deferred Assist findings.
 * Follows the identity-card-cache envelope pattern: versioned key scoped by
 * actor/school/year/finding, strict validation on read, expiry, pruning.
 * Stores no finding content, names or sensitive data — only a deferral
 * count and its expiry. Same-browser only; it never alters a finding.
 */
export type AssistDeferral = { count: number; until: number };

const PREFIX = "klasse:assist-defer:v1:";
export const ASSIST_DEFERRAL_MAX_MS = 8 * 60 * 60 * 1000;
const MAX_ENTRIES = 48;

export function assistDeferralKey(actor: string, school: string, yearId: string | null, code: string): string {
  return `${PREFIX}${actor}:${school}:${yearId ?? ""}:${code}`;
}

export function parseAssistDeferral(raw: string | null, now: number): AssistDeferral | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as { version?: unknown; count?: unknown; until?: unknown };
    if (value.version !== 1) return null;
    if (!Number.isSafeInteger(value.count) || (value.count as number) < 1 || (value.count as number) > 3) return null;
    if (typeof value.until !== "number" || !Number.isFinite(value.until)) return null;
    if (value.until <= now || value.until > now + ASSIST_DEFERRAL_MAX_MS) return null;
    return { count: value.count as number, until: value.until };
  } catch {
    return null;
  }
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readAssistDeferral(actor: string, school: string, yearId: string | null, code: string, now = Date.now()): AssistDeferral | null {
  const store = storage();
  if (!store) return null;
  const key = assistDeferralKey(actor, school, yearId, code);
  try {
    const parsed = parseAssistDeferral(store.getItem(key), now);
    if (!parsed) store.removeItem(key);
    return parsed;
  } catch {
    return null;
  }
}

export function writeAssistDeferral(actor: string, school: string, yearId: string | null, code: string, deferral: AssistDeferral): void {
  const store = storage();
  if (!store) return;
  try {
    pruneAssistDeferrals();
    store.setItem(assistDeferralKey(actor, school, yearId, code),
      JSON.stringify({ version: 1, count: deferral.count, until: deferral.until }));
  } catch {
    // Private mode / quota: deferral stays session-only, never an error.
  }
}

export function clearAssistDeferral(actor: string, school: string, yearId: string | null, code: string): void {
  try {
    storage()?.removeItem(assistDeferralKey(actor, school, yearId, code));
  } catch { /* presentation preference only */ }
}

/** Drop expired/invalid entries and cap the total, oldest expiry first. */
export function pruneAssistDeferrals(now = Date.now()): void {
  const store = storage();
  if (!store) return;
  try {
    const live: Array<{ key: string; until: number }> = [];
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      const parsed = parseAssistDeferral(store.getItem(key), now);
      if (!parsed) store.removeItem(key);
      else live.push({ key, until: parsed.until });
    }
    live.sort((a, b) => a.until - b.until);
    for (const entry of live.slice(0, Math.max(0, live.length - MAX_ENTRIES))) store.removeItem(entry.key);
  } catch { /* presentation preference only */ }
}
