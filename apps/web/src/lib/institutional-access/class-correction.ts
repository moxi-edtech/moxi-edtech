import {z} from "zod";
import type {NextResponse} from "next/server";

type RpcError={code?:string;message?:string};
type RpcClient={rpc:(name:string,args:Record<string,unknown>)=>Promise<{data:unknown;error:RpcError|null}>};
type Read={year:string|null;student:string|null;source:string|null;target:string|null};
type Write={year:string;student:string|null;source:string;target:string;revision:string;reason:string;confirm:boolean};
type Reply=(body:unknown,status?:number)=>NextResponse;
type Failure=(error:RpcError)=>NextResponse;
const uuid=z.string().uuid();
const count=z.number().int().nonnegative();

/** Each blocker says what is wrong and who can resolve it. */
export const correctionBlockers:Record<string,string>={
 turma_origem_fechada:"A turma actual já foi fechada. A Direcção tem de a reabrir primeiro.",
 turma_destino_fechada:"A nova turma já foi fechada. Escolha outra turma.",
 destino_sem_capacidade:"A nova turma não tem o número de vagas definido. Defina-o em Turmas.",
 destino_sem_vagas:"A nova turma não tem vagas. Escolha outra ou aumente a capacidade em Turmas.",
 destino_sem_disciplinas:"A nova turma ainda não tem disciplinas. A Direcção tem de publicar o currículo desta classe.",
 pauta_oficial:"Uma das turmas já tem pauta oficial emitida. A Direcção tem de a rever antes da correcção.",
 documento_emitido:"O aluno já tem um boletim, declaração ou certificado válido desta matrícula. A Direcção tem de rever esse documento primeiro.",
 exames:"O aluno já tem resultados de exame nesta matrícula. Fale com a Direcção.",
 frequencia:"O aluno já tem presenças ou faltas registadas nesta turma. Fale com a Direcção.",
 processo_academico:"O aluno tem um processo académico ligado a esta matrícula. Fale com a Direcção.",
 fecho_em_curso:"O fecho do ano está a decorrer nesta turma. Tente quando terminar.",
 periodo_fechado:"O prazo das notas deste trimestre terminou. Peça a reabertura à Direcção.",
 preco_destino_em_falta:"A nova classe não tem propina definida. O Financeiro tem de a definir em Preços.",
 pagamento_em_curso:"Há um pagamento deste aluno por confirmar. Conclua-o ou cancele-o primeiro.",
};

const optionsSchema=z.object({ok:z.literal(true),matricula_id:uuid,turma_atual_id:uuid,ano_letivo_id:uuid,ano_letivo:z.number().int(),
 items:z.array(z.object({id:uuid,nome:z.string().nullable(),turma_codigo:z.string().nullable(),turno:z.string().nullable(),ano_letivo:z.number().int().nullable(),
  curso_id:uuid,curso_nome:z.string().nullable(),classe_id:uuid,classe_num:z.number().nullable(),classe_nome:z.string().nullable(),
  vagas:count,kind:z.enum(["current","individual","course","course_denied","correction"])}))});
const previewSchema=z.object({ok:z.literal(true),allow:z.boolean(),blockers:z.array(z.string()),
 summary:z.object({notes_count:count,disciplines:z.array(z.string()),reports_source:count,reports_target:count,
  fees_paid:count.optional(),fees_open:count.optional(),fees_review:count.optional(),fee_old:z.number().nullish(),fee_new:z.number().nullish()}),
 vagas_restantes:count,mudanca_turno:z.boolean(),revision:z.string().regex(/^[a-f0-9]{32}$/),
 matricula_id:uuid,turma_destino_id:uuid,turma_atual_id:uuid,ano_letivo_id:uuid,ano_letivo:z.number().int()});
const resultSchema=z.object({ok:z.literal(true),matricula_id:uuid,target_turma_id:uuid,transferred:z.literal(1),notes_archived:count,
 reports_reopened:count,fees_updated:count,fees_review:count,replayed:z.boolean()});

function correctionFailure(error:RpcError,reply:Reply,failure:Failure){
 if(error.code==="PGRST202")return reply({ok:false,error:"A correcção de matrícula ainda não está disponível. Nenhuma matrícula foi alterada.",code:"CORRECTION_UNAVAILABLE"},503);
 return failure(error);
}
export async function correctionRead(db:RpcClient,school:string,x:Read,reply:Reply,failure:Failure){
 if(!x.student||x.source!==null)return reply({ok:false,error:"Aluno inválido."},400);
 const r=await db.rpc("klasse_class_correction_preview_v1",{p_school:school,p_year:x.year,p_student:x.student,p_target:x.target});
 if(r.error)return correctionFailure(r.error,reply,failure);
 if(!x.target){
  const options=optionsSchema.safeParse(r.data);
  return options.success?reply(options.data):reply({ok:false,error:"Turmas indisponíveis. Tente novamente."},503);
 }
 const preview=previewSchema.safeParse(r.data);
 if(!preview.success||preview.data.turma_destino_id!==x.target)return reply({ok:false,error:"Prévia indisponível. Tente novamente."},503);
 return reply({...preview.data,blockers:preview.data.blockers.map(code=>correctionBlockers[code]??"Esta alteração precisa de revisão da Direcção.")});
}
export async function correctionApply(db:RpcClient,school:string,x:Write,reply:Reply,failure:Failure){
 if(!x.student)return reply({ok:false,error:"Aluno inválido."},400);
 if(!x.confirm)return reply({ok:false,error:"Confirme a correcção antes de continuar."},409);
 const r=await db.rpc("klasse_class_correction_apply_v1",{p_school:school,p_year:x.year,p_student:x.student,p_source:x.source,p_target:x.target,
  p_revision:x.revision,p_reason:x.reason,p_confirm:true});
 if(r.error)return correctionFailure(r.error,reply,failure);
 const body=resultSchema.safeParse(r.data);
 if(!body.success||body.data.target_turma_id!==x.target)return reply({ok:false,error:"Não foi possível confirmar o resultado. Actualize os dados antes de repetir."},502);
 return reply(body.data);
}
