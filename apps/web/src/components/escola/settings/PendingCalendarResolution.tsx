"use client";
import { useRef,useState } from "react";
import { effectiveGradeDeadline } from "@/lib/academico/grade-period-context";
import {toLuandaDeadline} from "@/lib/academico/calendar-deadline-client";
import { CalendarDeadlineField } from "./CalendarDeadlineField";
import { CalendarDeadlineConflict, saveCalendarDeadlines } from "@/lib/academico/calendar-deadline-client";
import type { SetupMedProfile, SetupResolutionSnapshot } from "@/lib/setupStateContract";

function ProfileIssues({profiles}:{profiles:SetupMedProfile[]}) {
  const issues=profiles.filter(p=>p.issue);
  if(!issues.length)return null;
  return <section className="space-y-2">
    <p className="font-medium">Cursos por associar ao calendário oficial</p>
    {issues.map(p=><article key={p.curso_id} className="rounded-xl border border-border p-3">
      <p className="font-semibold">{p.curso_nome??"Curso por identificar"}</p>
      <p className="text-sm text-muted-foreground">{p.issue==="OFFERING_MISSING"?"Perfil oficial por associar a um curso":p.issue==="OFFERING_AMBIGUOUS"?"Mais de um perfil oficial associado":"Perfil oficial do ano por conciliar"}</p>
    </article>)}
    <p className="text-sm text-muted-foreground">Solicite à equipa KLASSE a conciliação dos cursos assinalados.</p>
  </section>;
}

