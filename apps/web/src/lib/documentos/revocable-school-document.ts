// The link is a locator, not a credential. Every GET uses the current session.
export const REVOCABLE_SCHOOL_BUCKETS = ["pautas_oficiais_fechadas", "fichas-inscricao", "candidaturas"] as const;
export type RevocableSchoolBucket = typeof REVOCABLE_SCHOOL_BUCKETS[number];
export function isRevocableSchoolBucket(bucket: string): bucket is RevocableSchoolBucket {
  return (REVOCABLE_SCHOOL_BUCKETS as readonly string[]).includes(bucket);
}
export function validSchoolDocumentPath(path: string) {
  const parts = path.split("/");
  return path.length <= 1024 && parts.length >= 2 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parts[0]) &&
    parts.every(part => part.length > 0 && part !== "." && part !== ".." && !/[\\%?#:\x00-\x1f\x7f]/.test(part));
}
export function schoolDocumentUrl(bucket: RevocableSchoolBucket, path: string) {
  if (!validSchoolDocumentPath(path)) throw new Error("Caminho de documento inválido.");
  return "/api/escola/documentos/download?" + new URLSearchParams({ bucket, path }).toString();
}
/** Convert only known legacy Supabase locators; never reuse a bearer token. */
export function admissionDocumentPath(value: string, storageOrigin?: string) {
  if (!/^https?:/i.test(value)) return validSchoolDocumentPath(value) ? value : null;
  try {
    const url = new URL(value);
    if (!storageOrigin || url.origin !== new URL(storageOrigin).origin) return null;
    const prefix = ["/storage/v1/object/sign/candidaturas/", "/storage/v1/object/authenticated/candidaturas/"].find(p => url.pathname.startsWith(p));
    if (!prefix) return null;
    const path = decodeURIComponent(url.pathname.slice(prefix.length));
    return validSchoolDocumentPath(path) ? path : null;
  } catch { return null; }
}
