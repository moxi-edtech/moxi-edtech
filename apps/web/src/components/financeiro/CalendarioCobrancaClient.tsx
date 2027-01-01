"use client";
import { useEffect, useRef, useState } from "react";
import { CalendarRange, Pencil, RefreshCw } from "lucide-react";
import { InicioCobrancas } from "@/components/financeiro/InicioCobrancas";
import { ModalShell } from "@/components/ui/ModalShell";

type Turma = { id:string; nome:string; dataInicio:string; dataFim:string; isClasseExame:boolean; months:string[] };
type Year = { data_inicio:string; data_fim:string; ativo:boolean };
const dateLabel = (d:string) => d.split("-").reverse().join("/");
const monthLabel = (d:string) => new Intl.DateTimeFormat("pt-PT",{month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(d+"-01T00:00:00Z"));
const control = "rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground focus:ring-4 focus:ring-klasse-gold/20";
async function request(path:string,init?:RequestInit) {
  const res = await fetch(path,{cache:"no-store",...init});
  const data = await res.json().catch(()=>null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || "Operação não concluída.");
  return data;
}
export default function CalendarioCobrancaClient({ escolaId, sessionId }: { escolaId:string; sessionId:string }) {
  const [rows,setRows]=useState<Turma[]>([]);
  const [year,setYear]=useState<Year|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [reload,setReload]=useState(0);
  const [inicioAberto,setInicioAberto]=useState(false);
  const guardaInicio=useRef<(()=>"busy"|"draft"|null)|null>(null);
  const [filter,setFilter]=useState("");
  const [edit,setEdit]=useState<{turma:Turma;inicio:string;fim:string}|null>(null);
  const [busy,setBusy]=useState(false);
  const [editError,setEditError]=useState("");
  useEffect(()=>{
    let live=true;
    setLoading(true);setError("");
    (async()=>{
      const all:Turma[]=[];
      let page:number|null=0;
      let academicYear:Year|null=null;
      while(page!==null){
        const data=await request("/api/financeiro/mensalidades/gerar?"+new URLSearchParams({escolaId,sessionId,page:String(page)}));
        if(!live)return;
        all.push(...data.items);
        academicYear=data.year;
        if(data.next_page!==null && data.next_page!==page+1)throw new Error("Calendário incompleto.");
        page=data.next_page;
      }
      if(live){setRows(all);setYear(academicYear);}
    })().catch(e=>{if(live)setError(String(e.message??e));}).finally(()=>{if(live)setLoading(false);});
    return()=>{live=false;};
  },[escolaId,sessionId,reload]);
  async function save(){
    if(!edit||busy||!year?.ativo)return;
    setBusy(true);setEditError("");
    try{
      await request("/api/secretaria/turmas/"+encodeURIComponent(edit.turma.id)+"/janela-cobranca",{
        method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({escolaId,sessionId,data_inicio:edit.inicio,data_fim:edit.fim})
      });
      setEdit(null);setReload(n=>n+1);
    }catch(e){setEditError(e instanceof Error?e.message:"Não foi possível guardar.");}
    finally{setBusy(false);}
  }
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="flex items-center gap-2 font-semibold"><CalendarRange size={20}/> Calendário de cobrança</h2><p className="text-xs text-muted-foreground">Competências previstas por turma, conforme o calendário académico e as excepções de exame.</p></div><button type="button" className={control+" inline-flex items-center gap-2"} onClick={()=>setReload(n=>n+1)} disabled={loading||busy}><RefreshCw size={16}/> Actualizar</button></div>
    {loading&&!year?<p role="status">A carregar calendário…</p>:error?<p role="alert" className="text-red-600">{error}</p>:<>
      {year&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"><div><p className="font-semibold">Período lectivo</p><p className="mt-1">{dateLabel(year.data_inicio)} – {dateLabel(year.data_fim)}</p></div>{year.ativo&&<button type="button" aria-haspopup="dialog" className={control+" inline-flex items-center gap-2"} onClick={()=>setInicioAberto(true)}><Pencil size={16}/> Início das cobranças</button>}</div>}
      <input aria-label="Pesquisar turma" placeholder="Pesquisar turma" className={control+" w-full"} value={filter} onChange={e=>setFilter(e.target.value)}/>
      {rows.filter(t=>t.nome.toLocaleLowerCase().includes(filter.toLocaleLowerCase())).map(t=><div key={t.id} className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-semibold">{t.nome}</p><p className="text-xs text-muted-foreground">{t.isClasseExame?"Classe de exame":"Classe regular"} · {t.months.length} mensalidades previstas</p></div>{t.isClasseExame&&year?.ativo&&<button type="button" className={control+" inline-flex items-center gap-2"} onClick={()=>{setEditError("");setEdit({turma:t,inicio:t.dataInicio,fim:t.dataFim});}}><Pencil size={16}/> Ajustar período</button>}</div>
        <div className="flex flex-wrap gap-2">{t.months.map(m=><span key={m} className="rounded-full border border-border px-2.5 py-1 text-xs">{monthLabel(m)}</span>)}</div>
        <p className="text-xs text-muted-foreground">{dateLabel(t.dataInicio)} – {dateLabel(t.dataFim)}</p>
      </div>)}
      {!rows.length&&<p>Nenhuma turma activa neste ano.</p>}
    </>}
    <ModalShell open={inicioAberto} title="Início das cobranças" onClose={()=>{if(guardaInicio.current?.()!=="busy")setInicioAberto(false);}}><InicioCobrancas escolaId={escolaId} closeGuardRef={guardaInicio}/></ModalShell>
    <ModalShell open={!!edit} title="Ajustar período de cobrança" onClose={()=>{if(!busy)setEdit(null);}} mobileFullscreen footer={<button type="button" disabled={busy||!edit||!year?.ativo} className="rounded-xl bg-amber px-4 py-2 text-sm font-semibold text-amber-900 disabled:opacity-50" onClick={save}>{busy?"A guardar…":"Guardar período"}</button>}>
      {edit&&<div className="space-y-4"><p className="font-semibold">{edit.turma.nome}</p><label className="block space-y-1">Início<input type="date" className={control+" block w-full"} value={edit.inicio} min={year?.data_inicio} max={year?.data_fim} onChange={e=>setEdit({...edit,inicio:e.target.value})} disabled={busy}/></label><label className="block space-y-1">Fim<input type="date" className={control+" block w-full"} value={edit.fim} min={year?.data_fim} onChange={e=>setEdit({...edit,fim:e.target.value})} disabled={busy}/></label><p className="text-xs text-muted-foreground">Alterar o período não gera novas propinas automaticamente.</p>{editError&&<p role="alert" className="text-red-600">{editError}</p>}</div>}
    </ModalShell>
  </section>;
}
