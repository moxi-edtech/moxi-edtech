import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const uuid=z.string().uuid();
const mark=z.object({
 key:uuid,matricula_id:uuid,avaliacao_id:uuid,aluno:z.string().nullable(),
 valor:z.number().finite().nullable(),is_isento:z.boolean().nullable(),
 turma_id:uuid.optional(),turma_nome:z.string().nullable().optional(),
 turno:z.string().nullable().optional(),avaliacao_nome:z.string().nullable().optional(),
 avaliacao_tipo:z.string().nullable().optional(),nota_max:z.number().finite().optional(),
 trimestre:z.number().int().min(1).max(3).optional(),disciplina:z.string().nullable().optional(),
}).strict();
const page=z.object({items:z.array(mark).max(100),hasMore:z.boolean()}).strict();
const progress=z.object({recorded:z.number().int().nonnegative(),exempt:z.number().int().nonnegative(),pending:z.number().int().nonnegative()}).strict();

type Filters={turma?:string;subject?:string;assessment?:string;term?:number;offset?:number;limit?:number;q?:string;order?:"recentes"|"nota";dir?:"asc"|"desc"};

export async function readPedagogicalGradePage(db:SupabaseClient,school:string,mode:"overview"|"activity",filters:Filters) {
 const {data,error}=await db.rpc("klasse_pedagogical_grade_read_v1",{p_school:school,p_mode:mode,p_filters:filters});
 if(error)throw new Error("Leitura pedagógica de notas indisponível.");
 const parsed=page.safeParse(data);
 if(!parsed.success||parsed.data.items.length>(filters.limit??50))throw new Error("Contrato de notas inválido.");
 if(mode==="overview"&&parsed.data.items.some(r=>!r.turma_id||r.nota_max===undefined||r.trimestre===undefined||r.avaliacao_nome===undefined))
   throw new Error("Projecção de notas incompleta.");
 return parsed.data;
}
export async function readPedagogicalGradeProgress(db:SupabaseClient,school:string,turma:string,assessment:string) {
 const {data,error}=await db.rpc("klasse_pedagogical_grade_read_v1",{p_school:school,p_mode:"progress",p_filters:{turma,assessment}});
 if(error)throw new Error("Progresso pedagógico indisponível.");
 return progress.parse(data);
}