export default function PendingCalendarResolution({ escolaId,snapshot,onSaved }: {escolaId:string;snapshot?:SetupResolutionSnapshot;onSaved:()=>void}) {
  const [values,setValues]=useState<Record<string,string|null>>({});
  const [motivo,setMotivo]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [conflicted,setConflicted]=useState(false);
  const saving=useRef(false);
  const calendar=snapshot?.calendar;
  if (!snapshot) return <p role="alert" className="text-sm">Não foi possível confirmar o calendário. Actualize o estado da escola.</p>;
  const profiles=snapshot.official_profiles??[];
  if (!snapshot.active || !snapshot.session_id || !calendar || !calendar.periods.length)
    return profiles.some(p=>p.issue)
      ? <ProfileIssues profiles={profiles}/>
      : <p className="rounded-xl border border-border p-4 text-sm">O calendário oficial precisa de ser preparado ou conciliado pela equipa KLASSE.</p>;
  const periods=calendar.periods;
  const issues=periods.filter(p=>p.invalid_lock||p.overlap||p.scope_invalid||![0,100].includes(p.scope_weight));
  const editable=(p:typeof periods[number])=>!calendar.official_structure_invalid&&!p.scope_invalid&&!p.overlap&&[0,100].includes(p.scope_weight)&&
    periods.filter(q=>q.offering_id===p.offering_id).every(q=>!q.scope_invalid&&!q.overlap&&[0,100].includes(q.scope_weight));
  const invalid=periods.filter(editable);
  const edits=invalid.filter(p=>Object.prototype.hasOwnProperty.call(values,p.id)&&values[p.id]!==p.trava_notas_em);
  const ready=!conflicted&&edits.length>0&&edits.every(p=>!values[p.id]||new Intl.DateTimeFormat("sv-SE",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(values[p.id]!))>=p.data_fim)&&motivo.trim().length>=5;
  async function save(){
    if(!ready||saving.current||!calendar||!snapshot?.session_id)return;
    saving.current=true;setBusy(true);setError("");
    try{
      await saveCalendarDeadlines(escolaId,{id:snapshot.session_id,data_inicio:calendar.data_inicio,data_fim:calendar.data_fim},
        edits.map(p=>({id:p.id,ano_letivo_id:p.ano_letivo_id,tipo:p.tipo,numero:p.numero,data_inicio:p.data_inicio,data_fim:p.data_fim,peso:p.peso,offering_id:p.offering_id,expected_updated_at:p.updated_at,trava_notas_em:values[p.id]})),motivo);
      onSaved();
    }catch(e){if(e instanceof CalendarDeadlineConflict)setConflicted(true);setError(e instanceof Error?e.message:"Não foi possível guardar.");}
    finally{saving.current=false;setBusy(false);}
  }
  return <section className="space-y-3 text-sm">
    <ProfileIssues profiles={profiles}/>
    <p className="text-muted-foreground">O prazo efectivo corresponde à regra de lançamento actualmente instalada no KLASSE. As janelas do MED são apresentadas separadamente; uma data prevista não autoriza alterações de notas.</p>
    {profiles.filter(p=>!p.issue).map(p=><details key={p.curso_id} className="rounded-xl border border-border p-3"><summary className="flex min-h-11 cursor-pointer list-none items-center rounded-xl px-1 font-medium transition hover:text-muted-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none [&::-webkit-details-marker]:hidden">{p.curso_nome??"Curso"} · {p.profile_name??"Calendário oficial"}</summary><p className="mt-2 text-muted-foreground">{p.source_reference??"Fonte documental por verificar"} · {p.source_version??"Versão por verificar"}</p><div className="mt-3 space-y-2"><p className="font-medium">Prazos efectivos deste curso</p>
      {(p.grade_deadlines??[]).map(d=><p key={d.period_id}>{d.numero}.º trimestre · {toLuandaDeadline(d.prazo_efectivo_em).replace("T"," às ")} (Luanda)</p>)}
      {(p.grade_deadlines??[]).length!==3&&<p className="text-muted-foreground">Há períodos por conciliar com o perfil oficial.</p>}
      {!!p.grade_deadlines?.length&&<p className="text-muted-foreground">Limites actualmente partilhados com o calendário comum. Não constituem prazos próprios de classificação.</p>}
      <p className="font-medium">Actividades previstas no perfil</p></div>{p.activities.map(a=><p className="mt-2" key={a.id}>{a.nome}: {a.data_inicio} — {a.data_fim}{a.grade_codes?.length?" · "+a.grade_codes.join(", "):""}{a.course_types?.length?" · "+a.course_types.join(", "):""}{a.cycles?.length?" · "+a.cycles.join(", "):""}</p>)}</details>)}

    {periods.map(p=><article key={p.id} className="space-y-2 rounded-xl border border-border bg-card p-4">
      <p className="font-semibold">{p.numero}.º {p.tipo.toLowerCase()}{p.offering_id?" · "+(p.offering_name??"Curso por verificar"):" · Calendário comum"}</p>
      <p className="text-muted-foreground">{p.data_inicio} — {p.data_fim}</p>
      {p.scope_invalid&&<p>Este período não corresponde ao calendário oficial do curso. Solicite conciliação à equipa KLASSE.</p>}
      {p.overlap&&<p>Sobreposição de datas.</p>}
      {![0,100].includes(p.scope_weight)&&<p>Peso total do curso: {p.scope_weight}%.</p>}
      <p>Prazo efectivo: <strong>{toLuandaDeadline(p.prazo_efectivo_em??effectiveGradeDeadline(p)).replace("T"," às ")||"Por verificar"}</strong> (Luanda)</p>
      {p.trava_notas_em&&Date.parse(p.trava_notas_em)>Date.parse(effectiveGradeDeadline(p)??"")&&<p className="text-muted-foreground">O prazo configurado é posterior ao limite efectivo actualmente aplicado.</p>}
      {p.invalid_lock&&<p>Prazo de notas anterior ao fim do período.</p>}
      {editable(p)&&<><CalendarDeadlineField value={Object.prototype.hasOwnProperty.call(values,p.id)?values[p.id]:p.trava_notas_em} disabled={busy||conflicted} onChange={v=>setValues(old=>({...old,[p.id]:v}))}/>
        {Object.prototype.hasOwnProperty.call(values,p.id)&&<p>Após ajuste: {toLuandaDeadline(effectiveGradeDeadline({...p,trava_notas_em:values[p.id]})).replace("T"," às ")} (Luanda)</p>}</>}

    </article>)}
    {(calendar.official_structure_invalid||issues.some(p=>!editable(p)))&&<p>Solicite à equipa KLASSE a conciliação dos períodos oficiais assinalados.</p>}
    {invalid.length>0&&<><label className="block space-y-1">Motivo do ajuste<input value={motivo} disabled={busy} onChange={e=>setMotivo(e.target.value)} className="min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20"/></label>
      <button type="button" disabled={!ready||busy} onClick={()=>void save()} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none disabled:opacity-50">{busy?"A guardar…":"Guardar prazos"}</button></>}
    {error&&<p role="alert" className="text-red-600">{error}</p>}
    {conflicted&&<button type="button" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none" onClick={onSaved}>Actualizar pendências</button>}
  </section>;
}
