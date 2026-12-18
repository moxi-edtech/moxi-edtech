"use client";
import React, {useState, type ReactNode} from "react";
import {Copy,FileSpreadsheet,History,Undo2,Redo2,Trash2,FileDown,Printer,ChevronDown,WifiOff} from "lucide-react";
import {Button} from "@/components/ui/Button";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from "@/components/ui/dialog";
import type {TimetableHistoryEntry} from "@/lib/horarios/timetable-editor-contract";

/** Shared visual chrome; controllers keep their existing scope and write guards. */
export function TimetableSummary({filled,total,version,status,offline=false,children,leading,jointPending}:{filled:number;total:number;version:string;status:string;offline?:boolean;children?:ReactNode;leading?:ReactNode;jointPending?:number|null}){
 return <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-1 pb-2 text-xs">
   {leading}
   <span className="tabular-nums font-medium text-foreground">{filled}/{total} tempos</span>
   <span className="text-muted-foreground">{version}</span>
   {!!jointPending&&<span className="font-medium text-foreground">{jointPending===1?"1 aula conjunta por publicar":jointPending+" aulas conjuntas por publicar"}</span>}
   {children}
   <span role="status" className="ml-auto inline-flex items-center gap-1 text-muted-foreground">{offline&&<WifiOff size={14} aria-hidden="true"/>}{status}</span>
 </div>;
}
export function TimetableMoreOptions({children,compact=false}:{children:ReactNode;compact?:boolean}){
 return <details className="group min-w-0 border-b border-border">
   <summary className={(compact?"inline-flex":"flex")+" min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-1 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden"}><span>Ferramentas</span><ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden="true"/></summary>
   <div className="flex min-w-0 flex-wrap items-center gap-2 pb-2">{children}</div>
 </details>;
}
export function TimetableActionBar({children}:{children:ReactNode}){
 return <footer className="sticky bottom-0 z-20 flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-3">{children}</footer>;
}

/** First conflict slot in week order, for the summary counter jump. */
export function firstTimetableConflict(conflictSlots:Record<string,boolean>,dias:readonly string[]):string|null{
 const keys=Object.keys(conflictSlots).filter(key=>conflictSlots[key]);
 keys.sort((a,b)=>{
  const diaA=dias.indexOf(a.split("-")[0]),diaB=dias.indexOf(b.split("-")[0]);
  return (diaA<0?dias.length:diaA)-(diaB<0?dias.length:diaB)||a.localeCompare(b);
 });
 return keys[0]??null;
}
export function TimetableUndoRedo({busy=false,canEdit=true,canUndo=false,canRedo=false,onUndo,onRedo}:{busy?:boolean;canEdit?:boolean;canUndo?:boolean;canRedo?:boolean;onUndo?:()=>void;onRedo?:()=>void}){
 const actions=[{label:"Desfazer",Icon:Undo2,fn:onUndo,disabled:!canUndo||!canEdit},{label:"Refazer",Icon:Redo2,fn:onRedo,disabled:!canRedo||!canEdit}];
 return <div className="flex flex-wrap items-center gap-2">{actions.filter(a=>a.fn).map(({label,Icon,fn,disabled})=><Button key={label} type="button" size="sm" variant="outline" disabled={busy||disabled} onClick={fn} className="gap-2"><Icon size={16}/>{label}</Button>)}</div>;
}
export function TimetableEditingTools({busy=false,canEdit=true,canClear=false,onClear,onImport,onCopy,onHistory,onDownload,onPrint,editExtra,consultExtra}:{busy?:boolean;canEdit?:boolean;canClear?:boolean;onClear?:()=>void;onImport?:()=>void;onCopy?:()=>void;onHistory?:()=>void;onDownload?:()=>void;onPrint?:()=>void;editExtra?:ReactNode;consultExtra?:ReactNode}){
 const groups=[
  {label:"Editar",extra:editExtra,actions:[{label:"Limpar edição",Icon:Trash2,fn:onClear,disabled:!canClear||!canEdit,title:undefined}]},
  {label:"Trazer de fora",extra:undefined,actions:[{label:"Importar Excel",Icon:FileSpreadsheet,fn:onImport,disabled:!canEdit,title:undefined},{label:"Copiar de outra turma",Icon:Copy,fn:onCopy,disabled:!canEdit,title:undefined}]},
  {label:"Consultar",extra:consultExtra,actions:[{label:"Histórico",Icon:History,fn:onHistory,disabled:false,title:undefined},{label:"Baixar PDF",Icon:FileDown,fn:onDownload,disabled:false,title:"PDF da versão publicada"},{label:"Abrir PDF para imprimir",Icon:Printer,fn:onPrint,disabled:false,title:"PDF da versão publicada"}]},
 ];
 return <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-2">{groups.map(group=>{
  const actions=group.actions.filter(a=>a.fn);
  if(!actions.length&&!group.extra)return null;
  return <div key={group.label} className="min-w-0"><p className="mb-1 text-xs font-medium text-muted-foreground">{group.label}</p><div className="flex flex-wrap items-center gap-2">{group.extra}{actions.map(({label,Icon,fn,disabled,title})=><Button key={label} type="button" size="sm" variant="outline" disabled={busy||disabled} onClick={fn} title={title} className="gap-2"><Icon size={16}/>{label}</Button>)}</div></div>;
 })}</div>;
}

