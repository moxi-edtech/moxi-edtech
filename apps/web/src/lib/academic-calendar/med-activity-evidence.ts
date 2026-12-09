import { MED_ACTIVITIES, type MedActivity } from "./med-activity-contract";
import { getOfficialRaaPublicationAt, type RaaPautaPublication } from "../academico/raa-pauta-publication";

export type MedOperationalEvidence = {
  atividade: MedActivity;
  ambito: "matricula" | "turma" | "indisponivel";
  estado: "nao_confirmado" | "sem_registo_visivel" | "evidencia_registada" | "conclusao_documentada";
  registos: number | null;
  detalhe: string;
};

export type MedPautaEvidence = RaaPautaPublication & {
  tipo?: string | null; periodo_letivo_id: string | null;
};

/** An annual publication is distinct from the third trimester's document.
 * Reuse the same publication evidence used by the canonical RAA writer. */
export function hasOfficialAnnualPauta(pautas:readonly MedPautaEvidence[], finalPeriodId:string|null):boolean {
  return !!finalPeriodId && pautas.some(p=>p.tipo==="anual"&&p.periodo_letivo_id===finalPeriodId&&!!getOfficialRaaPublicationAt(p));
}

type EvidenceInput = {
  frequencias:number|null;
  avaliacoesPublicadas:number|null;
  avaliacoesRealizadas?:number|null;
  notas:number|null;
  conselhosDocumentados?:number|null;
  pautas:readonly MedPautaEvidence[]|null;
  periodIds:readonly string[];
  finalPeriodId:string|null;
  resultadosExame:number|null;
  pedidosReapreciacao:number|null;
  encerramentoDocumentado:boolean|null;
};
const validCount=(n:number|null)=>n!==null&&Number.isSafeInteger(n)&&n>=0?n:null;
function countEvidence(atividade:MedActivity,ambito:"matricula"|"turma",n:number|null,detail:string):MedOperationalEvidence{
  const registos=validCount(n);
  return {atividade,ambito,registos,estado:registos===null?"nao_confirmado":registos===0?"sem_registo_visivel":"evidencia_registada",detalhe:detail};
}

/** Evidence only, never permission or a grade/outcome decision. A zero
 * is only the result visible to this actor under RLS, not school-wide absence. */
export function projectMedOperationalEvidence(input:EvidenceInput):MedOperationalEvidence[]{
  const periodIds=new Set(input.periodIds);
  const publications=input.pautas===null?null:input.pautas.filter(p=>p.periodo_letivo_id&&periodIds.has(p.periodo_letivo_id)
    &&(p.tipo==="anual"||p.tipo==="trimestral")&&getOfficialRaaPublicationAt(p)).length;
  const annual=input.pautas!==null&&hasOfficialAnnualPauta(input.pautas,input.finalPeriodId);
  const result=countEvidence("EXAMES_RECURSOS","matricula",input.resultadosExame,"Resultados de exame registados; não comprovam a conclusão de todos os exames.");
  const appeals=validCount(input.pedidosReapreciacao);
  if(appeals!==null)result.detalhe+=" "+appeals+" pedido(s) de reapreciação registado(s).";
  const closure:MedOperationalEvidence={atividade:"ENCERRAMENTO",ambito:"matricula",registos:null,
    estado:input.encerramentoDocumentado===true?"conclusao_documentada":"nao_confirmado",
    detalhe:input.encerramentoDocumentado===true?"Histórico anual fechado com resultado e evidência persistida.":"Fecho anual documental por confirmar; não é uma decisão do calendário."};
  const all:MedOperationalEvidence[]=[
    countEvidence("LECTIVAS","matricula",input.frequencias,"Registos de frequência, não total de aulas realizadas."),
    input.avaliacoesRealizadas==null
      ? countEvidence("AVALIACOES","turma",input.avaliacoesPublicadas,"Avaliações publicadas na agenda da turma; realização por confirmar.")
      : countEvidence("AVALIACOES","turma",input.avaliacoesRealizadas,`${input.avaliacoesRealizadas} avaliação(ões) com realização confirmada.${input.avaliacoesPublicadas==null?"":" "+input.avaliacoesPublicadas+" publicadas."} A confirmação não comprova classificação.`),
    countEvidence("CLASSIFICACAO","matricula",input.notas,"Componentes com nota ou isenção registada; não comprovam completude."),
    input.conselhosDocumentados==null?{atividade:"CONSELHOS",ambito:"indisponivel",estado:"nao_confirmado",registos:null,detalhe:"Deliberação ou acta do conselho por confirmar; não inferida de uma pauta."}
      :countEvidence("CONSELHOS","turma",input.conselhosDocumentados,"Períodos com acta registada; não implica aprovação das notas ou publicação de pauta."),
    {...countEvidence("PAUTAS","turma",publications,annual?"Pauta anual oficialmente publicada.":"Publicações oficiais por período; não equivalem a resultado anual."),...(annual?{estado:"conclusao_documentada" as const}: {})},
    result,closure
  ];
  return MED_ACTIVITIES.map(([id])=>all.find(row=>row.atividade===id)!);
}
