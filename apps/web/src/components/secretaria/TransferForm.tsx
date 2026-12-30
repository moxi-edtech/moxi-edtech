"use client";

import { useState, useEffect } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { formatTurmaDisplayName, formatTurmaNomeHumano, formatTurnoDisplay } from "@/utils/formatters";
import { useClassOrganizationReady } from "@/hooks/useClassOrganizationReady";
import { isAllowedClassCorrectionTarget } from "@/lib/secretaria/class-rectification-target";

interface TransferFormProps {
  matriculaId: string;
  canRectifyClass?: boolean;
  defaultRectifyClass?: boolean;
  currentTurmaId: string;
  anoLetivo?: number | null;
  anoLetivoId?: string | null;
  onSuccess: (result?: { transferred?: number }) => void;
  onCancel?: () => void;
  onSubmittingChange?: (busy:boolean)=>void;
  academicScope?: { schoolId: string; studentId?: string; batch?: boolean; course?: boolean };
  legacyAcademicScope?: { schoolId: string; studentId: string };
  initialCourseItems?: Turma[];
  onResolveAcademic?: () => void;
}

export interface Turma {
  id: string;
  nome?: string;
  turma_nome?: string;
  classe_nome?: string;
  turno?: string;
  curso_id?: string | null;
  curso_nome?: string | null;
  classe_id?: string | null;
  classe_num?: number | null;
  nivel_ensino?: string | null;
  ano_letivo?: number | string | null;
}

interface ImpactoTransferencia {
  allow: boolean;
  code?: string | null;
  requer_conciliacao_academica?: boolean;
  lotada: boolean;
  vagas_restantes: number;
  mudanca_turno: boolean;
  blockers?: string[];
  avisos?: string[];
  requer_confirmacao_historico?: boolean;
  academic_reconciliation?: {equivalent_count:number;conclusions_count:number} | null;
  course_reconciliation?: {revision:string;session_id:string;equivalent_count:number;history_only_count:number;finance_count:number;conclusions_count:number;grades:{discipline_name:string;component:string;disposition:string}[]};
  revision?: string;
  total?: number;
  financeiro?: {
    altera_valor: boolean;
    valor_antigo: number;
    valor_novo: number;
    diferenca: number;
    mensagem: string;
  };
}

