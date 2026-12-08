import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

import { afterCurriculumPublication } from "@/lib/curriculo/afterPublication";

export const dynamic = "force-dynamic";

const uuid = z.string().uuid();
const scope = z.object({ cursoId: uuid, classeId: uuid });
const subject = z.object({
  nome: z.string().trim().min(3).max(180),
  carga: z.number().int().min(1).max(40),
  classificacao: z.enum(["core", "optativa", "complementar"]),
});
const bodySchema = z.object({
  anoLetivoId: uuid,
  sourceId: uuid.nullable(),
  scopes: z.array(scope).min(1).max(30),
  subjects: z.array(subject).min(1).max(8),
  revision: z.string().regex(/^[a-f0-9]{32}$/).optional(),
});

const prepareSchema = z.object({ action:z.literal("prepare"), anoLetivoId:uuid, scope }).strict();

const messages: Record<string, string> = {
  CURRICULO_MODELO_NECESSARIO: "Esta classe ainda não tem um modelo curricular associado.",
  CURRICULO_BASE_REVER: "Confirme as disciplinas e o ano lectivo desta classe.",
  CURRICULO_RASCUNHO_VAZIO_REQUER_RECONCILIACAO: "Confirme as disciplinas que pertencem a esta classe.",
  CURRICULO_DRAFT_PENDING: "Uma das classes tem alterações por aplicar. Abra essa classe e aplique-as primeiro.",
  CURRICULO_SOURCE_REVIEW_REQUIRED: "A disciplina tem uma configuração especial. Reveja-a no currículo da classe.",
  CURRICULO_SUBJECT_ALREADY_PRESENT: "Uma das disciplinas já existe numa das classes seleccionadas. Reveja a selecção.",
  CURRICULO_SUBJECT_DUPLICATE: "Não repita a mesma disciplina.",
  CURRICULO_CATALOGUE_REVIEW_REQUIRED: "A disciplina já existe com uma configuração de avaliação diferente. Reveja-a antes de aplicar." ,
  CURRICULO_CHANGED: "O currículo mudou entretanto. Reveja novamente as alterações.",
  ACADEMIC_CONTEXT_RETRY: "Outra alteração está em curso. Reveja novamente e tente aplicar.",
  CURRICULO_PUBLICATION_REJECTED: "O currículo tem pendências. Reveja as cargas e as disciplinas das classes seleccionadas.",
  CURRICULUM_YEAR_NOT_ACTIVE: "Seleccione o ano lectivo activo.",
  CURRICULO_SCOPE_INVALID: "Uma das classes já não está disponível para edição.",
  CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID: "Confirme as escolhas das turmas antes de aplicar.",
  CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED: "Uma turma tem uma escolha anterior por rever.",
  CURRICULUM_OFFERING_REVIEW_REQUIRED: "Uma disciplina já tem uma configuração diferente nas turmas. Reveja-a antes de aplicar.",
};

function failure(message: string, status: number) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

async function access(requested: string) {
  // Rollout gate, not an authorization mechanism. Do not enable before incremental DB validation.
  if (process.env.NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE !== "true") {
    return { response: failure("A edição em várias classes ainda não está disponível.", 503) } as const;
  }
  const db = await createRouteClient();
  const { data } = await db.auth.getUser();
  if (!data.user) return { response: failure("Sessão expirada. Entre novamente.", 401) } as const;
  const school = await resolveEscolaIdForUser(db as any, data.user.id, requested);
  const allowed = school ? await (db as any).rpc("curriculo_self_service_allowed_v1", { p_escola_id: school }) : null;
  if (!school || !allowed || allowed.error || allowed.data !== true) {
    return { response: failure("Sem permissão para personalizar o currículo.", 403) } as const;
  }
  return { db, school, actorId: data.user.id } as const;
}

