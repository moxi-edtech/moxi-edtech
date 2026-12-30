import type { StudentPautaResult } from "@/lib/pedagogico/pauta-aluno-snapshot";
import type { PublicPautaSummary } from "@/lib/pedagogico/pauta-validation";

const messages:Record<Exclude<StudentPautaResult["status"],"available">,string>={
  denied:"Entra com a tua conta de aluno.",
  unknown:"Não foi possível confirmar a tua inclusão nesta pauta. Contacta a secretaria.",
  absent:"Não constas nesta pauta.",
  unavailable:"Notas indisponíveis neste momento.",
};

export default function StudentPautaCard({result,pauta,backHref}:{
  result:StudentPautaResult;pauta:PublicPautaSummary|null;backHref:string|null;
}) {
 return <main className="min-h-screen bg-background p-3 sm:p-5">
   <section className="mx-auto w-full min-w-0 max-w-lg break-words rounded-xl border border-border bg-card p-4 sm:p-6">
     <p className="text-sm font-bold tracking-wide text-klasse-green-500 dark:text-klasse-green-300">KLASSE</p>
     <h1 className="mt-2 text-2xl font-semibold text-foreground">As minhas notas</h1>
     {pauta?<div className="mt-3 space-y-1 text-sm text-muted-foreground">
       <p className="font-medium text-foreground">{pauta.escola}</p>
       <p>{pauta.turma} (nome actual) · {pauta.ano} · {pauta.trimestre}.º trimestre</p>
       <p>Pauta de {new Date(pauta.emitido_em).toLocaleDateString("pt-PT",{timeZone:"Africa/Luanda"})}.</p>
     </div>:null}
     {result.status==="available"?
       <div className="mt-5 space-y-3">
         {result.disciplinas.length===0?<p className="rounded-lg bg-muted p-3 text-sm text-foreground">Ainda não há notas nesta pauta.</p>:result.disciplinas.map((disciplina,index)=>
          <article key={index} className="min-w-0 rounded-lg border border-border p-3">
            <h2 className="text-base font-medium text-foreground">{disciplina.nome}</h2>
            <dl className="mt-3 grid grid-cols-2 gap-2">
             {disciplina.componentes.map(c=><div key={c.codigo} className={`min-w-0 rounded-md px-2 py-2 ${c.codigo==="MT"?"bg-klasse-green-50 text-klasse-green-700":"bg-muted text-foreground"}`}>
               <dt className={c.codigo==="MT"?"text-xs font-medium text-klasse-green-700":"text-xs text-muted-foreground"}>{c.codigo}</dt>
               <dd className="mt-1 text-lg font-semibold">{c.valor===null?"—":c.valor==="IS"?"Isento":String(c.valor)}</dd>
             </div>)}
            </dl>
          </article>
         )}
       </div>
       :<p role="status" className="mt-5 rounded-lg bg-muted p-4 text-sm text-foreground">{messages[result.status]}</p>}
     {backHref?<a className="mt-5 inline-block text-sm font-medium text-klasse-green-500 dark:text-klasse-green-300 underline" href={backHref}>Verificar pauta</a>:null}
   </section>
 </main>;
}
