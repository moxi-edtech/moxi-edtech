"use client";
import {useRef,useState} from "react";
import {Activity,ChevronRight} from "lucide-react";
import {ModalShell} from "@/components/ui/ModalShell";
import AulasOperacionaisPanel from "./AulasOperacionaisPanel";

export default function DailyExecutionCard({escolaId}:{escolaId:string}) {
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} type="button" onClick={()=>setOpen(true)} aria-haspopup="dialog" aria-expanded={open} className="flex w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-left hover:border-klasse-gold/50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-klasse-green"><Activity size={20} aria-hidden="true"/></span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Acompanhamento diário</span><span className="block text-xs text-muted-foreground">Horário, execução lectiva e chamadas</span></span>
      <ChevronRight size={16} className="text-muted-foreground" aria-hidden="true"/>
    </button>
    <ModalShell open={open} onClose={()=>setOpen(false)} onRestoreFocus={()=>trigger.current?.focus()} title="Acompanhamento diário" description="Horário publicado, execução e registos de frequência" size="wide">
      {open&&<AulasOperacionaisPanel escolaId={escolaId}/>}
    </ModalShell>
  </>;
}
