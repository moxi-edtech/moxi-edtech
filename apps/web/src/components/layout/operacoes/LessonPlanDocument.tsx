"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Printer } from "lucide-react";
import { LESSON_PLAN_DOCUMENT_FIELDS } from "@/lib/professor/lesson-plan-fields";
import { formatTurnoDisplay } from "@/utils/formatters";
import { linhasCabecalhoDocumento } from "@/lib/pdf/cabecalhoDocumento";
import styles from "./print/lesson-plan-document.module.css";

export type LessonPlanDocumentData = {
  id:string; data:string; status:string; tema:string; updated_at:string;
  professor_nome:string|null; turma_nome:string|null; disciplina_nome:string|null; turno:string|null;
  escola_nome?:string|null; escola_logo_url?:string|null; escola_provincia_codigo?:string|null; escola_municipio_codigo?:string|null; arquivo_url?:string|null;
  submitted_at:string|null; approved_at:string|null; created_at:string|null; returned_reason:string|null;
} & Partial<Record<typeof LESSON_PLAN_DOCUMENT_FIELDS[number][0],string|null>>;

export const lessonPlanStatus:Record<string,string>={enviado:"Por rever",devolvido:"Devolvido",aprovado:"Aprovado",arquivado:"Arquivado"};
export function formatLessonPlanDate(value:string|null) {
  if(!value)return "—";
  const date=new Date(value.length===10?value+"T12:00:00Z":value);
  if(!Number.isFinite(date.getTime()))return "—";
  return date.toLocaleString("pt-PT",{timeZone:"Africa/Luanda",day:"2-digit",month:"2-digit",year:"numeric",...(value.length===10?{}:{hour:"2-digit",minute:"2-digit"})});
}
function safeLink(value:string|null|undefined) {
  try { const url=new URL(value??"");return ["http:","https:"].includes(url.protocol)?url.href:null; } catch {return null;}
}
function safeLogo(value:string|null|undefined) {
  if(value?.startsWith("/")&&!value.startsWith("//")&&!value.includes("\\"))return value;
  return safeLink(value);
}

function Paper({plan,printing=false}:{plan:LessonPlanDocumentData;printing?:boolean}) {
  const attachment=safeLink(plan.arquivo_url),logo=safeLogo(plan.escola_logo_url);
  return <article className={styles.paper} aria-label="Plano de aula — documento">
    <header className={styles.header}>
      <div className={styles.identity}>
        {logo&&<img className={styles.logo} src={logo} alt="Logótipo da escola" referrerPolicy="no-referrer"/>}
        <div className={styles.identityText}>
          {linhasCabecalhoDocumento({escola:plan.escola_nome,documento:"Plano de Aula",natureza:plan.status==="aprovado"?"oficial":"acompanhamento",tutela:"ministerio",provinciaCodigo:plan.escola_provincia_codigo,municipioCodigo:plan.escola_municipio_codigo}).tutela.map(linha=><div key={linha} className={styles.tutela}>{linha}</div>)}
          {plan.escola_nome?.trim()&&plan.escola_nome.trim()!=="—"&&<div className={styles.school}>{plan.escola_nome}</div>}
          <h2>PLANO DE AULA</h2>
          <p className={styles.state}>{lessonPlanStatus[plan.status]??plan.status} · {plan.status==="aprovado"?"Versão aprovada":"Versão para consulta"}</p>
        </div>
        <p className={styles.natureza}>{plan.status==="aprovado"?"Documento oficial":"Documento de acompanhamento · Não oficial"}</p>
      </div>
    </header>
    <dl className={styles.metadata}>
      {([["Professor",plan.professor_nome],["Turma",plan.turma_nome],["Disciplina",plan.disciplina_nome],["Turno",formatTurnoDisplay(plan.turno)||null],["Data da aula",formatLessonPlanDate(plan.data)],["Última alteração",formatLessonPlanDate(plan.updated_at)]] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??"Indisponível"}</dd></div>)}
    </dl>
    <section className={styles.field}><h3>Tema</h3><p>{plan.tema}</p></section>
    {LESSON_PLAN_DOCUMENT_FIELDS.map(([field,label])=><section key={field} className={styles.field}><h3>{label}</h3><p>{plan[field]?.trim()?plan[field]:"Não preenchido"}</p></section>)}
    <section className={styles.field}><h3>Material / anexo</h3>
      {attachment?(printing?<p>{attachment}</p>:<a href={attachment} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Abrir material associado</a>):<p>{plan.arquivo_url?"Link indisponível":"Não associado"}</p>}
    </section>
    <footer className={styles.footer}>
      <p>Criado: {formatLessonPlanDate(plan.created_at)} · Enviado: {formatLessonPlanDate(plan.submitted_at)}{plan.approved_at&&" · Aprovado: "+formatLessonPlanDate(plan.approved_at)}</p>
      {plan.returned_reason&&<p className={styles.reason}>Motivo da devolução: {plan.returned_reason}</p>}
      <p>Plano {plan.id} · Versão {plan.updated_at}</p>
      {plan.status!=="aprovado"&&<p>Documento de trabalho — não constitui aprovação pedagógica.</p>}
      <p className={styles.attribution}>KLASSE · Plataforma de Gestão Escolar · www.klasse.ao</p>
    </footer>
  </article>;
}

export default function LessonPlanDocument({plan,disabled=false}:{plan:LessonPlanDocumentData;disabled?:boolean}) {
  const [mounted,setMounted]=useState(false);
  const [printError,setPrintError]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const cleanupRef=useRef<(()=>void)|null>(null);
  // Same in-memory reviewed version for preview and paper. No popup, fetch,
  // shared URL cache or automatic print. Only the explicitly selected root
  // becomes visible to print; clean up when the review closes.
  useEffect(()=>{setMounted(true);return()=>cleanupRef.current?.();},[]);
  const print=()=>{
    if(disabled||!root.current||cleanupRef.current)return;
    setPrintError(false);
    const node=root.current;
    const cleanup=()=>{document.body.classList.remove("printing-lesson-plan");node.removeAttribute("data-print-active");window.removeEventListener("afterprint",cleanup);cleanupRef.current=null;};
    cleanupRef.current=cleanup;
    document.body.classList.add("printing-lesson-plan");
    node.setAttribute("data-print-active","true");
    window.addEventListener("afterprint",cleanup,{once:true});
    try{window.print();}catch{cleanup();setPrintError(true);}
    // Desktop print is blocking; browsers with asynchronous print dispatch
    // afterprint themselves. On unmount the class and root are removed.
  };
  return <section className="space-y-3" aria-label="Pré-visualização do plano de aula">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-muted-foreground">Pré-visualização A4 · versão em consulta</span>
      <button type="button" disabled={!mounted||disabled} onClick={print} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50"><Printer size={16}/>Imprimir plano</button>
    </div>
    {printError&&<p role="alert" className="text-sm text-destructive">Não foi possível abrir a impressão. Tente novamente.</p>}
    <Paper plan={plan}/>
    {mounted&&createPortal(<div ref={root} className={styles.printRoot} data-lesson-plan-print-root aria-hidden="true"><Paper plan={plan} printing/></div>,document.body)}
  </section>;
}
