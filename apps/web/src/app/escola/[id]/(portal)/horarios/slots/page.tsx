"use client";

import { Suspense } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { HorarioWizard } from "@/components/escola/horarios/HorarioWizard";
import { useHorarioDataContext } from "@/components/escola/horarios/HorarioDataProvider";
import { invalidateSetupStateCache } from "@/lib/setupStateClient";
import { Button } from "@/components/ui/Button";

function ConfigurationPage() {
  const escolaId = useParams<{ id: string }>()?.id ?? "";
  const pathname = usePathname();
  const router = useRouter();
  const query = useSearchParams();
  const turmaId = query?.get("turmaId");
  const { turmas, loading, error, refreshBaseData } = useHorarioDataContext();
  const turma = turmas.find(item => item.id === turmaId);
  const turno = turma?.turno?.toUpperCase();
  const initialTurno = turno === "M" ? "matinal" : turno === "T" ? "tarde" : turno === "N" ? "noite" : null;
  const base = pathname?.includes("/operacoes/horarios") ? "operacoes/horarios" : "horarios";
  const quadroHref = `/escola/${encodeURIComponent(escolaId)}/${base}/quadro${turma ? "?turmaId=" + encodeURIComponent(turma.id) : ""}`;
  function finish() {
    invalidateSetupStateCache(escolaId);
    refreshBaseData();
    router.push(quadroHref);
  }

  if (!escolaId) return <p role="alert">Não foi possível identificar a escola.</p>;
  return <main className={`${PORTAL_PAGE_INSET} space-y-4`}>
    {loading && turmaId ? <p role="status" className="text-sm text-muted-foreground">A identificar a turma…</p>
      : error ? <div role="alert" className="rounded-xl border border-border bg-card p-4 text-sm"><p>{error}</p><Button type="button" variant="outline" onClick={refreshBaseData} className="mt-3">Tentar novamente</Button></div>
      : <>
        {turmaId && !turma && <p role="status" className="rounded-xl border border-border bg-card p-3 text-sm">Turma indisponível no ano lectivo activo. Pode configurar os tempos do turno.</p>}
        <HorarioWizard key={escolaId + ":" + (turma?.id ?? "")} escolaId={escolaId} initialTurno={initialTurno} onFinish={finish} />
      </>}
  </main>;
}

export default function HorariosSlotsPage() {
  return <Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground">A carregar configuração…</p>}><ConfigurationPage /></Suspense>;
}
