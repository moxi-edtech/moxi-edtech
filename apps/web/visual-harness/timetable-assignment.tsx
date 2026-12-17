import {useState} from "react";
import {createRoot} from "react-dom/client";
import {SchedulerBoard,type SchedulerAula} from "@/components/escola/horarios/SchedulerBoard";
import {TeacherAssignmentQuickPicker} from "@/components/professores/TeacherAssignmentQuickPicker";
import {ModalShell} from "@/components/ui/ModalShell";
import "./fixture.css";
import "../src/app/globals.css";

const names=["Física","Introdução à Profissão, Ética e Deontologia","Anatomia e Fisiologia Humana","Formação de Atitudes Integradoras","Informática","Química","Educação Física","Microbiologia","Saúde Comunitária"];
const disciplines:SchedulerAula[]=names.map((disciplina,i)=>({id:"d"+i,cursoMatrizId:"m"+i,disciplina,sigla:"D"+i,professor:i===1?"Docente actual":"",professorId:i===1?"existing":null,cor:"bg-violet-500/15 border-violet-500/50",temposTotal:4,temposAlocados:0}));
const days=["Segunda","Terça","Quarta","Quinta","Sexta"];
const tempos=[{id:"t1",labelDefault:"07:30 - 08:15",tipo:"aula" as const},{id:"t2",labelDefault:"08:15 - 09:00",tipo:"aula" as const}];
const slotLookup=Object.fromEntries(days.flatMap((day)=>tempos.map(t=>[day+"-"+t.id,day+"-"+t.id])));
function Fixture(){
 const [selected,setSelected]=useState<{aula:SchedulerAula;slotKey:string}|null>(null);
 const [open,setOpen]=useState(true);
 return <ModalShell open={open} title="Quadro de horários" size="wide" mobileFullscreen onClose={()=>{if(!selected)setOpen(false);}}>
  <SchedulerBoard externalActions diasSemana={days} tempos={tempos} aulas={disciplines} grid={{"Segunda-t1":"d0","Terça-t1":"d1"}} slotLookup={slotLookup}
    canAssignTeacher canReplaceTeacher onRequestProfessor={(aula,slotKey)=>setSelected({aula,slotKey})} teacherPicker={selected?{slotKey:selected.slotKey,content:
    <TeacherAssignmentQuickPicker schoolId="school" yearId="year" turmaId="class" matrixId={selected.aula.cursoMatrizId??undefined} canAssign canReplace onClose={()=>setSelected(null)} onSaved={()=>setSelected(null)}/>
  }:null}/>
 </ModalShell>;
}
if(new URLSearchParams(location.search).get("theme")==="dark")document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")!).render(<Fixture/>);
