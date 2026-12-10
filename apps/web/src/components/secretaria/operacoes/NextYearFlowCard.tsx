"use client";

import Link from "next/link";
import { buildPortalHref } from "@/lib/navigation";
import { useEffect, useState } from "react";
import { CalendarCheck, CheckCircle2, Circle, Loader2 } from "lucide-react";
import { academicYearLabel } from "@/lib/operacoes-academicas/presentation";

type FlowState = {
  current_year: number | null;
  next_year: number | null;
  window_status?: string;
  steps: {
    next_year_created: boolean;
    academic_structure_ready: boolean;
    intake_window_open: boolean;
    formal_admissions_open?: boolean;
    formal_admissions_scheduled?: boolean;
    rematricula_window_open?: boolean;
    pending_reclassification: number;
    candidates_next_year: number;
  };
  primary_action: { label: string; href: string };
};

export function NextYearFlowCard({ escolaParam }: { escolaParam: string | null }) {
  const [state,setState]=useState<FlowState|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError(false);setState(null);
    if (!escolaParam) {setLoading(false);setError(true);return;}
    fetch("/api/secretaria/operacoes-academicas/proximo-ano?escolaId="+encodeURIComponent(escolaParam),{cache:"no-store",signal:controller.signal})
      .then(async response=>{const json=await response.json();if(!response.ok||!json?.ok||!json.steps)throw new Error("Consulta indisponível");return json;})
      .then(json=>{if(!controller.signal.aborted)setState(json);})
      .catch(() => {if(!controller.signal.aborted)setError(true);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[escolaParam,retry]);
  if(loading)return <section className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground" role="status"><Loader2 className="mr-2 inline h-4 w-4 animate-spin"/>A consultar o ano lectivo…</section>;
  if(error||!state)return <section className="rounded-xl border border-border bg-card p-5 space-y-2"><h2 className="text-base font-semibold text-foreground">Próximo ano lectivo</h2><p role="alert" className="text-sm text-muted-foreground">Não foi possível consultar a preparação do ano. Tente novamente.</p><button type="button" className="rounded-xl border border-border px-3 py-2 text-sm font-medium" onClick={()=>setRetry(v=>v+1)}>Tentar novamente</button></section>;
  const admissionsScheduled=state.steps.formal_admissions_scheduled===true;
  const rematriculaScheduled=state.window_status==="AGENDADA";
  const items=[
    {label:"Ano lectivo criado",done:state.steps.next_year_created},
    {label:"Turmas, currículos e preços preparados",done:state.steps.academic_structure_ready},
    {label:"Inscrições abertas",done:state.steps.formal_admissions_open===true,scheduled:admissionsScheduled},
    {label:"Rematrículas abertas",done:state.steps.rematricula_window_open===true,scheduled:rematriculaScheduled},
  ];
  const action=state.primary_action;
  return <section className="rounded-xl border border-border bg-card p-4 sm:p-5 space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="flex items-center gap-2 text-sm font-medium text-klasse-green dark:text-klasse-green-300"><CalendarCheck className="h-4 w-4"/> Próximo ano lectivo</p><h2 className="mt-1 text-xl font-bold text-foreground">{state.next_year?academicYearLabel(state.next_year):"Preparação do próximo ano"}</h2></div>
      {action?.href&&<Link href={buildPortalHref(escolaParam, action.href)} className="inline-flex items-center justify-center rounded-xl bg-klasse-gold px-4 py-2.5 text-sm font-semibold text-klasse-gold-900 hover:brightness-95">{action.label}</Link>}
    </div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{items.map(item=><div key={item.label} className="flex items-start gap-2 text-sm text-foreground">
      {item.done?<CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald"/>:<Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"/>}
      <div>{item.label}<p className="mt-0.5 text-xs text-muted-foreground">{item.done?"Concluído":item.scheduled?"Agendado":"Por concluir"}</p></div>
    </div>)}</div>
    {(state.steps.pending_reclassification>0||state.steps.candidates_next_year>0)&&<p className="border-t border-border pt-3 text-sm text-muted-foreground">{state.steps.pending_reclassification>0?`${state.steps.pending_reclassification} finalista(s) aguardam decisão. `:""}{state.steps.candidates_next_year>0?`${state.steps.candidates_next_year} candidatura(s) recebida(s).`:""}</p>}
  </section>;
}
