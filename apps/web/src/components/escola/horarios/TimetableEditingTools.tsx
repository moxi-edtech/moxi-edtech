"use client";
import React, {useState} from "react";
import {Copy,FileSpreadsheet,History,Undo2,Redo2,Trash2,FileDown,Printer} from "lucide-react";
import {Button} from "@/components/ui/Button";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from "@/components/ui/dialog";
import type {TimetableHistoryEntry} from "@/lib/horarios/timetable-editor-contract";

export function TimetableEditingTools({busy=false,canEdit=true,canUndo=false,canRedo=false,canClear=false,onUndo,onRedo,onClear,onImport,onCopy,onHistory,onDownload,onPrint}:{busy?:boolean;canEdit?:boolean;canUndo?:boolean;canRedo?:boolean;canClear?:boolean;onUndo?:()=>void;onRedo?:()=>void;onClear?:()=>void;onImport?:()=>void;onCopy?:()=>void;onHistory?:()=>void;onDownload?:()=>void;onPrint?:()=>void}){
 const actions=[{label:"Desfazer",Icon:Undo2,fn:onUndo,disabled:!canUndo||!canEdit},{label:"Refazer",Icon:Redo2,fn:onRedo,disabled:!canRedo||!canEdit},{label:"Limpar edição",Icon:Trash2,fn:onClear,disabled:!canClear||!canEdit},{label:"Importar Excel",Icon:FileSpreadsheet,fn:onImport,disabled:!canEdit},{label:"Copiar de outra turma",Icon:Copy,fn:onCopy,disabled:!canEdit},{label:"Histórico",Icon:History,fn:onHistory,disabled:false},{label:"Baixar PDF",Icon:FileDown,fn:onDownload,disabled:false},{label:"Abrir PDF para imprimir",Icon:Printer,fn:onPrint,disabled:false}];
 return <div className="flex flex-wrap items-center gap-2">{actions.filter(a=>a.fn).map(({label,Icon,fn,disabled})=><Button key={label} type="button" size="sm" variant="outline" disabled={busy||disabled} onClick={fn} className="gap-2"><Icon size={16}/>{label}</Button>)}</div>;
}

export function TimetableHistoryDialog({open,onClose,loading,error,versions,sourceId}:{open:boolean;onClose:()=>void;loading?:boolean;error?:string|null;versions:readonly TimetableHistoryEntry[];sourceId?:string|null}){
 return <Dialog open={open} onOpenChange={v=>{if(!v&&!loading)onClose();}}><DialogContent className="rounded-xl"><DialogHeader><DialogTitle>Histórico de versões</DialogTitle><DialogDescription>Consulte a publicação actual, versões arquivadas e rascunhos. O histórico não altera horários.</DialogDescription></DialogHeader>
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
