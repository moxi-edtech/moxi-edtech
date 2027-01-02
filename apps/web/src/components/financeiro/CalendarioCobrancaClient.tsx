"use client";
import { useEffect, useRef, useState } from "react";
import { CalendarRange, Pencil, RefreshCw } from "lucide-react";
import { InicioCobrancas } from "@/components/financeiro/InicioCobrancas";
import { ModalShell } from "@/components/ui/ModalShell";

type Turma = { id:string; nome:string; isClasseExame:boolean; months:string[] };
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
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="flex items-center gap-2 font-semibold"><CalendarRange size={20}/> Calendário de cobrança</h2><p className="text-xs text-muted-foreground">Competências previstas por turma, conforme o calendário académico e o último mês das classes de exame.</p></div><button type="button" className={control+" inline-flex items-center gap-2"} onClick={()=>setReload(n=>n+1)} disabled={loading}><RefreshCw size={16}/> Actualizar</button></div>
    {loading&&!year?<p role="status">A carregar calendário…</p>:error?<p role="alert" className="text-red-600">{error}</p>:<>
      {year&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"><div><p className="font-semibold">Período lectivo</p><p className="mt-1">{dateLabel(year.data_inicio)} – {dateLabel(year.data_fim)}</p></div>{year.ativo&&<button type="button" aria-haspopup="dialog" className={control+" inline-flex items-center gap-2"} onClick={()=>setInicioAberto(true)}><Pencil size={16}/> Início das cobranças</button>}</div>}
      <input aria-label="Pesquisar turma" placeholder="Pesquisar turma" className={control+" w-full"} value={filter} onChange={e=>setFilter(e.target.value)}/>
      {rows.filter(t=>t.nome.toLocaleLowerCase().includes(filter.toLocaleLowerCase())).map(t=><div key={t.id} className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-semibold">{t.nome}</p><p className="text-xs text-muted-foreground">{t.isClasseExame?"Classe de exame":"Classe regular"} · {t.months.length} mensalidades previstas</p></div></div>
        <div className="flex flex-wrap gap-2">{t.months.map(m=><span key={m} className="rounded-full border border-border px-2.5 py-1 text-xs">{monthLabel(m)}</span>)}</div>
      </div>)}
      {!rows.length&&<p>Nenhuma turma activa neste ano.</p>}
    </>}
    <ModalShell open={inicioAberto} title="Início das cobranças" onClose={()=>{if(guardaInicio.current?.()!=="busy"){setInicioAberto(false);setReload(n=>n+1);}}}><InicioCobrancas escolaId={escolaId} closeGuardRef={guardaInicio}/></ModalShell>
  </section>;
}
