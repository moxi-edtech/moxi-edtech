import "./fixture.css";
import "../src/app/globals.css";
import {useState} from "react";
import {createRoot} from "react-dom/client";
import {SchedulerBoard,type SchedulerAula} from "@/components/escola/horarios/SchedulerBoard";

// Semana completa, dados sintéticos, com as mesmas acções que o editor real liga ao quadro.
const dias=["Segunda","Terça","Quarta","Quinta","Sexta"];
const horas=["07:30 - 08:15","08:15 - 09:00","09:15 - 10:00","10:00 - 10:45","10:45 - 11:30","11:30 - 12:15"];
const horaDiferente=new URLSearchParams(location.search).has("hora-diferente");
// tarde: Educação Física só cabe no turno oposto, e o professor já lá dá aula na Terça às 13:00.
const tarde=new URLSearchParams(location.search).has("tarde");
if(tarde)horas.push("13:00 - 13:45","13:45 - 14:30");
const tempos=horas.map((labelDefault,i)=>({id:`tempo-${i+1}`,labelDefault,tipo:"aula" as const,...(i>5?{seccao:"Tarde"}:{}),...(horaDiferente&&i===0?{labelDefault:"Tempo 1",horariosPorDia:Object.fromEntries(dias.map(dia=>[dia,dia==="Quarta"?"08:00–08:45":"07:30–08:15"]))}:{})}));
const nomes=["Língua Portuguesa","Matemática","Informática de Gestão","Contabilidade Financeira","Educação Física","Empreendedorismo"];
const aulas:SchedulerAula[]=nomes.map((disciplina,i)=>({id:`d${i}`,cursoMatrizId:`m${i}`,disciplina,sigla:disciplina.slice(0,3).toUpperCase(),professor:i===5?"":`Docente Exemplo ${i+1}`,professorId:i===5?null:`p${i}`,cor:"",temposTotal:5,temposAlocados:0}));
const keys=dias.flatMap(d=>tempos.map(t=>`${d}-${t.id}`));
const slotLookup=Object.fromEntries(keys.map(k=>[k,`slot-${k}`]));
const inicial=Object.fromEntries(keys.map((k,i)=>[k,k==="Sexta-tempo-6"?null:`d${(i+Math.floor(i/6))%6}`]));

const vazio=new URLSearchParams(location.search).has("vazio");
const choque=new URLSearchParams(location.search).has("choque");
const ocupacao=new URLSearchParams(location.search).has("ocupacao");
const joint=!new URLSearchParams(location.search).has("sem-conjunta");

// d0: outra turma, outra disciplina. d1: mesma disciplina na 11.ª B, pode ser uma só aula.
// Nomes como a escola os vê, para o quadro ser provado com o comprimento real.
const turmaA="Ciências Económico-Jurídicas — 11ª Classe — Turma A (Manhã)",turmaB="Ciências Humanas — 11ª Classe — Turma C (Manhã)";
const teacherBusy=ocupacao?{"Segunda-tempo-1":{d0:{label:turmaA,short:"11ª Turma A"},d1:{label:turmaB,join:{turmaId:"b",professorId:"p1",roomId:null}}},"Terça-tempo-1":{d0:{label:turmaA,short:"11ª Turma A"}},...(tarde?{"Terça-tempo-7":{d4:{label:turmaA,short:"11ª Turma A"}}}:{})}:undefined;

function Fixture(){
 const [linked,setLinked]=useState<Record<string,string[]>>({});
 const [history,setHistory]=useState<Record<string,string|null>[]>([tarde?{"Terça-tempo-7":"d4"}:choque?{...(new URLSearchParams(location.search).has("cheio")?Object.fromEntries(keys.map(k=>[k,"d2"])):{}),"Terça-tempo-1":"d0","Terça-tempo-2":"d1"}:vazio?{}:inicial]);
 const [log,setLog]=useState("");
 const grid=history[history.length-1];
 return <div className="bg-background p-4"><p hidden data-testid="grid">{JSON.stringify(grid)}</p><p hidden data-testid="log">{log}</p>
  <SchedulerBoard externalActions diasSemana={dias} tempos={tempos} aulas={aulas} slotLookup={slotLookup}
   grid={grid} onGridChange={next=>setHistory(h=>[...h,next])}
   slotAllowsAula={tarde?(key,id)=>(id==="d4")===/-[78]$/.test(key):undefined}
   canUndo={history.length>1} onUndo={()=>setHistory(h=>h.length>1?h.slice(0,-1):h)}
   conflictSlots={vazio?{}:{"Terça-tempo-2":true}} conflictReasons={vazio?{}:{"Terça-tempo-2":["Docente ocupado na 11.ª A neste tempo"]}}
   jointPrimaryLabel="12.ª A" jointLinks={ocupacao?linked:joint?{"Quarta-tempo-1":["12.ª B"]}:{}}
   teacherBusy={teacherBusy} onPlaceJoint={ocupacao?(key,id)=>{setHistory(h=>[...h,{...h[h.length-1],[key]:id}]);setLinked({[key]:[turmaB]});}:undefined}
   jointActions={joint?{"Quarta-tempo-1":[{label:"Juntar com outra turma",mode:"join"},{label:"Separar",mode:"separate"}]}:{}} onJointAction={(key,mode)=>setLog(`joint:${mode}:${key}`)}
   canReplaceProfessor onRequestProfessor={(aula,key)=>setLog(`professor:${aula.id}:${key}`)}
   onEditTime={key=>setLog("time:"+key)}/>
 </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
