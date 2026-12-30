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
 const columns=(["MAC","NPP","NPT","MT"] as const).filter(code=>result.status==="available" && result.disciplinas.some(d=>d.componentes.some(c=>c.codigo===code)));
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
       <div className="mt-5">
         {result.disciplinas.length===0?<p className="rounded-lg bg-muted p-3 text-sm text-foreground">Ainda não há notas nesta pauta.</p>:
          <table className="w-full table-fixed border-collapse text-left text-sm text-foreground" aria-label="Notas por disciplina">
            <colgroup><col/>{columns.map(code=><col key={code} className="w-9 sm:w-14"/>)}</colgroup>
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th scope="col" className="py-2 pr-1 font-medium">Disciplina</th>
                {columns.map(code=><th key={code} scope="col" className={`py-2 text-center font-medium ${code==="MT"?"bg-klasse-green-50 text-klasse-green-700":""}`}>{code}</th>)}
              </tr>
            </thead>
            <tbody>
              {result.disciplinas.map((disciplina,index)=><tr key={index} className="border-b border-border">
                <th scope="row" className="break-words py-3 pr-1 text-[13px] font-medium">{disciplina.nome}</th>
                {columns.map(code=>{
                  const valor=disciplina.componentes.find(c=>c.codigo===code)?.valor;
                  return <td key={code} className={`py-3 text-center tabular-nums ${code==="MT"?"bg-klasse-green-50 font-semibold text-klasse-green-700":""}`}>{valor==null?"—":valor==="IS"?<abbr title="Isento" className="no-underline">IS</abbr>:String(valor)}</td>;
                })}
              </tr>)}
            </tbody>
          </table>}
       </div>
       :<p role="status" className="mt-5 rounded-lg bg-muted p-4 text-sm text-foreground">{messages[result.status]}</p>}
     {backHref?<a className="mt-5 inline-block text-sm font-medium text-klasse-green-500 dark:text-klasse-green-300 underline" href={backHref}>Verificar pauta</a>:null}
   </section>
 </main>;
}
