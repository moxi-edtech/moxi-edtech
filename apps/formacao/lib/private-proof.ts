const PREFIX = "/storage/v1/object/public/formacao-comprovativos/";
const AUTH_PREFIX = "/storage/v1/object/authenticated/formacao-comprovativos/";

export function privateProofPath(raw: string, projectUrl: string): string | null {
  try {
    const url = new URL(raw);
    if (url.origin !== new URL(projectUrl).origin || url.username || url.password) return null;
    const prefix = [PREFIX, AUTH_PREFIX].find(value => url.pathname.startsWith(value));
    if (!prefix) return null;
    const parts = url.pathname.slice(prefix.length).split("/").map(decodeURIComponent);
    if (parts.some(part => !part || part === "." || part === ".." || part.includes("%") || /[\\/\x00-\x1f]/.test(part))) return null;
    return parts.join("/");
  } catch { return null; }
}

export function privateProofLink(kind: "staging" | "payment", id: string, raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const format = /\.pdf(?:[?#]|$)/i.test(raw) ? "?format=pdf" : "";
  return `/api/formacao/comprovativos/${kind}/${encodeURIComponent(id)}${format}`;
}

export function proofBelongsToSchool(path: string, school: string) {
  const parts = path.split("/");
  return parts.length === 3 && parts[0] === school;
}
export function proofBelongsToPayment(path: string, school: string, userId: string, itemId: string) {
  const parts = path.split("/");
  return parts.length === 5 && parts[0] === "comprovativos-mensalidade" && parts[1] === "pagamentos" &&
    parts[2] === school && parts[3] === userId && parts[4].startsWith(itemId + "-");
}
