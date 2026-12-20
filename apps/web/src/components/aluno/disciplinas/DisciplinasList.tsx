"use client";
import { PortalPullToRefresh } from "@/components/portal/ui/PortalPullToRefresh";
import { usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";


import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BookOpen, ChevronRight, RefreshCw, Search } from "lucide-react";
import { PortalSheet } from "@/components/portal/ui/PortalSheet";

type Disciplina = { id: string; nome: string; periodos_ativos?: number[] | null };
type Schedule = { slots: {id:string;dia_semana:number;inicio:string;fim:string;is_intervalo:boolean}[]; assignments:{slot_id:string;disciplina_id?:string|null;professor:string;sala:string}[] };
const days=["","Segunda-feira","Terça-feira","Quarta-feira","Quinta-feira","Sexta-feira","Sábado","Domingo"];
const normalize=(value:string)=>value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt");

export function DisciplinasList() {
  const searchParams = useSearchParams();
  const navigation=usePortalDrawerNavigation();
  const read = navigation?.read;
  const studentId = searchParams?.get("aluno") ?? null;
  const academicYearId = searchParams?.get("ano_letivo_id") ?? null;
  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (studentId) params.set("studentId", studentId);
    if (academicYearId) params.set("ano_letivo_id", academicYearId);
    return params.toString();
  }, [studentId, academicYearId]);
  const [search,setSearch]=useState("");
  const [selected,setSelected]=useState<{scope:string;id:string}|null>(null);
  const [schedule,setSchedule]=useState<{scope:string;value:Schedule}|null>(null);
  const [scheduleError,setScheduleError]=useState(false);
  const [scheduleRetry,setScheduleRetry]=useState(0);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<string | null>(null);
  const [disciplinas, setDisciplinas] = useState<Disciplina[]>([]);
  const [yearLabel, setYearLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => setRetry((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setScope(null);
    setDisciplinas([]);
    setError(null);

    void (async () => {
      try {
        const url = query ? `/api/aluno/disciplinas?${query}` : "/api/aluno/disciplinas";
        const response = await (read ? read(url, { signal: controller.signal, fresh: retry > 0 }) : fetch(url, { cache: "no-store", signal: controller.signal }));
        const data = await response.json();
        if (!response.ok || !data?.ok) throw new Error(data?.error || "Não foi possível carregar disciplinas.");
        if (!active) return;
        setDisciplinas(Array.isArray(data.disciplinas) ? data.disciplinas.filter((d:Disciplina)=>typeof d?.id==="string"&&typeof d?.nome==="string").map((d:Disciplina)=>({id:d.id,nome:d.nome,periodos_ativos:Array.isArray(d.periodos_ativos)?d.periodos_ativos.filter(p=>Number.isInteger(p)&&p>=1&&p<=3):null})) : []);
        setYearLabel(data.context?.anoLetivoLabel ?? null);
        setScope(query);
      } catch (caught) {
        if (active && !controller.signal.aborted) {
          setError(caught instanceof Error ? caught.message : "Não foi possível consultar as disciplinas.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => { active = false; controller.abort(); };
  }, [query, retry, read]);

  const isCurrent = !loading && scope === query && !error;
  const subject=isCurrent&&selected?.scope===query?disciplinas.find(d=>d.id===selected.id):undefined;
  const visible=disciplinas.filter(d=>normalize(d.nome).includes(normalize(search.trim())));
  useEffect(()=>{setSearch("");setSelected(null);setSchedule(null)},[query]);
  const detailOpen=Boolean(subject);
  useEffect(()=>{
    if(!detailOpen || schedule?.scope===query)return;
    const ctrl=new AbortController();
    let alive=true;
    setScheduleError(false);
    const url=query?`/api/aluno/horario?${query}`:"/api/aluno/horario";
    void (async()=>{try{
      const response=await (read?read(url,{signal:ctrl.signal,fresh:scheduleRetry>0}):fetch(url,{cache:"no-store",signal:ctrl.signal}));
      const data=await response.json();
      if(!response.ok||!data.ok)throw Error();
      if(alive)setSchedule({scope:query,value:{slots:Array.isArray(data.slots)?data.slots:[],assignments:Array.isArray(data.assignments)?data.assignments:[]}});
    }catch{if(alive&&!ctrl.signal.aborted)setScheduleError(true)}})();
    return()=>{alive=false;ctrl.abort()};
  },[detailOpen,query,read,scheduleRetry,schedule?.scope]);
  const timetable=schedule?.scope===query?schedule.value:null;
  const classes=subject&&timetable?timetable.assignments.filter(a=>a.disciplina_id===subject.id).flatMap(a=>{const slot=timetable.slots.find(s=>s.id===a.slot_id&&!s.is_intervalo);return slot?[{...a,...slot}]:[]}):[];
  const teachers=[...new Set(classes.map(c=>c.professor).filter(name=>name&&name!=="—"))];
  return (
    <PortalPullToRefresh onRefresh={() => { setLoading(true); reload(); }} busy={loading} disabled={Boolean(subject)} className="min-w-0 space-y-4" data-testid="aluno-disciplinas">
      <div hidden={Boolean(navigation&&subject)} className="space-y-3">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-foreground">As tuas disciplinas</h2>
        {isCurrent && <p className="text-sm text-muted-foreground">{yearLabel ? `Ano letivo ${yearLabel} · ` : ""}${disciplinas.length} disciplinas da tua turma</p>}
      </div>
      {loading || (scope !== query && !error) ? (
        <div role="status" aria-live="polite" className="space-y-2"><span className="sr-only">A carregar disciplinas</span>
          {[1,2,3].map((key) => <div key={key} aria-hidden="true" className="h-14 animate-pulse rounded-xl bg-muted" />)}
        </div>
      ) : error ? (
        <div role="alert" className="space-y-3 rounded-xl border border-destructive/30 bg-card p-4">
          <p className="text-sm text-foreground">{error}</p>
          <button type="button" onClick={reload} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-card px-4 text-sm font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <RefreshCw className="h-4 w-4" /> Tentar novamente
          </button>
        </div>
      ) : disciplinas.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          Ainda não existem disciplinas associadas à matrícula selecionada. Contacta a secretaria.
        </div>
      ) : (
        <>
          <label className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 focus-within:ring-2 focus-within:ring-ring"><Search aria-hidden="true" className="h-4 w-4 text-muted-foreground"/><input aria-label="Pesquisar disciplina" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Pesquisar disciplina" className="min-w-0 flex-1 bg-transparent text-base focus-visible:outline-none placeholder:text-muted-foreground"/></label>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {visible.map(d=><li key={d.id}><button type="button" aria-haspopup="dialog" onClick={()=>setSelected({scope:query,id:d.id})} className="flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><BookOpen aria-hidden="true" className="h-4 w-4"/></span><span className="min-w-0 flex-1 break-words text-sm font-semibold">{d.nome}</span><ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground"/></button></li>)}
            {visible.length===0&&<li className="p-4 text-sm text-muted-foreground">Nenhuma disciplina encontrada.</li>}
          </ul>
        </>
      )}
      </div>
      <PortalSheet open={Boolean(subject)} inline={Boolean(navigation)} onClose={()=>setSelected(null)} title={subject?.nome??"Disciplina"} description={yearLabel??"Plano de estudos"} size="expanded">
        {subject&&<div className="space-y-4">
          <section className="rounded-xl border border-border bg-card p-3"><h3 className="text-sm font-semibold">Trimestres</h3><p className="mt-1 text-sm text-muted-foreground">{subject.periodos_ativos===null||subject.periodos_ativos===undefined?"Por confirmar":subject.periodos_ativos.length?subject.periodos_ativos.map(p=>p+".º trimestre").join(" · "):"Sem períodos configurados"}</p></section>
          <section className="space-y-2"><h3 className="text-sm font-semibold">Horário publicado</h3>
            {scheduleError?<div className="text-sm text-muted-foreground">Não foi possível consultar o horário. <button type="button" onClick={()=>{setSchedule(null);setScheduleRetry(v=>v+1)}} className="min-h-11 font-semibold text-primary underline">Tentar novamente</button></div>:!timetable?<p role="status" className="text-sm text-muted-foreground">A carregar horário…</p>:classes.length===0?<p className="text-sm text-muted-foreground">Sem aulas publicadas para esta disciplina.</p>:<>
              {teachers.length>0&&<p className="text-sm text-muted-foreground">{teachers.length===1?"Professor":"Professores"}: {teachers.join(" · ")}</p>}
              <ul className="divide-y divide-border rounded-xl border border-border bg-card">{classes.map((c,i)=><li key={c.id+":"+i} className="flex items-center justify-between gap-3 p-3 text-sm"><span>{days[c.dia_semana]??"Dia por confirmar"}{c.sala&&c.sala!=="—"&&<span className="block text-xs text-muted-foreground">{c.sala}</span>}</span><span className="shrink-0 font-semibold tabular-nums">{c.inicio.slice(0,5)}–{c.fim.slice(0,5)}</span></li>)}</ul>
            </>}
          </section>
        </div>}
      </PortalSheet>
    </PortalPullToRefresh>
  );
}