type Context = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const auth = await access(id);
    if ("response" in auth) return auth.response;
    const query = z.object({ year: uuid, source: uuid.optional(), cursor: uuid.optional() }).safeParse({
      year: req.nextUrl.searchParams.get("year"),
      source: req.nextUrl.searchParams.get("source") ?? undefined,
      cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
    });
    if (!query.success) return failure("Seleccione o ano lectivo.", 400);
    const { year, source, cursor } = query.data;
    const { db, school } = auth;
    const yr = await db.from("anos_letivos").select("id").eq("id", year).eq("escola_id", school).eq("ativo", true).maybeSingle();
    if (yr.error || !yr.data) return failure("Ano lectivo indisponível.", 409);
    let list = db.from("curso_curriculos").select("id,curso_id,classe_id")
      .eq("escola_id", school).eq("ano_letivo_id", year).eq("status", "published")
      .not("classe_id", "is", null).order("id").limit(101);
    if (cursor) list = list.gt("id", cursor);
    const result = await list;
    if (result.error) return failure("Não foi possível carregar as classes.", 503);
    const page = (result.data ?? []).slice(0, 100);
    const next = (result.data?.length ?? 0) > 100 ? page[page.length - 1]?.id ?? null : null;
    if (!page.length) return NextResponse.json({ ok: true, scopes: [], next });
    const classIds = page.flatMap(row => row.classe_id ? [row.classe_id] : []);
    const courseIds = [...new Set(page.map(row => row.curso_id))];
    const [classes, courses, sourceRows] = await Promise.all([
      db.from("classes").select("id,nome,curso_id").eq("escola_id", school).in("id", classIds),
      db.from("cursos").select("id,nome").eq("escola_id", school).in("id", courseIds),
      source ? (db as any).from("curso_matriz").select("curso_curriculo_id").eq("escola_id", school)
        .eq("disciplina_id", source).eq("ativo", true).is("grupo_opcao_turma", null)
        .in("curso_curriculo_id", page.map(row => row.id)) : Promise.resolve({ data: null, error: null }),
    ]);
    if (classes.error || courses.error || sourceRows.error) return failure("Não foi possível carregar as classes.", 503);
    const classMap = new Map((classes.data ?? []).map(row => [row.id, row]));
    const courseMap = new Map((courses.data ?? []).map(row => [row.id, row.nome]));
    const eligible = source ? new Set((sourceRows.data ?? []).map((row: { curso_curriculo_id: string | null }) => row.curso_curriculo_id)) : null;
    const scopes = page.flatMap(row => {
      const c = row.classe_id ? classMap.get(row.classe_id) : null;
      const course = courseMap.get(row.curso_id);
      return c && c.curso_id === row.curso_id && course && (!eligible || eligible.has(row.id))
        ? [{ cursoId: row.curso_id, classeId: c.id, curso: course, classe: c.nome }] : [];
    });
    return NextResponse.json({ ok: true, scopes, next });
  } catch {
    return failure("Não foi possível carregar as classes. Tente novamente.", 503);
  }
}

export async function POST(req: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const auth = await access(id);
    if ("response" in auth) return auth.response;
    const payload:unknown=await req.json().catch(()=>null);
    const preparation=prepareSchema.safeParse(payload);
    if(preparation.success){
      const {anoLetivoId,scope:target}=preparation.data;
      const {data,error}=await (auth.db as any).rpc("curriculo_ensure_editable_class",{
        p_escola_id:auth.school,p_curso_id:target.cursoId,p_classe_id:target.classeId,p_ano_letivo_id:anoLetivoId
      });
      if(error){
        if(error.code==="42501")return failure("Sem permissão para personalizar o currículo.",403);
        return NextResponse.json({ok:false,code:messages[error.message]?error.message:"CURRICULO_PREPARACAO_FALHOU",
          error:messages[error.message]??"Não foi possível preparar o currículo. Actualize e tente novamente."},{status:error.code==="40001"?409:422});
      }
      const result=z.object({draftCurriculoId:uuid,anoLetivoId:uuid,createdDraft:z.boolean(),version:z.number().int().positive(),
        source:z.enum(["published","legacy","preset"]).optional()}).safeParse(data);
      if(!result.success||result.data.anoLetivoId!==anoLetivoId)return failure("Não foi possível confirmar o currículo preparado.",503);
      return NextResponse.json({ok:true,data:result.data},{headers:{"Cache-Control":"no-store"}});
    }
    const parsed = bodySchema.safeParse(payload);
    if (!parsed.success) return failure("Confirme as classes, os nomes e as cargas semanais.", 400);
    const { anoLetivoId, sourceId, scopes, subjects, revision } = parsed.data;
    const { data, error } = await (auth.db as any).rpc("curriculo_self_service_batch_v1", {
      p_escola_id: auth.school, p_ano_letivo_id: anoLetivoId, p_scopes: scopes,
      p_source_id: sourceId, p_subjects: subjects, p_expected: revision ?? null,
    });
    if (error) {
      if (error.code === "42501") return failure("Sem permissão para personalizar o currículo.", 403);
      const known = messages[error.message];
      if (known) return NextResponse.json({ ok: false, error: known, ...(uuid.safeParse(error.details).success ? { classeId: error.details } : {}) }, { status: error.code === "40001" ? 409 : 422 });
      return failure("Não foi possível concluir a operação. Reveja as alterações e tente novamente.", 503);
    }
    if (data?.ok !== true) return failure("Não foi possível confirmar a operação.", 503);
    if (!revision) return NextResponse.json({ ok: true, data });
    const committed = z.array(scope.extend({ version: z.number().int(), publishedId: uuid })).safeParse(data.published);
    if (!committed.success) return NextResponse.json({ ok: true, data: { ...data, followUp: { eventsPending: true, notificationPending: true, scheduleReviewPending: true, scheduleReview: [] } } });
    const followUp = await afterCurriculumPublication({ supabase: auth.db, escolaId: auth.school, anoLetivoId, actorId: auth.actorId, scopes: committed.data });
    return NextResponse.json({ ok: true, data: { ...data, followUp } });
  } catch {
    return failure("Não foi possível confirmar a operação. Actualize o currículo antes de tentar novamente.", 503);
  }
}
