// Only concrete public routes; do not exempt the private /escola or /api/escolas trees.
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function validSlug(value: string | undefined): boolean {
  return Boolean(value && value.length <= 150 && slug.test(value));
}
function segments(pathname: string): string[] {
  return pathname.replace(/\/$/, "").split("/").slice(1);
}
export function isPublicSchoolPageRequest(pathname: string, method: string): boolean {
  if (!pathname.startsWith("/") || !["GET", "HEAD"].includes(method)) return false;
  const [root, school, action, detail, ...extra] = segments(pathname);
  if (!validSlug(school) || extra.length) return false;
  if (root === "escolas") return action === undefined;
  if (root !== "admissoes") return false;
  if (action === undefined) return true;
  if (action === "candidatar") return detail === undefined;
  return action === "consultar" && (detail === undefined || detail === "print");
}
export function isPublicAdmissionApiRequest(pathname: string, method: string): boolean {
  if (!pathname.startsWith("/api/public/admissoes/")) return false;
  const [, , , school, action, ...extra] = segments(pathname);
  if (extra.length || !validSlug(school)) return false;
  if (school === "documentos" && (action === "signed-url" || action === "upload")) return method === "POST";
  if (action === "candidatar") return method === "POST";
  if (action === "configuracao") return method === "GET" || method === "HEAD";
  return action === "consultar" && ["GET", "HEAD", "POST"].includes(method);
}
