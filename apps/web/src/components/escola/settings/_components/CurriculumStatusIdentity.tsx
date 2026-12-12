import {AlertCircle,CheckCircle2} from "lucide-react";

/** Pure presentation shared by institutional and general curriculum views. */
export default function CurriculumStatusIdentity({name,status,detail}:{name:string;status:string;detail:string}){
 const published=status==="published";
 return <div className="flex min-w-0 items-start gap-3">
  <div className={"mt-1 rounded-full p-1.5 "+(published?"bg-emerald-100 text-emerald-600":"bg-amber-100 text-amber-600")}>
   {published?<CheckCircle2 className="h-4 w-4"/>:<AlertCircle className="h-4 w-4"/>}
  </div>
  <div className="min-w-0"><h4 className="font-bold text-foreground break-words">{name}</h4>
   <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
    <span className={"font-medium "+(published?"text-emerald-700":"text-amber-700")}>{published?"Currículo actualizado":status==="draft"?"Alterações por aplicar":"Por configurar"}</span>
    <span aria-hidden="true">•</span><span>{detail}</span>
   </div>
  </div>
 </div>;
}
