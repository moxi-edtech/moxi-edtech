export type BreakSlot = { id:string; turno_id:string; dia_semana:number; ordem:number; inicio:string; fim:string; is_intervalo?:boolean|null };

function minutes(value:string):number {
  if(!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(value))return NaN;
  const [h,m]=value.split(":").map(Number);
  return h*60+m;
}
function time(value:number) {
  return String(Math.floor(value/60)).padStart(2,"0")+":"+String(value%60).padStart(2,"0");
}

/** Move only the break; preserve lesson IDs, sequence, durations and gaps between positions. */
export function moveTimetableBreak<T extends BreakSlot>(slots:readonly T[],breakId:string,afterId:string|null):T[]|null {
  const pause=slots.find(s=>s.id===breakId&&s.is_intervalo);
  if(!pause)return null;
  const day=slots.filter(s=>s.turno_id===pause.turno_id&&s.dia_semana===pause.dia_semana).sort((a,b)=>a.ordem-b.ordem);
  if(day.length<2||new Set(day.map(s=>s.ordem)).size!==day.length)return null;
  const rest=day.filter(s=>s.id!==breakId);
  const anchor=afterId===null?-1:rest.findIndex(s=>s.id===afterId&&!s.is_intervalo);
  if(afterId!==null&&anchor<0)return null;
  const starts=day.map(s=>minutes(s.inicio));
  const ends=day.map(s=>minutes(s.fim));
  if(day.some((_,i)=>!Number.isFinite(starts[i])||!Number.isFinite(ends[i])||starts[i]>=ends[i]||(i>0&&starts[i]<ends[i-1])))return null;
  const durations=new Map(day.map((s,i)=>[s.id,ends[i]-starts[i]]));
  const reordered=[...rest.slice(0,anchor+1),pause,...rest.slice(anchor+1)];
  if(reordered.every((s,i)=>s.id===day[i].id))return [...slots];
  let start=starts[0];
  const updated=new Map<string,T>();
  for(const [i,slot] of reordered.entries()){
    const end=start+durations.get(slot.id)!;
    if(end>=1440)return null;
    updated.set(slot.id,{...slot,ordem:day[i].ordem,inicio:time(start),fim:time(end)});
    start=end+(i+1<day.length?starts[i+1]-ends[i]:0);
  }
  return slots.map(slot=>updated.get(slot.id)??slot);
}
