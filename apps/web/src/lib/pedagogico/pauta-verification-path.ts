// Exact public document routes; never include /notas, mutations, or unknown subpaths.
const reference = "[op]-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const page = new RegExp("^/documentos/pauta/"+reference+"/?$");
const api = new RegExp("^/api/public/documentos/pauta/"+reference+"/?$");
export function isPublicPautaVerificationPage(pathname: string): boolean { return page.test(pathname); }
export function isPublicPautaVerificationRequest(pathname:string,method:string):boolean {
  return (method==="GET"||method==="HEAD") && (page.test(pathname)||api.test(pathname));
}
