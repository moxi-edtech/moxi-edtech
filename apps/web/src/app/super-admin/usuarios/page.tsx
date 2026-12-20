import Link from "next/link";
import { Shield } from "lucide-react";
import { SuperAdminUsuariosListClient } from "@/components/super-admin/UsuariosListClient";
import AuditPageView from "@/components/audit/AuditPageView";

export const dynamic = 'force-dynamic'

export default async function Page() {
  return (
    <>
      <AuditPageView portal="super_admin" acao="PAGE_VIEW" entity="usuarios_list" />
      {process.env.KLASSE_IDENTITY_ADMIN_READ === "true" && <Link href="/super-admin/identidades" className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium text-klasse-green"><Shield className="size-4"/>Identidades e acessos</Link>}
      <SuperAdminUsuariosListClient identityAdminEnabled={process.env.KLASSE_IDENTITY_ADMIN_READ === "true"} />
    </>
  );
}
