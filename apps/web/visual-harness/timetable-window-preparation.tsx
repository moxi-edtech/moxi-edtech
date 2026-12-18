import {useMemo,useState} from "react";
import {createRoot} from "react-dom/client";
import {SchedulerBoard,type SchedulerAula} from "@/components/escola/horarios/SchedulerBoard";
import {mapSlots} from "@/hooks/useHorarioData";
import {normalizarJanela,slotPermitidoParaDisciplina,TURNO_OPOSTO,type TurnoId} from "@/lib/horarios/janela-disciplina";

type RawSlot={id:string;turno_id:string;dia_semana:number;ordem:number;inicio:string;fim:string;is_intervalo?:boolean|null};
const DIAS=["Segunda","Terça","Quarta","Quinta","Sexta","Sábado"];
const scenario=new URLSearchParams(location.search).get("scenario")==="sabado"?"sabado":"opposite";
const turno:TurnoId=scenario==="sabado"?"noite":"matinal";
const initial:RawSlot[]=scenario==="sabado"
 ?[{id:"n1",turno_id:"noite",dia_semana:1,ordem:1,inicio:"18:00",fim:"18:45",is_intervalo:false}]
 :[{id:"m1",turno_id:"matinal",dia_semana:1,ordem:1,inicio:"08:00",fim:"08:45",is_intervalo:false}];
function Fixture(){
 const [rawSlots,setRawSlots]=useState<RawSlot[]>(initial);
 const [grid,setGrid]=useState<Record<string,string|null>>({});
 const [prepared,setPrepared]=useState(false);
 const primary=useMemo(()=>mapSlots(rawSlots.filter(s=>s.turno_id===turno)),[rawSlots]);
 const opposite=TURNO_OPOSTO[turno];
 const window=useMemo(()=>scenario==="opposite"&&opposite?mapSlots(rawSlots.filter(s=>s.turno_id===opposite),`janela-${opposite}`):{slots:[],slotLookup:{}},[rawSlots,opposite]);
 const slots=[...primary.slots,...window.slots];
 const slotLookup={...primary.slotLookup,...window.slotLookup};
 const dias=useMemo(()=>DIAS.filter(d=>Object.keys(slotLookup).some(k=>k.startsWith(d+"-"))),[slotLookup]);
 const rawById=new Map(rawSlots.map(s=>[s.id,s]));
 const aula:SchedulerAula={id:"ef",disciplina:"Educação Física",sigla:"EF",professor:"Docente EF",professorId:"t",cor:"bg-klasse-green/10",temposTotal:2,temposAlocados:0,janelaHorario:scenario==="sabado"?"sabado":"turno_oposto"};
 const slotAllowsAula=(key:string,aulaId:string)=>{const raw=rawById.get(slotLookup[key]??"");if(!raw||aulaId!=="ef")return false;return slotPermitidoParaDisciplina(raw,turno,normalizarJanela(aula.janelaHorario));};
 const prepareSubjectTime=(subject:SchedulerAula,dayName:string)=>{
  if(normalizarJanela(subject.janelaHorario)==="turno_da_turma")return null;
  if(scenario==="sabado")return {label:"Preparar tempos de sábado",onClick:()=>{setPrepared(true);setRawSlots(old=>old.some(s=>s.dia_semana===6)?old:[...old,{id:"s1",turno_id:"noite",dia_semana:6,ordem:1,inicio:"08:00",fim:"08:45",is_intervalo:false}]);}};
  const day=Math.max(1,DIAS.indexOf(dayName)+1);
  return {label:"Preparar tempos da tarde",onClick:()=>{setPrepared(true);setRawSlots(old=>old.some(s=>s.turno_id==="tarde")?old:[...old,{id:"t1",turno_id:"tarde",dia_semana:day,ordem:1,inicio:"14:00",fim:"14:45",is_intervalo:false}]);}};
 };
 return <section>
  <p data-testid="scenario">{scenario}</p>
  <p data-testid="prepared">{prepared?"prepared":"not-prepared"}</p>
  <pre data-testid="grid">{JSON.stringify(grid)}</pre>
  {dias.length>0&&<SchedulerBoard externalActions diasSemana={dias} tempos={slots} aulas={[aula]} grid={grid} onGridChange={setGrid} slotLookup={slotLookup} slotAllowsAula={slotAllowsAula} prepareSubjectTime={prepareSubjectTime}/>}
 </section>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
