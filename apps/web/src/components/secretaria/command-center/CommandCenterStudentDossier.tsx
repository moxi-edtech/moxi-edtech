"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, RefreshCw } from "lucide-react";

import { DossierAcademicResults } from "@/components/aluno/DossierAcademicResults";
import { DossierAcademicAttendance } from "@/components/aluno/DossierAcademicAttendance";
import AcademicClassOrganization from "@/components/institutional-access/AcademicClassOrganization";
import { DossierTabs } from "@/components/aluno/DossierTabs";
import { BolsaIntegralCard } from "@/components/aluno/BolsaIntegralCard";
import { CurrentYearEnrollmentPanel } from "@/components/aluno/CurrentYearEnrollmentPanel";
import {
  DossierDocumentosSection,
  DossierFinanceiroSection,
  DossierHistoricoSection,
  DossierHistoricoTransitadoSection,
  DossierPerfilSection,
} from "@/components/aluno/DossierSeccoes";
import type { AlunoNormalizado } from "@/lib/aluno/types";
import type { AlunoServicoFinanceiro } from "@/lib/financeiro/servicosPagamento";

type DossierResponse = {
  ok?: boolean;
  error?: string;
  aluno?: AlunoNormalizado;
  servicos?: AlunoServicoFinanceiro[];
  academicOnly?: boolean;
  canReadAttendance?: boolean;
  canReadGrades?: boolean;
  canEditNome?: boolean;
  canManageBolsa?: boolean;
};

