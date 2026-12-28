import { notFound } from "next/navigation";
import { StudentSmsDialog } from "@/components/klasse-connect/StudentSmsDialog";
import { canComposeSms, manualSmsEnabled } from "@/lib/klasse-connect/communication-view";
import { canCorrigirNomeAluno } from "@/lib/aluno/nome-permissions";
import { canManageBolsa } from "@/lib/aluno/bolsa-permissions";
import { AcoesRapidasBalcao } from "@/components/secretaria/AcoesRapidasBalcao";
import AcademicClassOrganization from "@/components/institutional-access/AcademicClassOrganization";
import { CurrentYearEnrollmentPanel } from "@/components/aluno/CurrentYearEnrollmentPanel";
import { canConfirmarDesistencia } from "@/lib/matriculas/desistencia-permissions";
import { DossierHeader } from "@/components/aluno/DossierHeader";
import { BolsaIntegralCard } from "@/components/aluno/BolsaIntegralCard";
import { DossierAcademicResults } from "@/components/aluno/DossierAcademicResults";
import { readAcademicResultsAccess } from "@/lib/aluno/academic-results.server";
import { DossierTabs } from "@/components/aluno/DossierTabs";
import {
  DossierDocumentosSection,
  DossierFinanceiroSection,
  DossierHistoricoSection,
  DossierHistoricoTransitadoSection,
  DossierPerfilSection,
} from "@/components/aluno/DossierSeccoes";
import { toMensalidadeAcoes } from "@/lib/aluno";
import { DossierReadError, loadAlunoDossierData, isPedagogicalDossierRole } from "@/lib/aluno/load-dossier-data";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_SECRETARIA_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import type { DossierRole } from "@/components/aluno/DossierAcoes";

