"use client";
import {useRef,useState} from "react";
import GradeEntryWorkspace,{type IndividualGradeScope} from "@/components/academico/GradeEntryWorkspace";
import {ModalShell} from "@/components/ui/ModalShell";

export default function PedagogicalGradeEntryModal({schoolId,individual,onClose,onRestoreFocus}:{schoolId:string;individual?:IndividualGradeScope;onClose:()=>void;onRestoreFocus?:()=>void}){
 const flush=useRef<(()=>Promise<void>)|null>(null),lock=useRef(false);
 const [closing,setClosing]=useState(false),[error,setError]=useState("");
 async function close(){
  if(lock.current)return;
  lock.current=true;setClosing(true);setError("");
  try{await flush.current?.();onClose();}
  catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar as notas antes de fechar.");}
  finally{lock.current=false;setClosing(false);}
 }
 if(individual&&individual.schoolId!==schoolId)return null;
 return <ModalShell open size="wide" mobileFullscreen title={individual?"Lançar nota individual":"Lançar nota"} closeDisabled={closing} onClose={()=>void close()} onRestoreFocus={onRestoreFocus}
    footer={error?<p role="alert" className="text-sm text-destructive">{error}</p>:undefined}>
   <GradeEntryWorkspace key={schoolId+":"+(individual?.matriculaId??"turmas")} schoolId={schoolId} individual={individual} embedded beforeCloseRef={flush}/>
 </ModalShell>;
}
