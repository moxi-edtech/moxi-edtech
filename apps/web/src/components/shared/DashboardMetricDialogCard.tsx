"use client";
import {useState} from "react";
import Link from "next/link";
import type {LucideIcon} from "lucide-react";
import {OperationalMetricCard} from "./OperationalMetricCard";
import {PortalSheet} from "@/components/portal/ui/PortalSheet";

export type DashboardMetricDialogProps={label:string;value:number|null|undefined;icon:LucideIcon;description?:string;href?:string;scopeLabel?:string};

/** Shared interaction; the caller supplies an already-authorized projection. */
export function DashboardMetricDialogCard({label,value,icon,description,href,scopeLabel="Visão geral da escola"}:DashboardMetricDialogProps){
 const [open,setOpen]=useState(false);
 const available=typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
 return <>
  <OperationalMetricCard label={label} value={available?value:null} icon={icon} description={description} onClick={event=>{event.currentTarget.focus({preventScroll:true});setOpen(true);}} dialogOpen={open}/>
  <PortalSheet open={open} onClose={()=>setOpen(false)} title={label} description={scopeLabel} size="compact">
   <p className="text-3xl font-semibold tabular-nums text-primary">{available?value.toLocaleString("pt-AO"):"—"}</p>
   <p className="text-sm text-muted-foreground">{available?(description??"Total apresentado no painel da escola."):"Dados indisponíveis. Actualize o painel para tentar novamente."}</p>
   {href&&<Link href={href} className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 text-sm font-semibold text-primary">Abrir listagem de {label.toLowerCase()}</Link>}
  </PortalSheet>
 </>;
}