export default async function AlunoPerfilPage({ escolaId, alunoId, role, selectedYear, embedded = false, workspace = false }: { escolaId?: string | null; alunoId: string; role: DossierRole; selectedYear?: number | null; embedded?: boolean; workspace?: boolean }) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return notFound();

  const resolvedEscolaId = await resolveEscolaIdForUser(supabase, user.id, escolaId);
  if (!resolvedEscolaId) return notFound();

  const { data: member,error:memberError } = await supabase
    .from("escola_users")
    .select("papel,role,tenant_type")
    .eq("escola_id", resolvedEscolaId)
    .eq("user_id", user.id)
    .maybeSingle();
  if(memberError)return notFound();
  const pedagogical = role==="admin" && isPedagogicalDossierRole(member?.papel,member?.tenant_type);
  const privateProjection=pedagogical&&member?.papel==="diretor_pedagogico";
  if(!pedagogical){
    const access=await requireRoleInSchool({supabase,escolaId:resolvedEscolaId,roles:[...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP,"admin_secretaria","admin_secretario","diretor"]});
    if(access.error||!access.user)return notFound();
  }
  const loaded = await loadAlunoDossierData({
    supabase,
    escolaId: resolvedEscolaId,
    alunoId,
    selectedYear,
    pedagogical,
  }).catch((error: unknown) => {
    if (error instanceof DossierReadError && error.status === 403) return notFound();
    return null;
  });
  if (!loaded) return <div role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-foreground">Ficha temporariamente indisponível. Actualize a página para tentar novamente.</div>;
  const { aluno, servicos } = loaded;
  const gradesAccess=await readAcademicResultsAccess(supabase,resolvedEscolaId,user.id);
  const canEditHistoricoTransitado = !privateProjection && (role === "admin" || role === "secretaria");
  const canEditNome = !pedagogical && canCorrigirNomeAluno(member?.papel) && aluno.perfil.escola_id === resolvedEscolaId;
  const canManageDesistencia = !pedagogical && canConfirmarDesistencia(member?.papel)
    && aluno.perfil.escola_id === resolvedEscolaId;
  const canManageBolsaForStudent = !pedagogical && canManageBolsa(member?.papel)
    && aluno.perfil.escola_id === resolvedEscolaId;

  const smsFeature=process.env.KLASSE_CONNECT_ENABLED==="true"&&process.env.KLASSE_CONNECT_QUEUE_ENABLED==="true"&&process.env.KLASSE_CONNECT_AUTOMATIONS_ENABLED==="true";
  const smsStatus=!pedagogical&&smsFeature&&canComposeSms(member?.papel??member?.role,member?.tenant_type)&&aluno.perfil.escola_id===resolvedEscolaId
    ? await supabase.rpc("klasse_sms_manual" as never,{p_school:resolvedEscolaId,p_action:"status",p_kind:"student"} as never):null;
  const canSendSms=!smsStatus?.error&&manualSmsEnabled(smsStatus?.data);

  return (
    <div className={workspace ? "min-w-0" : embedded ? "bg-muted" : "min-h-screen bg-muted"}>
      <div className={workspace ? "min-w-0 space-y-4" : `max-w-6xl mx-auto space-y-5 ${embedded ? "p-4 sm:p-6" : "px-6 py-8"}`}>
        {!workspace && <DossierHeader aluno={aluno} role={role} escolaId={resolvedEscolaId} pedagogical={pedagogical} privateProjection={privateProjection} />}
        {canSendSms && (
          <StudentSmsDialog key={resolvedEscolaId + ":" + alunoId} school={resolvedEscolaId}
            student={{ id: alunoId, label: aluno.perfil.nome ?? "Aluno" }} />
        )}
        <DossierTabs
          workspace={workspace}
          pedagogical={pedagogical}
          privateProjection={privateProjection}
          aluno={aluno}
          slotPerfil={(
            <div className="space-y-5">
              <DossierPerfilSection aluno={aluno} pedagogical={pedagogical} privateProjection={privateProjection} canEditNome={canEditNome} canEditCurricular={!pedagogical && canEditHistoricoTransitado && Boolean(aluno.registo_complementar)} />
              {canManageBolsaForStudent && <BolsaIntegralCard alunoId={alunoId} escolaId={resolvedEscolaId}
                anoLetivo={selectedYear ?? undefined} />}
              {!pedagogical && <CurrentYearEnrollmentPanel alunoId={alunoId} escolaId={resolvedEscolaId}
                alunoNome={aluno.perfil.nome} canManageDesistencia={canManageDesistencia} />}
            </div>
          )}
          slotMatricula={privateProjection?<div className="space-y-3"><p className="text-xs text-muted-foreground">Operações da matrícula do ano lectivo activo.</p><AcademicClassOrganization schoolId={resolvedEscolaId} studentId={alunoId}/></div>:pedagogical?null:<CurrentYearEnrollmentPanel alunoId={alunoId} escolaId={resolvedEscolaId}
            alunoNome={aluno.perfil.nome} canManageDesistencia={canManageDesistencia} />}
          slotFinanceiro={pedagogical?null:(
            <div className="space-y-5">
              {canManageBolsaForStudent && <BolsaIntegralCard alunoId={alunoId} escolaId={resolvedEscolaId}
                anoLetivo={selectedYear ?? undefined} />}
              <DossierFinanceiroSection aluno={aluno} role={role} escolaId={resolvedEscolaId} servicos={servicos} />
            </div>
          )}
          slotHistorico={<DossierHistoricoSection privateProjection={privateProjection} academicYears={"academicYears" in loaded ? loaded.academicYears : undefined} aluno={aluno} alunoId={alunoId} role={role} escolaId={resolvedEscolaId} />}
          slotHistoricoTransitado={privateProjection?null:<DossierHistoricoTransitadoSection alunoId={alunoId} escolaId={pedagogical?resolvedEscolaId:undefined} canEdit={canEditHistoricoTransitado} />}
          slotDocumentos={pedagogical?null:<DossierDocumentosSection alunoId={alunoId} />}
          slotNotas={gradesAccess?<DossierAcademicResults key={resolvedEscolaId+":"+alunoId+":"+(selectedYear??"active")} aluno={aluno} escolaId={resolvedEscolaId} selectedYear={selectedYear} context={gradesAccess==="pedagogical"?"academic":"staff"}/>:null}
        />
        {role === "secretaria" && !workspace && (
          <div className="bg-card rounded-2xl border border-border shadow-sm p-6">
            <AcoesRapidasBalcao
              alunoId={alunoId}
              alunoNome={aluno.perfil.nome}
              alunoTurma={aluno.matricula_atual?.turma ?? null}
              alunoBI={aluno.perfil.bi_numero}
              mensalidades={aluno.financeiro.mensalidades.map(toMensalidadeAcoes)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
