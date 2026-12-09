"use client";

import { useCallback, useEffect, useState } from "react";
import { 
  CheckCircle2, 
  ChevronRight, 
  AlertCircle, 
  ShieldCheck, 
  Zap, 
  Info,
  RefreshCcw,
  Users,
  Wand2
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { SchoolCutoverReadiness } from "@/lib/operacoes-academicas/school-readiness";

// Sub-components
import { FreezeStep } from "./FreezeStep";
import { ConfigStep } from "./ConfigStep";
import { PromotionStep } from "./PromotionStep";
import { ExecuteStep } from "./ExecuteStep";

type Step = {
  id: number;
  title: string;
  description: string;
};

type StepIssue = {
  id: string;
  label: string;
  severity: "critical" | "warning";
  action?: {
    label: string;
    handler: () => Promise<void>;
    loading: boolean;
  };
};

type WizardPayload = {
  target_session_id?: string;
  [key: string]: unknown;
};

type WizardResponse = {
  ok?: boolean;
  wizard?: {
    id: string;
    current_step: number;
    payload?: WizardPayload;
  };
};

type HealthResponse = {
  ok?: boolean;
  report?: SchoolCutoverReadiness;
};


const STEPS: Step[] = [
  { id: 0, title: "Preparar", description: "O KLASSE valida e prepara automaticamente o próximo ano." },
  { id: 1, title: "Exceções", description: "Reveja apenas alunos ou dados que exigem uma decisão." },
  { id: 2, title: "Confirmar", description: "Confirme o resumo e ative o novo ano letivo." },
];

const JOURNEY_STAGES = [
  { title: "Dados do ano anterior", description: "Notas, frequência e dados académicos", macroStep: 0 },
  { title: "Resultados finais", description: "Aprovação, retenção, recurso ou conclusão", macroStep: 0 },
  { title: "Fechar o ano", description: "Pautas, histórico e matrículas encerradas", macroStep: 0 },
  { title: "Reservas do próximo ano", description: "Criação em lote, ainda sem activação", macroStep: 1 },
  { title: "Turmas destino", description: "Aprovados avançam; retidos permanecem", macroStep: 1 },
  { title: "Activação final", description: "Dívida antiga bloqueia somente esta etapa", macroStep: 2 },
] as const;

const WORKFLOW_VERSION = 2;

function restoreStep(step: number, payload: WizardPayload): number {
  if (Number(payload.workflow_version) >= WORKFLOW_VERSION) {
    return Math.min(Math.max(step, 0), STEPS.length - 1);
  }
  if (step <= 2) return 0;
  return step === 3 ? 1 : 2;
}

export function ViradaWizard() {
  const [currentStep, setCurrentStep] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setLoadingSaving] = useState(false);
  // Cross-step Data (Payload)
  const [payload, setPayload] = useState<WizardPayload>({});
  
  // Health Data
  const [health, setHealth] = useState<SchoolCutoverReadiness | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);


  const fetchHealth = useCallback(async () => {
    setLoadingHealth(true);setHealth(null);
    try {
      const res = await fetch("/api/secretaria/operacoes-academicas/virada/health", { cache: 'no-store' });
      const json = (await res.json()) as HealthResponse;
      if (!res.ok || !json.ok || !json.report) throw Error("unavailable");
      setHealth(json.report);
    } catch { setHealth(null); } finally {
      setLoadingHealth(false);
    }
  }, []);

  // 1. Carregar Estado Persistente e Saúde
  useEffect(() => {
    const init = async () => {
      const res = await fetch("/api/secretaria/operacoes-academicas/virada/wizard");
      const json = (await res.json()) as WizardResponse;
      if (json.ok && json.wizard) {
        const restoredPayload = json.wizard.payload || {};
        setCurrentStep(restoreStep(json.wizard.current_step, restoredPayload));
        setPayload(restoredPayload);
      }
      await fetchHealth();
      setLoading(false);
    };
    init();
  }, [fetchHealth]);

  // 2. Salvar Progresso
  const saveProgress = async (step: number, extraPayload: Partial<WizardPayload> = {}) => {
    setLoadingSaving(true);
    const newPayload = { ...payload, ...extraPayload, workflow_version: WORKFLOW_VERSION };
    try {
      const res = await fetch("/api/secretaria/operacoes-academicas/virada/wizard", {
        method: "POST",
        body: JSON.stringify({ current_step: step, payload: newPayload }),
      });
      const json = (await res.json()) as WizardResponse;
      if (json.ok) {
        if (!json.wizard) return;
        setCurrentStep(step);
        setPayload(json.wizard.payload ?? {});
        if (step === 0) await fetchHealth();
      }
    } finally {
      setLoadingSaving(false);
    }
  };

  const sourceSessionId = String(
    payload.source_session_id || health?.previous_year?.id || health?.active_year?.id || ""
  );
  const targetSessionId = String(payload.target_session_id || "");
  const cutoverAlreadyCompleted = payload.cutover_completed === true;

  const step0Issues:StepIssue[] = health ? health.issues.map((issue,index)=>({
    id:issue.kind+":"+index,label:issue.label,severity:"critical",
    ...(issue.kind==="year"?{action:{label:"Configurar ano lectivo",handler:async()=>{window.location.href=`/escola/${health.escola_id}/admin/configuracoes/estrutura`;},loading:false}}:
       issue.kind==="history"?{action:{label:"Rever fecho do ano",handler:async()=>{window.location.href=`/escola/${health.escola_id}/admin/operacoes-academicas/fechamento-academico`;},loading:false}}:
       issue.kind==="retry"?{action:{label:"Tentar novamente",handler:fetchHealth,loading:loadingHealth}}:{})
  })) : [{id:"unavailable",label:"Não foi possível verificar a preparação do ano.",severity:"critical",action:{label:"Tentar novamente",handler:fetchHealth,loading:loadingHealth}}];

  if (loading) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;

  const hasTechnicalPreparationBlocker = !health || health.preparation_blocked;
  const canProceed = currentStep === 0
    ? Boolean(payload.target_session_id) && !hasTechnicalPreparationBlocker
    : true;
  const retroactivePending = payload.retroactive_pending === true;

  return (
    <div className="rounded-3xl border border-border bg-card p-8 shadow-sm">
      <div className="mb-10 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-foreground tracking-tight">Preparar o próximo ano lectivo</h1>
          <p className="text-sm font-medium text-muted-foreground mt-1">Confirme os passos necessários para iniciar o próximo ano.</p>
        </div>
        <div className="h-12 w-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center">
            <ShieldCheck className="h-6 w-6 text-emerald-600" />
        </div>
      </div>

      <div className="mb-12">
        <div className="mb-3 flex items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground">Percurso completo</p>
            <p className="mt-1 text-xs text-muted-foreground">Trabalhe a transição sem perder o contexto entre académico e financeiro.</p>
          </div>
          <span className="shrink-0 rounded-full border border-border bg-muted px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
            {STEPS[currentStep].title}
          </span>
        </div>
        <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-6" aria-label="Etapas da transição académica e rematrícula">
          {JOURNEY_STAGES.map((stage, index) => {
            const completed = currentStep > stage.macroStep;
            const active = currentStep === stage.macroStep;
            return (
              <li
                key={stage.title}
                aria-current={active ? "step" : undefined}
                className={`rounded-2xl border p-3 transition-colors ${
                  completed
                    ? "border-emerald-200 bg-emerald-50"
                    : active
                      ? "border-amber/60 bg-amber/10 ring-2 ring-amber/10"
                      : "border-border bg-muted"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className={`flex h-6 w-6 items-center justify-center rounded-lg text-[10px] font-black ${
                    completed ? "bg-emerald-600 text-white" : active ? "bg-amber text-foreground" : "bg-card text-muted-foreground"
                  }`}>
                    {completed ? <CheckCircle2 className="h-3.5 w-3.5" /> : index + 1}
                  </span>
                  <span className={`text-[10px] font-black uppercase tracking-wide ${active || completed ? "text-foreground" : "text-muted-foreground"}`}>
                    {stage.title}
                  </span>
                </div>
                <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">{stage.description}</p>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Conteúdo Dinâmico por Passo */}
      <div className="mb-10 min-h-[450px] rounded-3xl border border-border bg-muted/40 p-10 flex flex-col items-center justify-center relative overflow-hidden">
        {/* Decorative background element */}
        <div className="absolute top-0 right-0 -mr-20 -mt-20 h-64 w-64 rounded-full bg-card/40 blur-3xl" />
        
        <div className="w-full max-w-3xl relative z-10">
          <div className="text-center mb-10">
            <div className="mb-5 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-card shadow-xl shadow-slate-200/50 ring-1 ring-ring/50">
                {currentStep === 0 && <Zap className="h-7 w-7 text-amber fill-current" />}
                {currentStep === 1 && <Users className="h-7 w-7 text-orange-500" />}
                {currentStep === 2 && <ShieldCheck className="h-7 w-7 text-emerald-600" />}
            </div>
            <h2 className="mb-2 text-2xl font-black text-foreground tracking-tight">{STEPS[currentStep].title}</h2>
            <p className="text-sm font-medium text-muted-foreground">{STEPS[currentStep].description}</p>
          </div>
          
          {/* Roteamento de Componentes por Passo */}
          {currentStep === 0 && (
            <div className="space-y-4 animate-in fade-in slide-in-from-bottom-3 duration-500">
               <div className="flex items-center justify-between mb-4">
                 <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground">Diagnóstico de Requisitos</h3>
                 <button onClick={fetchHealth} disabled={loadingHealth} className="p-2 text-muted-foreground hover:text-foreground transition-all hover:bg-card rounded-xl shadow-sm">
                    <RefreshCcw className={`h-4 w-4 ${loadingHealth ? 'animate-spin' : ''}`} />
                 </button>
               </div>

               <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5">
                 <input
                   type="checkbox"
                   checked={retroactivePending}
                   onChange={(event) => setPayload((current) => ({ ...current, retroactive_pending: event.target.checked }))}
                   className="mt-1 h-4 w-4 accent-amber-600"
                 />
                 <span className="text-left text-xs leading-relaxed text-amber-900">
                   <strong>Preparar o próximo ano com pendências.</strong> Arquivar o ano anterior mesmo com pautas, registos escolares ou resultados pendentes.
                 </span>
               </label>

               {loadingHealth ? (
                 <div className="space-y-3">
                    {[1,2].map(i => <div key={i} className="h-16 bg-card/50 rounded-2xl border border-border animate-pulse" />)}
                 </div>
               ) : (
                 <div className="space-y-4">
                    {step0Issues.length === 0 && health?.status === "OK" ? (
                        <div className="rounded-3xl border border-emerald-100 bg-card p-8 text-center shadow-sm">
                            <div className="h-16 w-16 bg-emerald-50 rounded-full flex items-center justify-center mx-auto mb-4">
                                <CheckCircle2 className="h-10 w-10 text-emerald-500" />
                            </div>
                            <p className="text-lg font-black text-emerald-900">Tudo pronto para prosseguir!</p>
                            <p className="text-sm text-emerald-600 mt-2 font-medium opacity-80">Nenhuma inconsistência estrutural foi encontrada na sessão atual.</p>
                        </div>
                    ) : (
                        step0Issues.map((issue) => (
                            <div key={issue.id} className="group rounded-2xl border border-border bg-card p-5 shadow-sm hover:border-amber/50 hover:shadow-md transition-all duration-300">
                                <div className="flex flex-wrap items-center justify-between gap-6">
                                    <div className="flex items-center gap-4">
                                        <div className="p-3 rounded-2xl bg-amber-50 text-amber-500 group-hover:scale-110 transition-transform">
                                            <AlertCircle className="h-6 w-6" />
                                        </div>
                                        <div>
                                            <p className="text-sm font-bold text-foreground leading-snug">{issue.label}</p>
                                            <p className={`text-[10px] uppercase font-black tracking-widest mt-1 ${retroactivePending ? "text-blue-600" : "text-amber-600"}`}>
                                              {retroactivePending ? "Pendência acompanhada após a virada" : "Bloqueador de Virada"}
                                            </p>
                                        </div>
                                    </div>
                                    {issue.action && (
                                        <Button 
                                            size="sm" 
                                            tone="gold" 
                                            variant="ghost" 
                                            className="h-10 gap-2 font-black border-2 border-amber/20 hover:border-amber"
                                            loading={issue.action.loading}
                                            onClick={issue.action.handler}
                                        >
                                            <Wand2 className="h-4 w-4" />
                                            {issue.action.label}
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                    
                    {health?.warnings.map((warn, i) => (
                        <div key={`warn-${i}`} className="flex items-center gap-3 px-5 py-3 rounded-2xl bg-blue-50/50 border border-blue-100 text-blue-700 shadow-sm">
                            <Info className="h-4 w-4" />
                            <span className="text-xs font-bold tracking-tight">{warn}</span>
                        </div>
                    ))}
                 </div>
               )}
            </div>
          )}

          {currentStep === 0 && (
            <div className="mt-10 space-y-10 border-t border-border pt-10">
              <section className="space-y-4">
                <div>
                  <h3 className="text-sm font-black text-foreground">1. Fechar o ano atual</h3>
                  <p className="mt-1 text-xs text-muted-foreground">As pautas são geradas em lote e o histórico fica protegido.</p>
                </div>
                <FreezeStep onComplete={fetchHealth} retroactivePending={retroactivePending} />
              </section>

              <section className="space-y-4 border-t border-border pt-10">
                <div>
                  <h3 className="text-sm font-black text-foreground">2. Preparar o próximo ano</h3>
                  <p className="mt-1 text-xs text-muted-foreground">O KLASSE seleciona o destino, valida preços e reutiliza a estrutura da escola.</p>
                </div>
                <ConfigStep onComplete={fetchHealth} saveProgress={saveProgress} />
              </section>
            </div>
          )}

          {currentStep === 1 && (
            <PromotionStep
              onComplete={() => {}}
              fromSession={sourceSessionId}
              toSession={targetSessionId}
            />
          )}
          {currentStep === 2 && (
            <ExecuteStep 
                onComplete={() => { void saveProgress(2, { cutover_completed: true }); }}
                fromSession={sourceSessionId}
                toSession={targetSessionId}
                retroactivePending={retroactivePending}
                completed={cutoverAlreadyCompleted}
            />
          )}

        </div>
      </div>

      {/* Ações de Rodapé */}
      <div className="flex justify-between border-t border-border pt-8">
        <Button 
          tone="gray" 
          variant="ghost" 
          className="h-12 px-8 font-bold rounded-2xl"
          disabled={currentStep === 0 || saving}
          onClick={() => saveProgress(currentStep - 1)}
        >
          Voltar
        </Button>
        
        <div className="flex items-center gap-6">
            {saving && <span className="text-[10px] font-black uppercase text-muted-foreground animate-pulse tracking-widest">Salvando Progresso...</span>}
            <Button 
              tone="gold" 
              className="h-12 px-10 gap-2 font-black rounded-2xl shadow-lg shadow-amber/20"
              loading={saving}
              disabled={currentStep === STEPS.length - 1 || !canProceed}
              onClick={() => saveProgress(currentStep + 1)}
            >
              {canProceed
                ? currentStep === 0
                  ? "Rever exceções"
                  : "Continuar para confirmação"
                : "Concluir preparação"} <ChevronRight className="ml-2 h-5 w-5" />
            </Button>
        </div>
      </div>

    </div>
  );
}
