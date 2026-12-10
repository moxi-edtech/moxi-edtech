import type { CutoverHealthReport } from "./cutover-health";

export type SchoolReadinessIssue = { kind:"support"|"year"|"history"|"retry"|"academic"|"finance"; label:string };
export type SchoolCutoverReadiness = {
  escola_id:string;
  active_year:CutoverHealthReport["active_year"];
  previous_year:CutoverHealthReport["previous_year"];
  can_cutover:boolean;
  preparation_blocked:boolean;
  issues:SchoolReadinessIssue[];
};

/** Explicit allowlist: no raw query errors, table names, IDs or diagnostics cross the school boundary. */
export function schoolCutoverReadiness(report:CutoverHealthReport):SchoolCutoverReadiness {
  const issues:SchoolReadinessIssue[]=[];
  if(!report.active_year)issues.push({kind:"year",label:"Defina o ano lectivo activo."});
  if(report.technical_errors.length)issues.push({kind:"retry",label:"Não foi possível concluir a verificação. Tente novamente."});
  if(report.metrics.turmas_session_id_null>0||report.metrics.matriculas_session_id_null>0||report.blockers.some(b=>b.includes("ano_letivo NULO")))issues.push({kind:"support",label:"Existem registos que precisam de revisão pela equipa de suporte KLASSE."});
  if(report.blockers.some(b=>b.includes("anos PASSADOS")))issues.push({kind:"history",label:"Existem registos de anos anteriores por fechar."});
  if(report.metrics.curriculos_classes_pendentes>0)issues.push({kind:"academic",label:"Existem currículos por publicar."});
  if(report.metrics.pautas_anuais_pendentes>0||report.metrics.matriculas_status_final_pendente>0||report.metrics.snapshot_locks_pendentes>0)issues.push({kind:"academic",label:"Existem notas, pautas ou resultados finais por confirmar."});
  if(report.metrics.mensalidades_competencia_fora_janela>0||report.metrics.mensalidades_sem_matricula_id>0)issues.push({kind:"support",label:"Existem registos financeiros que precisam de revisão pelo suporte."});
  if(report.blockers.some(b=>b.includes("períodos letivos")||b.includes("sem disciplinas")))issues.push({kind:"academic",label:"Confirme as disciplinas e o calendário lectivo."});
  if(!report.can_cutover&&issues.length===0)issues.push({kind:"support",label:"A preparação requer revisão antes de avançar. Contacte o suporte KLASSE."});
  const preparation_blocked=!report.active_year||report.technical_errors.length>0||report.metrics.turmas_session_id_null>0||report.metrics.matriculas_session_id_null>0||report.blockers.some(b=>b.includes("Falha técnica")||b.includes("sem session_id")||b.includes("ano_letivo NULO"));
  return {escola_id:report.escola_id,active_year:report.active_year,previous_year:report.previous_year,can_cutover:report.can_cutover,preparation_blocked,issues};
}
