"use client";
import {Suspense,useMemo,type MutableRefObject} from "react";
import SchoolTimetableProposals from "./SchoolTimetableProposals";
import {HorarioEditor} from "./HorarioEditor";
import {HorarioDataProvider} from "./HorarioDataProvider";
import {invalidateSetupStateCache} from "@/lib/setupStateClient";
import type {SetupResolutionSnapshot} from "@/lib/setupStateContract";
const shifts:Record<string,string>={M:"Manhã",T:"Tarde",N:"Noite"};
export default function PendingTimetableResolution({escolaId,snapshot,code,closeGuardRef,onComplete}:{escolaId:string;snapshot?:SetupResolutionSnapshot;code?:string;closeGuardRef?:MutableRefObject<(()=>boolean)|null>;onComplete:()=>void}){
 const rows=snapshot?.timetables;
 const editable=useMemo(()=>rows?.filter(t=>t.status==="sem_horario"||t.status==="rascunho").map(t=>t.id)??[],[rows]);
 if(!snapshot?.active||!snapshot.session_id||!rows)return <section className="space-y-3 text-sm"><p>Não foi possível confirmar as turmas pendentes do ano lectivo.</p><button type="button" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none" onClick={onComplete}>Actualizar pendências</button></section>;
 const missingShifts=[...new Set(rows.filter(t=>!t.slots_ok).map(t=>shifts[t.turno?.toUpperCase()??""]??"Turno por confirmar"))];
 const protectedRows=rows.filter(t=>t.status==="publicacao_por_rever"||t.status==="publicado");
 return <section className="space-y-3">
  {missingShifts.length>0&&<p className="text-sm text-muted-foreground">Tempos por confirmar: {missingShifts.join(", ")}.</p>}
  {protectedRows.length>0&&<div className="rounded-xl border border-border p-3 text-sm"><p className="font-semibold">Publicações por rever</p><p className="text-muted-foreground">Os horários existentes não serão substituídos nesta resolução.</p>{protectedRows.map(t=><p key={t.id}>{t.nome??"Turma"}</p>)}</div>}
  <SchoolTimetableProposals escolaId={escolaId} yearId={snapshot.session_id}/>
  <Suspense fallback={<p role="status">A carregar horários…</p>}>
   <HorarioDataProvider escolaId={escolaId} fresh>
    <HorarioEditor escolaId={escolaId} dashboardModal inlineContext pendingIds={editable} initialSetup={code==="HORARIOS_SLOTS_MISSING"} closeGuardRef={closeGuardRef} onUpdated={()=>invalidateSetupStateCache(escolaId)}/>
   </HorarioDataProvider>
  </Suspense>
 </section>;
}
