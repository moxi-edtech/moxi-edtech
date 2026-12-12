"use client";
import {useRef,useState,type ReactNode} from "react";
import Link from "next/link";
import {ChevronRight} from "lucide-react";
import dynamic from "next/dynamic";
const ProvasModal=dynamic(()=>import("@/components/provas/ProvasModal"),{ssr:false});
export default function AcademicDashboardAction({label,description,href,action,children}:{label:string;description:string;href:string;action?:{kind:"provas";schoolId:string};children:ReactNode}){
 const [open,setOpen]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null);
 const className="group flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-3 text-left shadow-sm transition hover:border-klasse-gold/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold/50";
 const body=<>{children}<span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground">{label}</span><span className="mt-0.5 block break-words text-xs text-muted-foreground">{description}</span></span><ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-klasse-gold" aria-hidden="true"/></>;
 return action?<><button ref={trigger} type="button" className={className} aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(true)}>{body}</button>{open&&<ProvasModal escolaId={action.schoolId} onClose={()=>{setOpen(false);requestAnimationFrame(()=>trigger.current?.focus());}}/>}</>:<Link href={href} className={className}>{body}</Link>;
}
