"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { buildConfigMenuItems } from "../_shared/menuItems";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";

/**
 * Avançado não tem definições editáveis pela escola hoje: registos de
 * auditoria, permissões e políticas de acesso são geridos pela plataforma.
 * Esta página não grava nada nem anuncia sucesso sem efeito — aponta para
 * as superfícies reais (acessos e Estado da escola).
 */
export default function AvancadoConfiguracoesPage() {
  const params = useParams() as { id?: string };
  const escolaId = params?.id;
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const pathname = usePathname();
  const base = buildContextualPortalHref(escolaParam, "/admin/configuracoes", pathname);
  const menuItems = buildConfigMenuItems(base);

  return (
    <ConfigSystemShell
      escolaId={escolaParam ?? ""}
      title="Avançado"
      subtitle="Registos, permissões e políticas geridos pela plataforma."
      menuItems={menuItems}
      showInternalMenu={false} compact
      embedded
      backHref={base}
      prevHref={`${base}/fluxos`}
      nextHref={`${base}/sandbox`}
      testHref={`${base}/sandbox`}
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
          <p>
            Não há definições avançadas para alterar aqui. Os registos de
            auditoria e as políticas de acesso são mantidos pela KLASSE para
            proteger os dados da escola.
          </p>
          <p className="mt-2">O que pode gerir directamente:</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href={buildContextualPortalHref(escolaParam, "/admin/gestao-acessos", pathname)}
              className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 text-sm font-medium text-foreground"
            >
              Gerir acessos e papéis
            </Link>
            <Link
              href={`${base}/sistema`}
              className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 text-sm font-medium text-foreground"
            >
              Ver Estado da escola
            </Link>
          </div>
        </div>
      </div>
    </ConfigSystemShell>
  );
}
