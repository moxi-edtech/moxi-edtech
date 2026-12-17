"use client";
import { useEffect,useState } from "react";
import { ExternalLink,FileText } from "lucide-react";
type Proof={id:string;estado:string;enviado_em:string|null;confirmado_em:string|null;disponivel:boolean};
const date=new Intl.DateTimeFormat("pt-AO",{timeZone:"Africa/Luanda",dateStyle:"short",timeStyle:"short"});
export function StudentProofHistory(props:{studentId:string|null;kind:"monthly"|"service";obligationId:string}) {
 const key=JSON.stringify([props.studentId,props.kind,props.obligationId]);
 return <ProofScope key={key} {...props}/>;
}
function ProofScope({studentId,kind,obligationId}:{studentId:string|null;kind:"monthly"|"service";obligationId:string}) {
 const [open,setOpen]=useState(false);
 const [page,setPage]=useState(1);
 const [revision,setRevision]=useState(0);
 const [result,setResult]=useState<{proofs:Proof[];total:number}|null>(null);
 const [error,setError]=useState(false);
 const params=new URLSearchParams({kind,obligationId});
 if(studentId)params.set("studentId",studentId);
 const base="/api/aluno/financeiro/comprovativos?"+params;
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();setResult(null);setError(false);
  void fetch(base+"&page="+page,{cache:"no-store",signal:controller.signal}).then(async res=>{const json=await res.json();if(!res.ok||!json.ok)throw Error();if(!controller.signal.aborted)setResult(json);}).catch(()=>{if(!controller.signal.aborted)setError(true);});
  return()=>controller.abort();
 },[open,base,page,revision]);
 return <section className="rounded-xl border border-border bg-card">
 <button type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)} className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-sm font-semibold text-foreground"><span className="inline-flex items-center gap-2"><FileText aria-hidden className="h-4 w-4"/>Comprovativos enviados</span><span className="text-xs text-muted-foreground">{open?"Fechar":"Consultar"}</span></button>
 {open&&<div className="space-y-2 border-t border-border p-3">
 {error?<div role="alert" className="text-sm text-muted-foreground">Não foi possível carregar os comprovativos. <button type="button" onClick={()=>setRevision(v=>v+1)} className="min-h-11 font-semibold text-primary underline">Tentar novamente</button></div>:!result?<p role="status" className="text-xs text-muted-foreground">A carregar…</p>:result.proofs.length===0?<p className="text-sm text-muted-foreground">Nenhum comprovativo registado.</p>:<ul className="divide-y divide-border">{result.proofs.map(proof=><li key={proof.id} className="space-y-1 py-2 text-sm"><p className="font-semibold">{proof.estado}</p>{proof.enviado_em&&<p className="text-xs text-muted-foreground">Enviado em {date.format(new Date(proof.enviado_em))}</p>}{proof.confirmado_em&&<p className="text-xs text-muted-foreground">Confirmado em {date.format(new Date(proof.confirmado_em))}</p>}{proof.disponivel?<a href={base+"&pagamentoId="+encodeURIComponent(proof.id)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline"><ExternalLink aria-hidden className="h-4 w-4"/>Abrir comprovativo</a>:<p className="text-xs text-muted-foreground">Ficheiro não disponível para consulta.</p>}</li>)}</ul>}
 {result&&result.total>10&&<div className="flex justify-between gap-2 text-xs"><button type="button" disabled={page===1} onClick={()=>setPage(v=>v-1)} className="min-h-11 rounded-xl border border-border px-2 disabled:opacity-50">Anterior</button><button type="button" disabled={page*10>=result.total} onClick={()=>setPage(v=>v+1)} className="min-h-11 rounded-xl border border-border px-2 disabled:opacity-50">Seguinte</button></div>}
 </div>}
 </section>;
}
