import type { UserTenant } from "@/lib/getUserTenants";

export type ProductContext = "k12" | "formacao";

function resolveK12Path(tenant: UserTenant): string {
  const escolaParam = tenant.tenantSlug || tenant.tenantId;

  switch (tenant.role) {
    case "super_admin":
    case "global_admin":
      return "/super-admin";
    case "diretor":
      return `/escola/${escolaParam}/direccao`;
    case "diretor_pedagogico":
      return `/escola/${escolaParam}/admin/dashboard`;
    case "admin":
    case "admin_escola":
    case "staff_admin":
      return `/escola/${escolaParam}/admin/dashboard`;
    case "admin_secretaria":
    case "admin_financeiro":
      return `/escola/${escolaParam}/operacoes/dashboard`;
    case "secretaria":
    case "secretaria_financeiro":
      return `/escola/${escolaParam}/secretaria`;
    case "financeiro":
      return `/escola/${escolaParam}/financeiro`;
    case "professor":
      return `/escola/${escolaParam}/professor`;
    case "aluno":
    case "encarregado":
      return `/escola/${escolaParam}/aluno/dashboard`;
    default:
      return `/escola/${escolaParam}/dashboard`;
  }
}

export function resolveTenantRoute(tenant: UserTenant): { product: ProductContext; path: string } {
  if (tenant.tenantType === "solo_creator") {
    return { product: "formacao", path: "/mentor/dashboard" };
  }

  if (tenant.tenantType === "formacao") {
    if (tenant.role === "formacao_secretaria") return { product: "formacao", path: "/secretaria/catalogo-cursos" };
    if (tenant.role === "formacao_financeiro") return { product: "formacao", path: "/financeiro/dashboard" };
    if (tenant.role === "formador") return { product: "formacao", path: "/agenda" };
    if (tenant.role === "formando") return { product: "formacao", path: "/meus-cursos" };
    return { product: "formacao", path: "/admin/dashboard" };
  }

  return { product: "k12", path: resolveK12Path(tenant) };
}

/** Syntax only. Use for the contextual heading as well as the tenant return
 * allowlist, never as evidence of identity or authorization. */
export function isPautaNotesTarget(target: URL): boolean {
  const validPath=/^\/documentos\/pauta\/[op]-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/notas$/.test(target.pathname);
  const values=target.searchParams.getAll("v");
  return validPath && !target.hash && values.length===1 &&
    Array.from(target.searchParams.keys()).length===1 && /^[0-9a-f]{64}$/.test(values[0]);
}

/** A previous browser account may leave a return URL for a different school
 * or portal. It is a navigation hint, never an authorization grant. */
export function resolveTenantReturnTarget(raw: string | null | undefined, base: string, tenant: UserTenant): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const origin = new URL(base).origin;
    const target = new URL(raw, origin);
    if (target.origin !== origin || target.username || target.password) return null;
    if (["/login", "/redirect", "/logout"].includes(target.pathname.replace(/\/$/, ""))) return null;
    if (target.pathname.startsWith("/documentos/pauta/")) {
      // A public document reference contains no tenant/student id. It is only
      // a navigation hint; the authenticated consultation proves ownership.
      if (tenant.tenantType!=="k12" || tenant.role!=="aluno" || !isPautaNotesTarget(target)) return null;
      return target.toString();
    }
    if (tenant.tenantType === "k12") {
      const canonical = resolveTenantRoute(tenant).path.split("/").filter(Boolean);
      const requested = target.pathname.split("/").filter(Boolean);
      if (canonical[0] === "escola") {
        if (requested[0] !== "escola" ||
            ![tenant.tenantId, tenant.tenantSlug].includes(requested[1]) ||
            requested[2] !== canonical[2]) return null;
      } else if (requested[0] !== canonical[0]) return null;
    }
    return target.toString();
  } catch {
    return null;
  }
}
