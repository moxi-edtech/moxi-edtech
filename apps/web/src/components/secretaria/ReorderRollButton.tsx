"use client";

import { useRef, useState } from "react";
import { z } from "zod";
import { ModalShell } from "@/components/ui/ModalShell";

const previewSchema=z.object({
  ok:z.literal(true),revision:z.string().regex(/^[0-9a-f]{32}$/),changed:z.number().int().nonnegative(),
  items:z.array(z.object({matricula_id:z.string().uuid(),nome:z.string().nullable(),
    anterior:z.number().int().nullable(),novo:z.number().int().positive()})).max(200),
});
type Preview=z.infer<typeof previewSchema>;

export function ReorderRollButton({ turmaId,onSaved }:{ turmaId:string;onSaved:()=>void }) {
  const [open,setOpen]=useState(false);
  const [pending,setPending]=useState(false);
  const [preview,setPreview]=useState<Preview|null>(null);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const locked=useRef(false);
  const url=`/api/secretaria/turmas/${encodeURIComponent(turmaId)}/chamada`;
  async function load() {
    if(locked.current)return;
    locked.current=true;setError("");setMessage("");setPreview(null);setOpen(true);setPending(true);
    try {
      const res=await fetch(url,{cache:"no-store"});
      const body=await res.json();
      const data=previewSchema.safeParse(body);
      if(!res.ok||!data.success)throw new Error(body?.error||"Não foi possível consultar a chamada.");
      setPreview(data.data);
    }catch(err){setError(err instanceof Error?err.message:"Não foi possível consultar a chamada.");}
    finally{locked.current=false;setPending(false);}
  }
  async function apply() {
    if(locked.current||!preview?.changed)return;
    locked.current=true;setError("");setPending(true);
    try{
      const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({revision:preview.revision})});
      const body=await res.json().catch(()=>null);
      if(!res.ok||body?.ok!==true||body.changed!==preview.changed)throw new Error(body?.error||"Não foi possível confirmar a gravação.");
      setMessage(`Chamada reordenada. ${body.changed} ${body.changed===1?"número actualizado":"números actualizados"}.`);
      setOpen(false);onSaved();
    }catch(err){setError(err instanceof Error?err.message:"Não foi possível guardar a chamada.");setPreview(null);}
    finally{locked.current=false;setPending(false);}
  }
  return <>
    <button type="button" className="min-h-10 rounded-xl border border-border bg-card px-3 text-sm font-semibold" onClick={()=>void load()}>Reordenar chamada</button>
    {message&&<span role="status" className="text-sm text-muted-foreground">{message}</span>}
    <ModalShell open={open} title="Reordenar chamada de A a Z" closeDisabled={pending} onClose={()=>setOpen(false)}>
      <div className="space-y-3">
        {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
        {pending&&!preview&&<p role="status">A consultar a turma…</p>}
        {preview&&<>
          <p className="text-sm">{preview.items.length} alunos · {preview.changed} números a alterar. As notas não mudam.</p>
          <div className="max-h-[45vh] overflow-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-muted"><tr><th className="p-2">Aluno</th><th className="p-2">Actual</th><th className="p-2">Novo</th></tr></thead>
              <tbody>{preview.items.map(item=><tr key={item.matricula_id} className="border-t border-border"><td className="p-2">{item.nome??"Sem nome"}</td><td className="p-2">{item.anterior??"—"}</td><td className="p-2">{item.novo}</td></tr>)}</tbody>
            </table>
          </div>
          {!preview.changed&&<p role="status" className="text-sm">A chamada já está em ordem alfabética.</p>}
        </>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="min-h-11 rounded-xl px-3" disabled={pending} onClick={()=>setOpen(false)}>Fechar</button>
          {error&&<button type="button" className="min-h-11 rounded-xl border border-border px-3" disabled={pending} onClick={()=>void load()}>Actualizar prévia</button>}
          {Boolean(preview?.changed)&&<button type="button" className="klasse-portal-cta min-h-11 rounded-xl px-3" disabled={pending} onClick={()=>void apply()}>{pending?"A guardar…":"Confirmar nova ordem"}</button>}
        </div>
      </div>
    </ModalShell>
  </>;
}
