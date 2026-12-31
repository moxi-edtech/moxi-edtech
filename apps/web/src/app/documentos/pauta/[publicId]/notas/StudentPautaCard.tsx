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
 return <main className="min-h-screen bg-muted/40 p-3 sm:p-5">
   <section className="mx-auto w-full min-w-0 max-w-lg break-words rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6">
     <p className="text-sm font-bold tracking-wide text-klasse-green-500 dark:text-klasse-green-300">KLASSE</p>
     <h1 className="mt-2 text-2xl font-bold tracking-tight text-klasse-green-700 dark:text-klasse-green-300">As minhas notas</h1>
     {pauta?<div className="mt-3 space-y-1 text-sm text-muted-foreground">
       <p className="font-medium text-foreground">{pauta.escola}</p>
       <p>{pauta.turma} (nome actual)</p>
       <p className="inline-flex rounded-full bg-klasse-green-50 px-2.5 py-1 text-xs font-medium text-klasse-green-700">{pauta.trimestre}.º trimestre · {pauta.ano}</p>
       <p>Pauta de {new Date(pauta.emitido_em).toLocaleDateString("pt-PT",{timeZone:"Africa/Luanda"})}.</p>
       {pauta.estado==="parcial"?<p className="font-medium text-klasse-gold-800 dark:text-klasse-gold-300">Pauta com pendências</p>:null}
     </div>:null}
     {result.status==="available"?
       <div className="mt-5">
         {result.disciplinas.length===0?<p className="rounded-lg bg-muted p-3 text-sm text-foreground">Ainda não há notas nesta pauta.</p>:
          <table className="w-full table-fixed border-separate [border-spacing:0_5px] text-left text-sm text-foreground" aria-label="Notas por disciplina">
            <colgroup><col/>{columns.map(code=><col key={code} className="w-9 sm:w-14"/>)}</colgroup>
            <thead>
              <tr className="text-[11px] text-muted-foreground">
                <th scope="col" className="px-2 py-1 font-semibold">Disciplina</th>
                {columns.map(code=><th key={code} scope="col" className={`py-1 text-center font-semibold ${code==="MT"?"text-klasse-green-700 dark:text-klasse-green-300":""}`}>{code}</th>)}
              </tr>
            </thead>
            <tbody>
              {result.disciplinas.map((disciplina,index)=><tr key={index} className="group">
                <th scope="row" className="rounded-l-lg bg-muted/70 py-2.5 pl-2 pr-1 break-words text-[13px] font-semibold text-foreground">{disciplina.nome}</th>
                {columns.map(code=>{
                  const valor=disciplina.componentes.find(c=>c.codigo===code)?.valor;
                  return <td key={code} className={`bg-muted/70 py-2.5 text-center tabular-nums ${code===columns[columns.length-1]?"rounded-r-lg":""}`}><span className={code==="MT"&&valor!=null?"inline-flex min-h-7 min-w-7 items-center justify-center rounded-md bg-klasse-green-100 px-1 text-sm font-bold text-klasse-green-700":valor==null?"text-muted-foreground text-xs":"text-sm font-medium"}>{valor==null?"—":valor==="IS"?<abbr title="Isento" className="no-underline">IS</abbr>:String(valor)}</span></td>;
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
