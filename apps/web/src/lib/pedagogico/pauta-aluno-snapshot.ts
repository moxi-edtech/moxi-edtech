import { createHash } from "node:crypto";
import { z } from "zod";
import { alunoPautaPendente, pautaComponentState, pautaComponentValue } from "./pauta-pendencias";
import type { PautaGeralPayload } from "./pauta-geral-types";
import type { PautaVerification } from "./pauta-validation";

const numericGrade=z.number().finite().min(0).max(20);
const component=z.object({codigo:z.enum(["MAC","NPP","NPT","MT"]),valor:z.union([numericGrade,z.literal("IS"),z.null()])}).strict();
const discipline=z.object({nome:z.string().min(1).max(220),componentes:z.array(component).min(1).max(4)}).strict();
const row=z.object({aluno_id:z.string().uuid(),disciplinas:z.array(discipline).max(100)}).strict();
export const studentPautaResultSchema=z.discriminatedUnion("status",[
  z.object({status:z.literal("available"),disciplinas:z.array(discipline).max(100)}).strict(),
  z.object({status:z.enum(["denied","unknown","absent","unavailable"])}).strict(),
]);
export type StudentPautaResult=z.infer<typeof studentPautaResultSchema>;
export type StudentPautaDisciplina=z.infer<typeof discipline>;

const finite=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)?v:null;
const componentCodes=new Set(["MAC","NPP","NPT"]);

/** Project exactly the same immutable final PDF payload. No names, contacts,
 * other periods, inferred averages, new calculation or financial information.
 * The private roster includes only the pupils in the rendered edition. */
export function projectStudentPautaRoster(payload:PautaGeralPayload, allowPartial=false) {
  const pending=payload.alunos.some(a=>alunoPautaPendente(a,payload.disciplinas));
  if(payload.metadata.documentMode || !payload.alunos.length || !payload.disciplinas.length ||
     (!allowPartial&&(payload.metadata.pendingStudents||pending)) || (allowPartial&&(!payload.metadata.pendingStudents||!pending))) {
    throw new Error("PAUTA_ALUNO_NON_DEFINITIVE");
  }
  const annotated=payload.metadata.pendingStudents!==undefined;
  const result=payload.alunos.map(a=>{
    const disciplinas=payload.disciplinas.flatMap(d=>{
      if(d.avaliadaNoTrimestre===false)return [];
      const notas=a.disciplinas[d.id];
      const codes=d.componentes?.length?d.componentes:["MAC","NPT"];
      if(codes.every(code=>pautaComponentState(notas,code)==="nf"))return [];
      const componentes:unknown[]=codes.filter(code=>componentCodes.has(code)).map(codigo=>{
        const state=pautaComponentState(notas,codigo);
        return {codigo,valor:annotated&&state==="exempt"?"IS":finite(pautaComponentValue(notas,codigo))};
      });
      componentes.push({codigo:"MT",valor:allowPartial&&codes.some(code=>pautaComponentState(notas,code)==="pending")?null:finite(notas?.mt)});
      return [{nome:d.nome,componentes}];
    });
    return {aluno_id:a.aluno_id,disciplinas};
  });
  const parsed=z.array(row).min(1).max(1000).parse(result);
  if(new Set(parsed.map(item=>item.aluno_id)).size!==parsed.length)throw new Error("PAUTA_ALUNO_ROSTER_DUPLICATE");
  return parsed;
}

type SnapshotRpc={rpc(name:"pauta_aluno_snapshot_prepare_v1",args:{
  p_publication_id:string;p_token:string;p_path:string;p_checksum:string;p_roster:ReturnType<typeof projectStudentPautaRoster>;
}):PromiseLike<{data:unknown;error:unknown}>};

/** Receipt+roster is atomic and becomes readable only after the existing
 * publication confirms the exact PDF, path and checksum. Retries never rewrite. */
export async function prepareStudentPautaSnapshot(writer:unknown, input:{
  publicationId:string;token:string;pdfPath:string;pdf:Uint8Array;
  verification:PautaVerification|null;payload:PautaGeralPayload|null;publishPartial?:boolean;
}) {
  if(!input.verification || !input.payload || (input.verification.kind==="parcial"&&!input.publishPartial))return;
  const {data,error}=await (writer as SnapshotRpc).rpc("pauta_aluno_snapshot_prepare_v1",{
    p_publication_id:input.publicationId,p_token:input.token,p_path:input.pdfPath,
    p_checksum:createHash("sha256").update(input.pdf).digest("hex"),
    p_roster:projectStudentPautaRoster(input.payload,input.verification.kind==='parcial'),
  });
  if(error || data!==true)throw new Error("PAUTA_ALUNO_SNAPSHOT_PREPARATION_FAILED");
}
