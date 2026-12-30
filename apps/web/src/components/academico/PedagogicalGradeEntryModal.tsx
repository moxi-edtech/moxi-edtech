"use client";
import {useRef,useState} from "react";
import {flushSync} from "react-dom";
import GradeEntryWorkspace,{type IndividualGradeScope,type ClassGradeScope} from "@/components/academico/GradeEntryWorkspace";
import {ModalShell} from "@/components/ui/ModalShell";

export default function PedagogicalGradeEntryModal({schoolId,individual,classScope,onClose,onRestoreFocus}:{schoolId:string;individual?:IndividualGradeScope;classScope?:ClassGradeScope;onClose:()=>void;onRestoreFocus?:()=>void}){
 const flush=useRef<(()=>Promise<void>)|null>(null),lock=useRef(false),workspace=useRef<HTMLDivElement>(null);
 const [closing,setClosing]=useState(false),[error,setError]=useState("");
 async function close(){
  if(lock.current)return;
  lock.current=true;setClosing(true);setError("");
  try{
   // Escape may be pressed before a note input has blurred: commit the local
   // draft first, then drain/retry the same writer before leaving the grid.
   if(classScope){
    const active=document.activeElement;
    if(active instanceof HTMLElement&&workspace.current?.contains(active))flushSync(()=>active.blur());
    const invalid=workspace.current?.querySelector<HTMLElement>("[aria-invalid='true']");
    if(invalid){invalid.focus();throw new Error("Corrija o valor da nota antes de voltar à pauta.");}
   }
   await flush.current?.();onClose();
  }
  catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar as notas antes de fechar.");}
  finally{lock.current=false;setClosing(false);}
 }
 if(individual&&individual.schoolId!==schoolId)return null;
 return <ModalShell open size="wide" mobileFullscreen title={individual?"Lançar nota individual":classScope?"Lançar notas · "+classScope.turmaLabel:"Lançar nota"} closeLabel={classScope?"Voltar à pauta":undefined} description={classScope?"As notas são guardadas automaticamente. As pendências serão actualizadas ao voltar.":undefined} keyboardAware={Boolean(classScope)} closeDisabled={closing} onClose={()=>void close()} onRestoreFocus={onRestoreFocus}
    footer={error?<p role="alert" className="text-sm text-destructive">{error}</p>:undefined}>
   <div ref={workspace}><GradeEntryWorkspace key={schoolId+":"+(individual?.matriculaId??(classScope?JSON.stringify(classScope):"turmas"))} schoolId={schoolId} individual={individual} classScope={classScope} embedded beforeCloseRef={flush}/></div>
 </ModalShell>;
}