export function CommandCenterStudentDossier({
  escolaId,
  alunoId,
  refreshKey = 0,
  academicOnly = false,
  academicYearId,
  onAcademicStudent,
  onAcademicEnrollmentChanged,
  onPagar,
  onFinanceiroAlterado,
}: {
  escolaId: string;
  alunoId: string;
  refreshKey?: number;
  academicOnly?: boolean;
  academicYearId?: string;
  onAcademicEnrollmentChanged?:()=>void;
  onPagar?: () => void;
  /** Avisa os restantes separadores; a ficha relê com a nova revisão. */
  onFinanceiroAlterado?: () => void;
  onAcademicStudent?: (student:{id:string;label:string;subtitle?:string|null})=>void;
}) {
  const [data, setData] = useState<{
    aluno: AlunoNormalizado;
    servicos: AlunoServicoFinanceiro[];
    schoolScope: string;
    yearScope: string | null;
    academicOnly: boolean;
    canReadAttendance: boolean;
    canReadGrades: boolean;
    canEditNome: boolean;
    canManageBolsa: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [lastConfirmedAt, setLastConfirmedAt] = useState<Date | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    // Preserve the current student's snapshot while revalidating; never display
    // a different student's cached values after a context switch.
    setData(current => current?.aluno.id === alunoId && current.schoolScope === escolaId
      && current.academicOnly === academicOnly && current.yearScope === (academicYearId ?? null) ? current : null);
    const params = new URLSearchParams({escola_id:escolaId});
    if(academicOnly){params.set("context","academic");if(academicYearId)params.set("ano_letivo_id",academicYearId);}
    void fetch("/api/secretaria/alunos/" + encodeURIComponent(alunoId) + "/dossier?" + params.toString(), {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => ({
        response,
        body: (await response.json().catch(() => ({}))) as DossierResponse,
      }))
      .then(({ response, body }) => {
        if (controller.signal.aborted) return;
        if (!response.ok || !body.ok || !body.aluno || body.aluno.id !== alunoId || (academicOnly && (body.academicOnly !== true || body.aluno.perfil.escola_id !== escolaId)) || (!academicOnly && body.academicOnly === true)) {
          throw new Error(body.error || "Não foi possível carregar a ficha integral.");
        }
        setData({
          schoolScope: escolaId,
          yearScope: academicYearId ?? null,
          academicOnly,
          canReadAttendance:academicOnly&&body.canReadAttendance===true,
          canReadGrades:body.canReadGrades===true,
          aluno: body.aluno,
          servicos: Array.isArray(body.servicos) ? body.servicos : [],
          canEditNome: body.canEditNome === true,
          canManageBolsa: body.canManageBolsa === true,
        });
        if(academicOnly)onAcademicStudent?.({id:alunoId,label:body.aluno.perfil.nome,subtitle:[body.aluno.perfil.numero_processo? "Proc. "+body.aluno.perfil.numero_processo:null,body.aluno.matricula_atual?.classe,body.aluno.matricula_atual?.turma].filter(Boolean).join(" · ")});
        setLastConfirmedAt(new Date());
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if(academicOnly)setData(null);
        setError(cause instanceof Error ? cause.message : "Falha ao carregar o perfil integral.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [alunoId, escolaId, refreshKey, retry, academicOnly, academicYearId, onAcademicStudent]);



  if (loading && (!data || data.aluno.id !== alunoId || data.schoolScope !== escolaId || data.academicOnly !== academicOnly)) {
    return (
      <div role="status" className="flex min-h-40 items-center justify-center gap-3 rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        A carregar ficha do aluno...
      </div>
    );
  }

  if (!data || data.aluno.id !== alunoId || data.schoolScope !== escolaId || data.academicOnly !== academicOnly) {
    return (
      <div role="alert" className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900">
        <p>{error || "Não foi possível carregar a ficha integral."}</p>
        <button
          type="button"
          onClick={() => setRetry((current) => current + 1)}
          className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-card px-3 py-2 text-xs font-bold"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Tentar novamente
        </button>
      </div>
    );
  }

  const { aluno, servicos } = data;
  const aoAlterarFinanceiro = onFinanceiroAlterado ?? (() => setRetry((current) => current + 1));
  const notConfirmed = loading || Boolean(error);
  // A restricted session never renders the operational slots, even if a
  // caller supplies a legacy action or a forged query-string tab.
  // Enquanto relê, a ficha académica fica visível mas suspensa: mudar de turma
  // não fecha o separador nem apaga a confirmação. Uma recusa limpa-a.
  if(academicOnly) return <div aria-busy={loading} inert={loading}><DossierTabs
    key={alunoId+":"+(academicYearId??"active")} workspace pedagogical privateProjection aluno={aluno}
    slotPerfil={<DossierPerfilSection aluno={aluno} pedagogical privateProjection showComplementary={false}/>}
    slotHistorico={<DossierHistoricoSection aluno={aluno} alunoId={alunoId} role="admin" escolaId={escolaId} privateProjection/>}
    slotMatricula={<AcademicClassOrganization schoolId={escolaId} studentId={alunoId} academicYearId={academicYearId} onChanged={()=>{setRetry(v=>v+1);onAcademicEnrollmentChanged?.();}}/>} slotFinanceiro={null} slotHistoricoTransitado={null} slotDocumentos={null}
    slotNotas={data.canReadGrades?<DossierAcademicResults key={aluno.id+":"+(academicYearId??"active")} aluno={aluno} escolaId={escolaId} academicYearId={academicYearId}/>:null}
    slotFrequencia={data.canReadAttendance?<DossierAcademicAttendance key={aluno.id+":"+(academicYearId??"active")} aluno={aluno} escolaId={escolaId}/>:null}
  /></div>;
  return (
    <div className="space-y-3" aria-busy={loading}>
      {(loading || error) && (
        <div role={error ? "alert" : "status"} aria-live="polite"
          className="flex flex-wrap items-center gap-2 rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
          {loading
            ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> A atualizar ficha…</>
            : <>Atualização indisponível · Ações suspensas.
              {lastConfirmedAt && <time dateTime={lastConfirmedAt.toISOString()}>
                Última confirmação: {lastConfirmedAt.toLocaleTimeString("pt-PT", { hour:"2-digit", minute:"2-digit" })}
              </time>}
            </>}
        </div>
      )}
      <div inert={notConfirmed} aria-disabled={notConfirmed} className="space-y-3">
      <div className="flex justify-end">
        <Link
          href={"/escola/" + encodeURIComponent(escolaId) + "/operacoes/alunos/" + encodeURIComponent(alunoId)}
          target="_blank" rel="noopener noreferrer"
          className="inline-flex min-h-9 items-center gap-1.5 text-xs font-medium text-emerald hover:underline">
          Abrir ficha completa <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
      <DossierTabs
        key={alunoId}
        workspace
        aluno={aluno}
        slotPerfil={(
          <div className="space-y-4">
            <DossierPerfilSection
              aluno={aluno}
              canEditNome={data.canEditNome}
              showComplementary={!notConfirmed}
              canEditCurricular={!notConfirmed && Boolean(aluno.registo_complementar)}
              onNomeChanged={() => setRetry((current) => current + 1)}
            />
            {data.canManageBolsa && <BolsaIntegralCard alunoId={alunoId} escolaId={escolaId} onChanged={aoAlterarFinanceiro} />}
            <CurrentYearEnrollmentPanel
              alunoId={alunoId}
              escolaId={escolaId}
              onChanged={() => setRetry((current) => current + 1)}
            />
          </div>
        )}
        slotMatricula={<CurrentYearEnrollmentPanel alunoId={alunoId} escolaId={escolaId} onChanged={() => setRetry((current) => current + 1)} />}
        slotFinanceiro={(
          <div className="space-y-4">
            {data.canManageBolsa && <BolsaIntegralCard alunoId={alunoId} escolaId={escolaId} onChanged={aoAlterarFinanceiro} />}
            <DossierFinanceiroSection aluno={aluno} role="secretaria" escolaId={escolaId} servicos={servicos} onPagar={onPagar} onAlterado={aoAlterarFinanceiro} recibosRevision={lastConfirmedAt?.getTime()} />
          </div>
        )}
        slotHistorico={<DossierHistoricoSection aluno={aluno} alunoId={alunoId} role="secretaria" escolaId={escolaId} />}
        slotHistoricoTransitado={<DossierHistoricoTransitadoSection alunoId={alunoId} canEdit />}
        slotDocumentos={<DossierDocumentosSection alunoId={alunoId} />}
        slotNotas={data.canReadGrades&&!notConfirmed?<DossierAcademicResults key={escolaId+":"+alunoId} aluno={aluno} escolaId={escolaId} context="staff"/>:null}
      />
      </div>
    </div>
  );
}
