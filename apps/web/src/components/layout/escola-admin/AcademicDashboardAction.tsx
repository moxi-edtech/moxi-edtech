"use client";
import {useRef,useState,type ReactNode} from "react";
import AcaoRapidaCard from "@/components/shared/AcaoRapidaCard";
import dynamic from "next/dynamic";
const ProvasModal=dynamic(()=>import("@/components/provas/ProvasModal"),{ssr:false});
export default function AcademicDashboardAction({label,description,href,action,children}:{label:string;description:string;href:string;action?:{kind:"provas";schoolId:string};children:ReactNode}){
 const [open,setOpen]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null);
 return action?<><AcaoRapidaCard dashboardCompact icon={children} label={label} sublabel={description} buttonRef={trigger} dialogOpen={open} onClick={()=>setOpen(true)}/>{open&&<ProvasModal escolaId={action.schoolId} onClose={()=>{setOpen(false);requestAnimationFrame(()=>trigger.current?.focus());}}/>}</>:<AcaoRapidaCard dashboardCompact icon={children} label={label} sublabel={description} href={href}/>;
}
