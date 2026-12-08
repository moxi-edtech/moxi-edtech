"use client";
import { useRef,useState } from "react";
import { CalendarDeadlineField } from "./CalendarDeadlineField";
import { saveCalendarDeadlines } from "@/lib/academico/calendar-deadline-client";
import type { SetupResolutionSnapshot } from "@/lib/setupStateContract";

export default function PendingCalendarResolution({ escolaId,snapshot,onSaved }: {escolaId:string;snapshot?:SetupResolutionSnapshot;onSaved:()=>void}) {
  const [values,setValues]=useState<Record<string,string|null>>({});
  const [motivo,setMotivo]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const saving=useRef(false);
  const calendar=snapshot?.calendar;
  if (!snapshot) return <p role="alert" className="text-sm">Não foi possível confirmar o calendário. Actualize o estado da escola.</p>;
  if (!snapshot.active || !snapshot.session_id || !calendar || !calendar.periods.length)
    return <p className="rounded-xl border border-border p-4 text-sm">O calendário oficial precisa de ser preparado ou conciliado pela equipa KLASSE.</p>;
  const periods=calendar.periods;
  const issues=periods.filter(p=>p.invalid_lock||p.overlap||![0,100].includes(p.scope_weight));
  // Existing canonical writer supports the common school calendar, not offering overrides.
  const editable=periods.every(p=>p.offering_id===null && !p.overlap && [0,100].includes(p.scope_weight));
  const invalid=issues.filter(p=>p.invalid_lock);
  const ready=editable&&invalid.length>0&&invalid.every(p=>Object.prototype.hasOwnProperty.call(values,p.id)&&(!values[p.id]||new Intl.DateTimeFormat("sv-SE",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(values[p.id]!))>=p.data_fim))&&motivo.trim().length>=5;
  async function save(){
    if(!ready||saving.current||!calendar||!snapshot?.session_id)return;
    saving.current=true;setBusy(true);setError("");
    try{
      await saveCalendarDeadlines(escolaId,{id:snapshot.session_id,data_inicio:calendar.data_inicio,data_fim:calendar.data_fim},
        periods.map(p=>({id:p.id,ano_letivo_id:p.ano_letivo_id,tipo:p.tipo,numero:p.numero,data_inicio:p.data_inicio,data_fim:p.data_fim,peso:p.peso,trava_notas_em:values[p.id]})),motivo);
      onSaved();
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}
    finally{saving.current=false;setBusy(false);}
  }
  return <section className="space-y-3 text-sm">
    {issues.map(p=><article key={p.id} className="space-y-2 rounded-xl border border-border bg-card p-4">
      <p className="font-semibold">{p.numero}.º {p.tipo.toLowerCase()}{p.offering_id?" · Calendário da oferta":""}</p>
      <p className="text-muted-foreground">{p.data_inicio} — {p.data_fim}</p>
      {p.overlap&&<p>Sobreposição de datas.</p>}
      {![0,100].includes(p.scope_weight)&&<p>Peso total da oferta: {p.scope_weight}%.</p>}
      {p.invalid_lock&&<><p>Prazo de notas anterior ao fim do período.</p>{editable&&<CalendarDeadlineField value={Object.prototype.hasOwnProperty.call(values,p.id)?values[p.id]:p.trava_notas_em} disabled={busy} onChange={v=>setValues(old=>({...old,[p.id]:v}))}/>}</>}
    </article>)}
    {!editable?<p>Solicite à equipa KLASSE a conciliação destes períodos oficiais.</p>:invalid.length>0&&<><label className="block space-y-1">Motivo do ajuste<input value={motivo} disabled={busy} onChange={e=>setMotivo(e.target.value)} className="w-full rounded-xl border border-border bg-card px-3 py-2"/></label>
      <button type="button" disabled={!ready||busy} onClick={()=>void save()} className="rounded-xl bg-klasse-gold px-4 py-2 font-semibold text-klasse-gold-900 disabled:opacity-50">{busy?"A guardar…":"Guardar prazos"}</button></>}
    {error&&<p role="alert" className="text-red-600">{error}</p>}
  </section>;
}