export default function TransferForm({ matriculaId, currentTurmaId, anoLetivo, anoLetivoId, onSuccess, onCancel, onSubmittingChange, academicScope, legacyAcademicScope, initialCourseItems, onResolveAcademic, canRectifyClass = true, defaultRectifyClass = false }: TransferFormProps) {
  const batch=academicScope?.batch===true;
  const course=academicScope?.course===true;
  const classDisplay=(turma:Turma)=>course ? formatTurmaNomeHumano(turma) : formatTurmaDisplayName(turma);
  const sharedReady=useClassOrganizationReady(legacyAcademicScope?.schoolId);
  const [turmaId, setTurmaId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [academicConflict, setAcademicConflict] = useState(false);
  const [turmas, setTurmas] = useState<Turma[]>([]);
  const [impacto, setImpacto] = useState<ImpactoTransferencia | null>(null);
  const [checking, setChecking] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [retificarClasse, setRetificarClasse] = useState(canRectifyClass && defaultRectifyClass);
  const [confirmarHistorico, setConfirmarHistorico] = useState(false);
  // Existing class/course correction retains its financial review. For the
  // same-class operation all authorized portals use the confirmed scoped writer.
  const sharedScope=!retificarClasse&&sharedReady.state==="ready"?legacyAcademicScope:undefined;
  const academicSchool=academicScope?.schoolId??sharedScope?.schoolId;
  const academicStudent=academicScope?.studentId??sharedScope?.studentId;
  const academicEndpoint=academicSchool?"/api/escolas/"+encodeURIComponent(academicSchool)+"/academico/organizacao-turmas":null;
  const sharedPending=Boolean(legacyAcademicScope&&!retificarClasse&&(sharedReady.state==="loading"||sharedReady.state==="error"));


  const turmaAtual = turmas.find((turma) => turma.id === currentTurmaId) ?? null;
  const turmasCompativeis = academicEndpoint ? turmas.filter(t=>t.id!==currentTurmaId) : turmaAtual
    ? turmas.filter((turma) =>
        turma.id !== turmaAtual.id &&
        Number(turma.ano_letivo ?? 0) === Number(turmaAtual.ano_letivo ?? 0) &&
        (retificarClasse
          ? isAllowedClassCorrectionTarget(turmaAtual, turma)
          : turma.curso_id === turmaAtual.curso_id && turma.classe_id === turmaAtual.classe_id)
      )
    : [];

  useEffect(() => {
    // Switching enrolments must invalidate both the destination list and any
    // previous preview; an old response cannot authorize the new selection.
    const controller = new AbortController();
    setTurmaId("");
    setImpacto(null);
    setTurmas([]);
    setConfirming(false);
    setAcademicConflict(false);
    setError(null);
    if (!anoLetivo || !anoLetivoId || sharedPending) return () => controller.abort();
    if(course&&initialCourseItems){setTurmas(initialCourseItems);return () => controller.abort();}
    const params = new URLSearchParams({ ano: String(anoLetivo), session_id: anoLetivoId });
    // Correção: lista vinculada à matrícula e aos papéis autorizados da própria RPC.
    // O endpoint genérico pode bloquear a secretaria e não é o contrato da retificação.
    const scopeParams=new URLSearchParams({year:anoLetivoId,kind:batch?"batch":course?"course":retificarClasse?"class":"individual"});
    if(batch)scopeParams.set("source",currentTurmaId);else if(academicStudent)scopeParams.set("student",academicStudent);
    const url = academicEndpoint ? academicEndpoint+"?"+scopeParams.toString() : retificarClasse
      ? `/api/secretaria/matriculas/${encodeURIComponent(matriculaId)}/rectify-class`
      : `/api/secretaria/turmas-simples?${params.toString()}`;
    void fetch(url, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.ok !== true || !Array.isArray(json.items)) {
          throw new Error(json.error || "Não foi possível consultar as turmas.");
        }
        if ((retificarClasse || academicEndpoint) && ((!batch && json.matricula_id !== matriculaId) ||
            json.turma_atual_id !== currentTurmaId ||
            json.ano_letivo_id !== anoLetivoId)) {
          throw new Error("A matrícula mudou. Atualize antes de corrigir.");
        }
        return json.items as Turma[];
      })
      .then((items) => { if (!controller.signal.aborted) setTurmas(items); })
      .catch(() => { if (!controller.signal.aborted) setError("Não foi possível carregar as turmas. Volte a tentar."); });
    return () => controller.abort();
  }, [anoLetivo, anoLetivoId, matriculaId, currentTurmaId, retificarClasse, academicEndpoint, academicStudent, batch, course, sharedPending, initialCourseItems]);

  useEffect(() => {
    const controller = new AbortController();
    setImpacto(null);
    setAcademicConflict(false);
    setConfirmarHistorico(false);
    setConfirming(false);
    if (!turmaId || sharedPending) {
      setChecking(false);
      return () => controller.abort();
    }
    setChecking(true);
    setError(null);
    const scopeParams=new URLSearchParams({year:anoLetivoId??"",kind:batch?"batch":course?"course":retificarClasse?"class":"individual",target:turmaId});
    if(batch)scopeParams.set("source",currentTurmaId);else if(academicStudent)scopeParams.set("student",academicStudent);
    const targetUrl = academicEndpoint ? academicEndpoint+"?"+scopeParams.toString() : `/api/secretaria/admissoes/matriculas/${encodeURIComponent(matriculaId)}/${retificarClasse ? "rectify-class" : "check-transfer"}?target_turma_id=${encodeURIComponent(turmaId)}`;
    void fetch(targetUrl, {
      signal: controller.signal, cache: "no-store",
    })
      .then((r) => r.json().catch(() => ({})).then((body) => ({ ok: r.ok, body })))
      .then(async ({ ok, body }) => {
        if (controller.signal.aborted) return;
        if (!ok || typeof body.allow !== "boolean") throw new Error(body?.error || "Não foi possível verificar esta transferência.");
        if(course && (body.target_turma_id!==turmaId||body.course_reconciliation?.session_id!==anoLetivoId||body.course_reconciliation?.revision!==body.revision))throw new Error("A prévia da mudança de curso não corresponde à matrícula.");
        if(academicEndpoint && (body.turma_atual_id!==currentTurmaId||body.ano_letivo_id!==anoLetivoId||(!batch&&body.matricula_id!==matriculaId)||typeof body.revision!=="string"))throw new Error("O contexto mudou. Actualize antes de continuar.");
        const target = turmas.find(t=>t.id===turmaId);
        if(!academicEndpoint && retificarClasse && body.requer_conciliacao_academica===true && turmaAtual?.curso_id && target?.curso_id &&
           turmaAtual.curso_id!==target.curso_id && turmaAtual.classe_num!=null && turmaAtual.classe_num===target.classe_num){
          const reviewed=await fetch(targetUrl+"&reconcile_course=1",{signal:controller.signal,cache:"no-store"});
          const plan=await reviewed.json().catch(()=>({}));
          if(controller.signal.aborted)return;
          if(reviewed.ok && typeof plan.allow==="boolean" && plan.course_reconciliation?.session_id===anoLetivoId){
            setImpacto(plan as ImpactoTransferencia);
            setAcademicConflict(false);
            return;
          }
        }
        setImpacto(body as ImpactoTransferencia);
        setAcademicConflict(body.requer_conciliacao_academica === true);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setImpacto(null);
        setError(e instanceof Error ? e.message : "Não foi possível verificar esta transferência.");
      })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [turmaId, matriculaId, retificarClasse, anoLetivoId, turmas, currentTurmaId, academicEndpoint, academicStudent, batch, course, sharedPending]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sharedPending || motivo.trim().length < 10 || motivo.trim().length > 300 || !turmaId || loading || checking || (academicEndpoint && !impacto?.revision) || (course && !impacto?.course_reconciliation) || !impacto?.allow || (impacto.requer_confirmacao_historico && !confirmarHistorico)) return;
    if (!confirming) { setConfirming(true); return; }
    setLoading(true);
    onSubmittingChange?.(true);
    setError(null);
    try {
      const res = await fetch(academicEndpoint ?? `/api/secretaria/admissoes/matriculas/${matriculaId}/${retificarClasse ? "rectify-class" : "transfer"}`, {
        method: academicEndpoint ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(academicEndpoint ? {action:"transfer",year:anoLetivoId,student:academicStudent??null,source:currentTurmaId,target:turmaId,kind:batch?"batch":course?"course":retificarClasse?"class":"individual",revision:impacto.revision,reason:motivo.trim(),confirm:confirmarHistorico} : { turma_id: turmaId, ano_letivo_id: anoLetivoId, motivo: motivo.trim(), confirmar_historico: retificarClasse && confirmarHistorico, ...(impacto.course_reconciliation ? {course_transfer_revision:impacto.course_reconciliation.revision}: {}) }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setAcademicConflict(json.code === "TRANSFER_ACADEMIC_RECONCILIATION_REQUIRED" || json.code === "P1050");
        setConfirming(false);
        if(academicEndpoint){setTurmaId("");setImpacto(null);}
        throw new Error(json.error || "Não foi possível concluir esta transferência.");
      }
      onSuccess(academicEndpoint ? {transferred:json.transferred} : undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
      onSubmittingChange?.(false);
    }
  };

  const disableConfirm = sharedPending || (impacto?.requer_confirmacao_historico && !confirmarHistorico) || !anoLetivoId || !turmaId || motivo.trim().length < 10 || !impacto?.allow || checking || loading || (impacto && impacto.lotada && !impacto.allow);

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {!batch && !course && <fieldset className="flex flex-wrap gap-4 rounded-xl bg-muted p-3 text-sm"><legend className="sr-only">Tipo de alteração</legend><label><input type="radio" checked={!retificarClasse} onChange={() => { setRetificarClasse(false); setTurmaId(""); setImpacto(null); setConfirming(false); setConfirmarHistorico(false); }} /> Trocar turma</label>{canRectifyClass && <label><input type="radio" checked={retificarClasse} onChange={() => { setRetificarClasse(true); setTurmaId(""); setImpacto(null); setConfirming(false); setConfirmarHistorico(false); }} /> Corrigir classe</label>}</fieldset>}
      {course && <p className="text-sm text-muted-foreground">Escolha uma turma de outro curso na mesma classe. A prévia indica as notas aproveitadas e as que ficam no histórico.</p>}
      {batch && <p className="text-sm text-muted-foreground">Transferir todas as matrículas activas para outra turma do mesmo curso e classe.</p>}
      {sharedPending && <p role="status" className="text-sm text-muted-foreground">{sharedReady.state==="error"
        ? <>Não foi possível verificar a organização de turmas. <button type="button" className="underline" onClick={sharedReady.retry}>Tentar novamente</button></>
        : "A verificar as opções de transferência…"}</p>}

      {retificarClasse && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Retificação administrativa, não progressão. Notas, pautas e movimentos financeiros anteriores serão preservados. Reveja os avisos e confirme para avançar.</p>}
      <div>
        <label htmlFor="turma" className="block text-sm font-medium text-foreground">
          Nova Turma
        </label>
        <select
          id="turma"
          value={turmaId}
          onChange={(e) => { setTurmaId(e.target.value); setImpacto(null); setAcademicConflict(false); setConfirming(false); setConfirmarHistorico(false); }}
          className="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
          required
          disabled={!anoLetivo||sharedPending}
        >
          <option value="">Selecione uma turma</option>
          {turmasCompativeis.map((turma) => {
            const displayName = classDisplay(turma);
            const details = [course && turma.curso_nome && !displayName.toLocaleLowerCase("pt").includes(turma.curso_nome.toLocaleLowerCase("pt")) ? turma.curso_nome : "", formatTurnoDisplay(turma.turno), turma.classe_nome].filter(part=>part && !displayName.toLocaleLowerCase("pt").includes(part.toLocaleLowerCase("pt"))).join(" • ");
            return (
              <option key={turma.id} value={turma.id}>
                {details ? `${displayName} (${details})` : displayName}
              </option>
            );
          })}
        </select>
      </div>

      {checking && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Calculando impacto...
        </div>
      )}

      {!anoLetivo && (
        <p className="text-sm text-amber-700 bg-amber-50 border border-amber-100 rounded-lg p-3">
          Selecione um ano letivo para listar as turmas disponíveis.
        </p>
      )}

      {anoLetivo && turmaAtual && turmasCompativeis.length === 0 && (
        <p className="text-sm text-amber-700 bg-amber-50 border border-amber-100 rounded-lg p-3">
          Não há turma de destino compatível para esta operação.
        </p>
      )}

      {anoLetivo && !turmaAtual && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-100 rounded-lg p-3">
          Não foi possível identificar a turma actual da matrícula para filtrar destinos compatíveis.
        </p>
      )}

      {impacto?.requer_confirmacao_historico && impacto?.avisos?.length ? <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><strong>{impacto.course_reconciliation ? "Preservação dos registos" : "Histórico existente"}</strong>{impacto.avisos.map(item=><p key={item} className="mt-1">{item}</p>)}<label className="mt-3 flex items-start gap-2"><input type="checkbox" checked={confirmarHistorico} onChange={e=>{setConfirmarHistorico(e.target.checked);setConfirming(false);}} className="mt-1"/><span>{impacto.course_reconciliation ? "Confirmo aproveitar as notas equivalentes, preservar as restantes no histórico e manter as mensalidades." : impacto.academic_reconciliation ? "Confirmo transferir as notas equivalentes, preservar os originais e revalidar as mini-pautas." : "Compreendo que o histórico será preservado e confirmo a retificação da classe."}</span></label></div> : null}
      {impacto?.academic_reconciliation && <p className="rounded-xl bg-muted p-3 text-sm">{impacto.academic_reconciliation.equivalent_count} notas a manter · {impacto.academic_reconciliation.conclusions_count} mini-pautas a revalidar</p>}
      {impacto?.course_reconciliation && (
        <section className="space-y-2 rounded-xl border border-border bg-card p-3 text-sm">
          <p className="font-semibold">Mudança de curso</p>
          <p>{impacto.course_reconciliation.equivalent_count} avaliações aproveitadas · {impacto.course_reconciliation.history_only_count} preservadas no histórico</p>
          <p>{impacto.course_reconciliation.finance_count} mensalidades · {impacto.course_reconciliation.conclusions_count} mini-pautas a rever</p>
          <ul className="text-xs space-y-1">{Array.from(new Map(impacto.course_reconciliation.grades.map(g=>[g.discipline_name+" "+g.disposition,g])).values()).map(g=>
            <li key={g.discipline_name+g.disposition}>{g.discipline_name}: {g.disposition==="equivalent"?"Aproveitar":g.disposition==="history_only"?"Histórico":"Requer revisão"}</li>)}</ul>
        </section>
      )}
      {impacto?.blockers?.length ? <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{impacto.blockers.map((item) => <p key={item}>{item}</p>)}</div> : null}
      {impacto && !checking && (
        <div className="space-y-3 rounded-xl border border-border bg-muted p-4">
          {impacto.lotada && (
            <div className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700 border border-red-200">
              <AlertCircle className="h-4 w-4 mt-0.5" />
              <span>Turma sem vagas. Selecione um destino com capacidade disponível.</span>
            </div>
          )}

          <div className="flex flex-wrap gap-2 text-xs text-foreground">
            <span className="rounded-full bg-card px-3 py-1 ring-1 ring-ring">Vagas restantes: {impacto.vagas_restantes ?? 0}</span>
            {impacto.mudanca_turno && (
              <span className="rounded-full bg-amber-100 px-3 py-1 text-amber-800 ring-1 ring-amber-200">Mudança de turno</span>
            )}
          </div>

          {batch && <p className="text-sm font-semibold">{impacto.total??0} matrícula(s) a transferir</p>}
          {!academicEndpoint && impacto.financeiro && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <div className="font-semibold mb-1">Impacto financeiro</div>
            <div className="text-xs text-amber-800">{impacto.financeiro.mensagem}</div>
            <div className="mt-2 text-xs text-amber-900">
              {!retificarClasse && <>Atual: {impacto.financeiro.valor_antigo.toLocaleString('pt-AO')} Kz → Novo: {impacto.financeiro.valor_novo.toLocaleString('pt-AO')} Kz ({impacto.financeiro.diferenca >= 0 ? '+' : ''}{impacto.financeiro.diferenca.toLocaleString('pt-AO')} Kz)</>}
            </div>
          </div>}
        </div>
      )}

      <div>
        <label htmlFor="motivo-transferencia" className="block text-sm font-medium text-foreground">Motivo da correcção ou transferência</label>
        <textarea id="motivo-transferencia" value={motivo} onChange={(e) => { setMotivo(e.target.value); setConfirming(false); }} minLength={10} maxLength={300} required placeholder="Explique o motivo (mínimo 10 caracteres)" className="mt-1 w-full rounded-xl border border-border p-3 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20" rows={3} />
        <p className="mt-1 text-xs text-muted-foreground">A matrícula e os pagamentos mantêm os identificadores. A prévia informa como as notas serão preservadas e se existem registos que exigem revisão.</p>
      </div>
      {!anoLetivoId && <p className="text-sm text-amber-700">Não foi possível identificar o ano letivo académico. Selecione o ano letivo antes de continuar.</p>}
      {!impacto?.course_reconciliation && (impacto?.requer_conciliacao_academica || academicConflict) && !impacto?.blockers?.length && (
        <div role="status" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p className="font-semibold">Histórico académico por conciliar</p>
          <p>Existem notas, exames ou frequência vinculados à turma de origem. Pode rever o processo no Balcão, mas a transferência exige conciliação formal do histórico; não basta confirmar a pendência. Nenhuma matrícula foi modificada.</p>
          {onResolveAcademic && (
            <button type="button" onClick={onResolveAcademic}
              className="inline-flex min-h-10 items-center rounded-xl bg-amber px-4 py-2 font-semibold text-foreground hover:brightness-95">
              Abrir situação académica do aluno
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {confirming && <section role="status" aria-live="polite" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm"><strong>Reveja antes de aplicar</strong>{batch ? <p>{impacto?.total??0} matrículas activas</p> : !academicEndpoint && <p>Matrícula: {matriculaId}</p>}<p>Turma atual: {turmaAtual ? classDisplay(turmaAtual) : course ? 'Nome não definido' : currentTurmaId}</p><p>Nova turma: {turmas.find(t => t.id === turmaId) ? classDisplay(turmas.find(t => t.id === turmaId)!) : course ? 'Nome não definido' : turmaId}</p><p>Motivo: {motivo.trim()}</p></section>}

      <div className="flex justify-end gap-4 pt-2">
        <button
          type="button"
          onClick={() => { if (confirming) setConfirming(false); else (onCancel??onSuccess)(); }}
          className="rounded-md border border-border bg-card px-4 py-2 text-sm font-medium text-foreground shadow-sm hover:bg-muted focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={!!disableConfirm}
          className="inline-flex justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-medium text-klasse-gold-900 hover:brightness-95 focus:outline-none focus:ring-4 focus:ring-klasse-gold/20 disabled:opacity-50"
        >
          {loading ? "A guardar…" : impacto?.course_reconciliation ? (confirming ? "Confirmar mudança de curso" : "Rever mudança de curso") : confirming ? retificarClasse ? "Confirmar retificação" : "Aplicar transferência" : retificarClasse ? "Rever retificação" : "Rever transferência"}
        </button>
      </div>
    </form>
  );
}
