import { MED_ACTIVITIES } from "@/lib/academic-calendar/med-activity-contract";
import type { MedActivityPlan, MedPlannedWindow } from "@/lib/academic-calendar/med-activity-plan";

const dateLabel=(date:string)=>date.split("-").reverse().join("/");
const windowLabel=(window:MedPlannedWindow)=>window.data_inicio===window.data_fim
  ? dateLabel(window.data_inicio) : dateLabel(window.data_inicio)+" – "+dateLabel(window.data_fim);
const stateLabel={prevista:"Prevista",janela_em_curso:"Janela em curso",data_decorrida:"Data decorrida"} as const;

export function MedActivityPlanDetails({plans}:{plans:readonly MedActivityPlan[]}){
  if(!plans.length)return null;
  return <details className="rounded-xl border border-border bg-card p-3 text-sm">
    <summary className="cursor-pointer font-semibold text-foreground">Etapas do calendário oficial</summary>
    <p className="mt-2 text-xs text-muted-foreground">Datas previstas pelo calendário. Não indicam a conclusão da actividade nem autorizam operações académicas.</p>
    <div className="mt-3 space-y-3">
      {plans.map(plan=><details key={JSON.stringify([plan.offering_id,plan.classe,plan.turma_de_exame])} open={plans.length===1} className="rounded-xl border border-border p-3">
        <summary className="cursor-pointer font-medium text-foreground">{[plan.curso_nome??"Oferta educativa",plan.classe?plan.classe+".ª classe":null,plan.turma_de_exame?"Turma de exame":null].filter(Boolean).join(" · ")}</summary>
        <dl className="mt-2 divide-y divide-border">
          {MED_ACTIVITIES.map(([key,label])=>{
            const windows=plan.fases.find(f=>f.atividade===key)?.janelas??[];
            return <div key={key} className="py-2">
              <dt className="font-medium">{label}</dt>
              <dd className="mt-1 space-y-1 text-xs text-muted-foreground">
                {!windows.length?"Sem janela específica confirmada":windows.map(window=><div key={window.source_item_id}>
                  <p>{window.nome} · {windowLabel(window)}</p>
                  <p>{stateLabel[window.estado]}{window.modalidade==="referencia_lectiva"?" · período de referência":""}{window.agregada?" · actividade conjunta":""}{window.por_conciliar?" · por conciliar":""}</p>
                </div>)}
              </dd>
            </div>;
          })}
        </dl>
      </details>)}
    </div>
  </details>;
}
