"use client";

import { useState } from "react";
import {useRouter} from "next/navigation";
import CurriculumStatusIdentity from "@/components/escola/settings/_components/CurriculumStatusIdentity";
import {OperationalCursorPagination} from "@/components/ui/OperationalTableStates";
import { BookOpen, Check, Pencil, Plus } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import { Button } from "@/components/ui/Button";
import CurriculumBatchEditor, { type CurriculumFollowUp } from "@/components/escola/settings/_components/CurriculumBatchEditor";

type Props = {
  schoolId: string;
  years: { id: string; ano: number }[];
  subjects: { id: string; nome: string }[];
  search: string;
  truncated: boolean;
  pedagogical?: boolean;
  selectedYear?:string;
  roster?:{id:string;course:string;grade:string;status:string|null;version:number|null}[]|null;
  rosterPage?:number;
  rosterHasMore?:boolean;
};
const field = "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";

export default function DirectorCurriculumWorkspace({schoolId,years,subjects,search,truncated,pedagogical,selectedYear,roster,rosterPage=1,rosterHasMore=false}:Props){
  const router=useRouter();
  const year=selectedYear??years[0]?.id??"";
  const rosterHref=(id:string,page=1)=>"?"+new URLSearchParams({...(pedagogical?{area:"curriculo"}:{}),curriculo_year:id,curriculo_page:String(page),disciplina:search}).toString();
  const [sourceId,setSourceId]=useState("");
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<{classes:number;reviewRequired?:boolean;followUp?:CurriculumFollowUp}|null>(null);
  const source=subjects.find(s=>s.id===sourceId)??null;

  return <section id="curriculo" className="rounded-xl border border-border bg-card p-4 md:p-5 space-y-4">
    <div className="flex items-center gap-2"><BookOpen size={20} className="text-klasse-green"/><h2 className="font-semibold text-klasse-green">Currículo</h2></div>
    {result && <div role="status" className="rounded-xl border border-border p-3 space-y-1 text-sm">
      <p className="flex items-center gap-2 font-medium text-klasse-green"><Check size={16}/> {result.classes} {result.reviewRequired?"classe(s) guardada(s) para revisão. Publique os currículos após rever o impacto.":"classe(s) actualizada(s)."}</p>
      {result.followUp?.notificationPending && <p className="text-muted-foreground">O envio do aviso aos professores ainda não foi confirmado.</p>}
      {!!result.followUp?.scheduleReview.length && <details><summary className="cursor-pointer">Horários a rever: {result.followUp.scheduleReview.length} turma(s)</summary><ul className="mt-2 text-muted-foreground">{result.followUp.scheduleReview.map(t=><li key={t.id}>{t.nome}</li>)}</ul></details>}
      {result.followUp?.scheduleReviewPending && <p className="text-muted-foreground">Não foi possível confirmar todas as turmas afectadas.</p>}
    </div>}
    {!years.length ? <p className="text-sm text-muted-foreground">Nenhum ano lectivo activo disponível.</p> : <>
      <label className="block space-y-1 text-sm font-medium"><span>Ano lectivo</span><select className={field} value={year} disabled={open} onChange={e=>{setSourceId("");setResult(null);router.push(rosterHref(e.target.value));}}>{years.map(y=><option key={y.id} value={y.id}>{y.ano}</option>)}</select></label>
      {roster===null?<p role="alert" className="text-sm text-muted-foreground">Não foi possível confirmar os currículos. <button type="button" className="underline" onClick={()=>router.refresh()}>Tentar novamente</button></p>:roster&&<>
       <div className="space-y-2"><h3 className="text-sm font-semibold">Currículos por curso e classe</h3>
        {roster.length===0?<p className="text-sm text-muted-foreground">Nenhum currículo publicado ou em rascunho nesta página.</p>:roster.map(row=><article key={row.id} className="rounded-xl border border-border bg-card p-3 sm:p-4"><CurriculumStatusIdentity name={row.course} status={row.status??"none"} detail={row.grade+" · Versão "+(row.version??"—")}/></article>)}
       </div>
       <OperationalCursorPagination page={rosterPage} visibleCount={roster.length} hasMore={rosterHasMore} onPageChange={page=>router.push(rosterHref(year,page))} disabled={open}/>
      </>}
      <form method="GET" className="flex flex-wrap items-end gap-2">
        {pedagogical&&<input type="hidden" name="area" value="curriculo"/>}
        <input type="hidden" name="curriculo_year" value={year}/><input type="hidden" name="curriculo_page" value={rosterPage}/>
        <label className="flex-1 min-w-0 space-y-1 text-sm font-medium"><span>Pesquisar disciplina existente</span><input className={field} name="disciplina" defaultValue={search} maxLength={80} placeholder="Nome da disciplina" disabled={open}/></label>
        <Button type="submit" variant="outline" tone="gray" disabled={open}>Pesquisar</Button>
      </form>
      <label className="block space-y-1 text-sm font-medium"><span>O que pretende alterar?</span><select className={field} value={sourceId} disabled={open} onChange={e=>setSourceId(e.target.value)}><option value="">Adicionar novas disciplinas</option>{subjects.map(s=><option key={s.id} value={s.id}>{s.nome}</option>)}</select></label>
      {truncated&&<p className="text-xs text-muted-foreground">Pesquise pelo nome para encontrar outras disciplinas.</p>}
      <div className="flex justify-end"><Button tone="gold" disabled={!year||open||(!!sourceId&&!source)} onClick={()=>{setResult(null);setOpen(true);}}>{source?<Pencil size={16}/>:<Plus size={16}/>} {source?"Substituir disciplina":"Adicionar disciplinas"}</Button></div>
      <ModalShell open={open} title={source?"Substituir disciplina":"Adicionar disciplinas"} size="wide" mobileFullscreen closeDisabled={busy} onClose={()=>{if(!busy)setOpen(false);}}>
        {open&&<CurriculumBatchEditor key={year+":"+sourceId} escolaId={schoolId} anoLetivoId={year} initialClassId={null} source={source} onBusyChange={setBusy} onCancel={()=>setOpen(false)} onApplied={value=>{setResult(value);setOpen(false);router.refresh();}}/>}
      </ModalShell>
    </>}
  </section>;
}
