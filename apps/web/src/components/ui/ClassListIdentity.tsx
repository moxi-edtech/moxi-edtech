import Link from "next/link";

/** Shared class identity, without a dependency on administrative data or actions. */
export default function ClassListIdentity({name,year,draft=false,href}:{name:string;year?:number|string|null;draft?:boolean;href?:string}) {
  return <div className="flex items-center gap-3.5">
    <div aria-hidden="true" className={`w-9 h-9 rounded-xl flex items-center justify-center text-xs font-bold border flex-shrink-0 shadow-xs ${draft?"bg-amber-100 text-amber-700 border-amber-200":"bg-muted text-muted-foreground border-border"}`}>{name.substring(0,2).toUpperCase()}</div>
    <div className="min-w-0 flex-1">
      {href?<Link href={href} title={name} className="font-bold text-sm text-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:underline decoration-klasse-green/30 underline-offset-4 transition-colors block whitespace-normal [overflow-wrap:anywhere]">{name}</Link>:<span className="font-bold text-sm text-foreground block whitespace-normal [overflow-wrap:anywhere]">{name}</span>}
      <div className="flex items-center gap-2 mt-1"><span className="text-[10px] font-mono text-muted-foreground bg-muted/90 px-1.5 py-0.5 rounded">{year||"—"}</span>{draft&&<span className="text-[10px] font-bold text-amber-600">RASCUNHO</span>}</div>
    </div>
  </div>;
}
