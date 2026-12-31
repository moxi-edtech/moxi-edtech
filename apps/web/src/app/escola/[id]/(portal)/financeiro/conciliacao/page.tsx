"use client";

import { useParams } from "next/navigation";
import { ConciliacaoBancaria } from "@/components/financeiro/ConciliacaoBancaria";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

export default function ConciliacaoPage() {
  const escolaId = useParams<{ id: string }>()?.id;
  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader
        title="Conciliação bancária"
        breadcrumbs={[
          { label: "Início", href: `/escola/${escolaId}` },
          { label: "Financeiro", href: `/escola/${escolaId}/financeiro` },
          { label: "Conciliação" },
        ]}
      />
      <ConciliacaoBancaria />
    </div>
  );
}