export function TimetableHistoryDialog({open,onClose,loading,error,versions,sourceId}:{open:boolean;onClose:()=>void;loading?:boolean;error?:string|null;versions:readonly TimetableHistoryEntry[];sourceId?:string|null}){
 return <Dialog open={open} onOpenChange={v=>{if(!v&&!loading)onClose();}}><DialogContent className="rounded-xl"><DialogHeader><DialogTitle>Histórico de versões</DialogTitle><DialogDescription>Consulte a publicação actual, versões arquivadas e rascunhos. O histórico não altera horários. Não é possível retirar um horário publicado pela interface; para corrigir, publique uma nova versão.</DialogDescription></DialogHeader>
 {loading?<p role="status" className="text-sm">A carregar versões…</p>:error?<p role="alert" className="text-sm text-destructive">{error}</p>:!versions.length?<p className="text-sm text-muted-foreground">Ainda não existem versões registadas.</p>:<div className="max-h-80 overflow-auto rounded-xl border border-border">{versions.map(v=><div key={v.id} className="border-b border-border p-3 last:border-0"><p className="text-sm font-semibold">{v.status==="publicada"?"Publicação actual":v.status==="arquivada"?"Versão arquivada":"Rascunho"}{v.id===sourceId?" · Em edição":""}</p><p className="text-xs text-muted-foreground">{v.publicado_em?"Publicado em "+new Date(v.publicado_em).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"}):v.created_at?"Criado em "+new Date(v.created_at).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"}):"Data não indicada"}</p></div>)}</div>}
 <DialogFooter><Button variant="outline" disabled={loading} onClick={onClose}>Fechar</Button></DialogFooter></DialogContent></Dialog>;
}

export function TimetableCopyDialog({open,onClose,candidates,busy,onApply,error}:{open:boolean;onClose:()=>void;candidates:readonly {id:string;nome:string}[];busy?:boolean;onApply:(sourceId:string)=>void;error?:string|null}){
 const [source,setSource]=useState("");
 const valid=candidates.some(row=>row.id===source);
 return <Dialog open={open} onOpenChange={v=>{if(!v&&!busy)onClose();}}><DialogContent className="rounded-xl"><DialogHeader><DialogTitle>Copiar distribuição de outra turma</DialogTitle><DialogDescription>A distribuição em edição será substituída. Professores e salas da turma de origem não são copiados.</DialogDescription></DialogHeader>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 {!candidates.length&&!busy&&!error?<p className="text-sm text-muted-foreground">Não existem horários publicados de turmas compatíveis.</p>:<label className="text-sm">Turma de origem<select value={source} onChange={e=>setSource(e.target.value)} disabled={busy} className="mt-1 block w-full rounded-xl border border-border bg-card p-3"><option value="">Seleccione a turma</option>{candidates.map(t=><option key={t.id} value={t.id}>{t.nome}</option>)}</select></label>}
 <DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button><Button tone="gold" disabled={!valid||busy} loading={busy} onClick={()=>onApply(source)}>Copiar para edição</Button></DialogFooter></DialogContent></Dialog>;
}
