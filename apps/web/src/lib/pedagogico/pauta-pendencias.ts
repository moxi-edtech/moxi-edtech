import type { PautaGeralDisciplina,PautaGeralDisciplinaNotas,PautaGeralPayload,PautaGeralAlunoRow } from "./pauta-geral-types"

export function pautaComponentValue(notas:PautaGeralDisciplinaNotas|undefined,codigo:string) {
  return notas?.componentes?.[codigo] ??
    (codigo==="MAC"?notas?.mac:codigo==="NPP"?notas?.npp:codigo==="NPT"?notas?.npt:undefined) ?? "-"
}
export function pautaComponentState(notas:PautaGeralDisciplinaNotas|undefined,codigo:string):"value"|"nf"|"exempt"|"pending" {
  const value=pautaComponentValue(notas,codigo)
  if(value==="NF") return "nf"
  if(notas?.isentoComponents?.includes(codigo)) return "exempt"
  if(typeof value==="number"&&Number.isFinite(value)) return "value"
  return "pending"
}
export function alunoPautaPendente(aluno:PautaGeralAlunoRow,disciplinas:PautaGeralDisciplina[]) {
  return disciplinas.some(d=>d.avaliadaNoTrimestre!==false&&(d.componentes?.length?d.componentes:["MAC","NPT"]).some(c=>pautaComponentState(aluno.disciplinas[d.id],c)==="pending"))
}
/** This annotates an official quarterly point-in-time document, not a
 * definitive publication. No grades are substituted or recomputed. */
export function officialQuarterlySnapshot(payload:PautaGeralPayload) {
  if(payload.metadata.documentMode || !payload.alunos.length || !payload.disciplinas.length)
    throw new Error("DOCUMENT_BATCH_EMPTY_CLASS")
  const pendingStudents=payload.alunos.filter(a=>alunoPautaPendente(a,payload.disciplinas)).length
  return {...payload,metadata:{...payload.metadata,pendingStudents}}
}
