import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import { pedagogicalTeacherRegistrationPreflight } from "@/lib/institutional-access/teacher-registration-release.server";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizeDisciplinaManage,authorizeTeacherManage } from "@/lib/escola/disciplinas";
import { canManageEscolaResources } from "../permissions";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { ensureEditableCurriculoForClass } from "@/lib/curriculo/ensureEditableCurriculoForClass";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const resolveStatusCompletude = (payload: {
  carga_horaria_semanal?: number | null;
  classificacao?: string | null;
  periodos_ativos?: number[] | null;
  entra_no_horario?: boolean | null;
  avaliacao_mode?: string | null;
  avaliacao_modelo_id?: string | null;
  avaliacao_disciplina_id?: string | null;
  modelo_excecao_id?: string | null;
}) => {
  const hasCarga = Number(payload.carga_horaria_semanal ?? 0) > 0;
  const hasClassificacao = Boolean(payload.classificacao);
  const hasPeriodos = Array.isArray(payload.periodos_ativos) && payload.periodos_ativos.length > 0;
  const hasHorario = payload.entra_no_horario !== null && payload.entra_no_horario !== undefined;
  const hasAvaliacao =
    payload.avaliacao_mode === "inherit_school" ||
    (payload.avaliacao_mode === "custom" && (Boolean(payload.avaliacao_modelo_id) || Boolean(payload.modelo_excecao_id))) ||
    (payload.avaliacao_mode === "inherit_disciplina" && Boolean(payload.avaliacao_disciplina_id));

  return hasCarga && hasClassificacao && hasPeriodos && hasHorario && hasAvaliacao
    ? "completo"
    : "incompleto";
};

// GET /api/escolas/[id]/disciplinas
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  try {
    const url = new URL(_req.url);
    const cursoId = url.searchParams.get('curso_id');
    const classeId = url.searchParams.get('classe_id');
    const statusCompletude = url.searchParams.get('status_completude');
    const publishedYear = url.searchParams.get('published_year_id');
    const curriculumYear = url.searchParams.get('curriculum_year_id');
    if ((publishedYear || curriculumYear) && (!cursoId || !z.string().uuid().safeParse(publishedYear ?? curriculumYear).success || (publishedYear && curriculumYear))) {
      return NextResponse.json({ok:false,error:'Seleccione o curso e ano lectivo.'},{status:400});
    }
    const limitParam = url.searchParams.get('limit');
    const cursor = url.searchParams.get('cursor');
    const limit = limitParam ? Number(limitParam) : undefined;
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const userEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, escolaId);
    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    if(url.searchParams.get("catalogue")==="1"){
      const authz=await authorizeTeacherManage(supabase as any,userEscolaId,user.id);
      if(!authz.allowed && !(userEscolaId===escolaId && await pedagogicalTeacherRegistrationPreflight(supabase as any,userEscolaId)==="OK"))
        return NextResponse.json({ok:false,error:"Sem permissão"},{status:403});
      if(cursor&&!z.string().uuid().safeParse(cursor).success)return NextResponse.json({ok:false,error:"Página inválida"},{status:400});
      let q=(supabase as any).from("disciplinas_catalogo").select("id,nome").eq("escola_id",userEscolaId).order("id").limit(201);
      if(cursor)q=q.gt("id",cursor);
      const {data,error}=await q;
      if(error||!Array.isArray(data))return NextResponse.json({ok:false,error:"Não foi possível carregar as disciplinas."},{status:503});
      const page=data.slice(0,200);
      return NextResponse.json({ok:true,data:page,next_cursor:data.length>200?page[199].id:null},{headers:{"Cache-Control":"no-store"}});
    }
    const allowed = await canManageEscolaResources(supabase as any, userEscolaId, user.id);
    // A delegated class creator reads only the published curriculum projection
    // needed by the canonical cohort selector, never drafts or the catalogue writer.
    // Leitura pedagógica: criador delegado lê a projecção publicada;
    // quem tem a área Classes (classes.read + curriculum.read) lê o
    // detalhe da classe na mesma tela do Director Geral, escopado a uma
    // classe da própria escola. Escrita continua fora deste caminho.
    const pedagogicalPublished = !allowed && userEscolaId===escolaId && !!publishedYear && !!cursoId &&
      z.string().uuid().safeParse(cursoId).success && await hasPedagogicalCapability(supabase as any,userEscolaId,"classes.create");
    const pedagogicalClassDetail = !allowed && !pedagogicalPublished && userEscolaId===escolaId &&
      !!classeId && z.string().uuid().safeParse(classeId).success && !publishedYear && !curriculumYear &&
      await hasPedagogicalCapability(supabase as any,userEscolaId,"classes.read") &&
      await hasPedagogicalCapability(supabase as any,userEscolaId,"curriculum.read");
    const pedagogical = pedagogicalPublished || pedagogicalClassDetail;
    if (!allowed && !pedagogical) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });

    const rows = await (async () => {
      let query = (supabase as any)
        .from("curso_matriz")
        .select(
          `id, curso_id, classe_id, disciplina_id, carga_horaria, carga_horaria_semanal, obrigatoria, ordem,
           classificacao, grupo_opcao_turma, periodos_ativos, entra_no_horario, avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id, modelo_excecao_id,
           conta_para_media_med,
           status_completude, curso_curriculo_id,
           disciplina:disciplinas_catalogo!curso_matriz_disciplina_id_fkey(id, nome, sigla, is_avaliavel, area),
           classe:classes(id, nome, turno, ano_letivo_id, carga_horaria_semanal, min_disciplinas_core),
           curso:cursos(id, nome),
           curriculo:curso_curriculos${publishedYear || curriculumYear ? '!inner' : ''}(status,ano_letivo_id)
          `
        )
        .eq("escola_id", userEscolaId);

      if (cursoId) query = query.eq('curso_id', cursoId);
      if (publishedYear) query = query.eq('curriculo.ano_letivo_id',publishedYear).eq('curriculo.status','published').eq('ativo',true);
      if (curriculumYear) query = query.eq('curriculo.ano_letivo_id',curriculumYear).in('curriculo.status',['draft','published']);
      if (classeId) query = query.eq('classe_id', classeId);
      if (statusCompletude) query = query.eq('status_completude', statusCompletude);

      if (cursor) {
        const [cursorClasse, cursorId] = cursor.split(',');
        if (cursorClasse && cursorId) {
          query = query.or(
            `classe_id.gt.${cursorClasse},and(classe_id.eq.${cursorClasse},id.gt.${cursorId})`
          );
        }
      }

      query = applyKf2ListInvariants(query, {
        limit,
        defaultLimit: limit ? undefined : 500,
        order: [
          { column: "classe_id", ascending: true },
          { column: "id", ascending: true },
        ],
      });

      const { data, error } = await query;
      if (error) {
        console.error("[disciplinas][GET] query error", error);
        throw error;
      }
      return data || [];
    })();

    const payload = rows.map((r: any) => ({
      id: r.id,
      nome: r.disciplina?.nome ?? '',
      sigla: r.disciplina?.sigla ?? undefined,
      tipo: r.obrigatoria === false ? 'eletivo' : 'core',
      curso_id: r.curso_id,
      classe_id: r.classe_id,
      classe_nome: r.classe?.nome ?? undefined,
      classe_turno: r.classe?.turno ?? undefined,
      classe_ano_letivo_id: r.classe?.ano_letivo_id ?? undefined,
      classe_carga_horaria_semanal: r.classe?.carga_horaria_semanal ?? undefined,
      classe_min_disciplinas_core: r.classe?.min_disciplinas_core ?? undefined,
      carga_horaria: r.carga_horaria ?? undefined,
      carga_horaria_semanal: r.carga_horaria_semanal ?? undefined,
      conta_para_media_med: r.conta_para_media_med ?? undefined,
      ordem: r.ordem ?? undefined,
      disciplina_id: r.disciplina_id,
      classificacao: r.classificacao ?? undefined,
      grupo_opcao_turma: r.grupo_opcao_turma ?? null,
      periodos_ativos: r.periodos_ativos ?? undefined,
      entra_no_horario: r.entra_no_horario ?? undefined,
      avaliacao_mode: r.avaliacao_mode ?? undefined,
      avaliacao_modelo_id: r.avaliacao_modelo_id ?? undefined,
      avaliacao_disciplina_id: r.avaliacao_disciplina_id ?? undefined,
      modelo_excecao_id: r.modelo_excecao_id ?? undefined,
      status_completude: r.status_completude ?? undefined,
      is_core: r.classificacao ? r.classificacao === 'core' : undefined,
      is_avaliavel: r.disciplina?.is_avaliavel ?? undefined,
      area: r.disciplina?.area ?? undefined,
      curriculo_status: r.curriculo?.status ?? undefined,
      curriculo_id: r.curso_curriculo_id,
    }));

    const pageLimit = limit ?? 500;
    const last = rows[rows.length - 1];
    const nextCursor = rows.length === pageLimit && last
      ? `${last.classe_id},${last.id}`
      : null;
    return NextResponse.json({ ok: true, data: payload, next_cursor: nextCursor });
  } catch (e) {
    console.error("[disciplinas][GET] unexpected error", e);
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

// POST /api/escolas/[id]/disciplinas
// Cria uma disciplina (opcionalmente vinculada a curso e/ou classe)
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  try {
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const userEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, escolaId);
    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    const { allowed } = await authorizeDisciplinaManage(supabase as any, userEscolaId, user.id);
    if (!allowed) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    const schema = z.object({
      nome: z.string().trim().min(1),
      curso_id: z.string().uuid(),
      classe_id: z.string().uuid(),
      obrigatoria: z.boolean().optional().default(true),
      carga_horaria: z.number().int().nullable().optional(),
      carga_horaria_semanal: z.number().int().positive().nullable().optional(),
      ordem: z.number().int().nullable().optional(),
      sigla: z.string().trim().nullable().optional(),
      is_avaliavel: z.boolean().optional(),
      conta_para_media_med: z.boolean().nullable().optional(),
      area: z.string().trim().nullable().optional(),
      classificacao: z.enum(['core', 'complementar', 'optativa']).nullable().optional(),
      grupo_opcao_turma: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).nullable().optional(),
      periodos_ativos: z.array(z.number().int()).nullable().optional(),
      entra_no_horario: z.boolean().nullable().optional(),
      avaliacao_mode: z.enum(['inherit_school', 'custom', 'inherit_disciplina']).nullable().optional(),
      avaliacao_modelo_id: z.string().uuid().nullable().optional(),
      avaliacao_disciplina_id: z.string().uuid().nullable().optional(),
      modelo_excecao_id: z.string().uuid().nullable().optional(),
      create_local_disciplina: z.boolean().optional().default(false),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      const msg = parsed.error.issues?.[0]?.message || "Dados inválidos";
      return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    }

    const isAvaliavel = parsed.data.is_avaliavel ?? true;

    // Resolve/insere disciplina no catálogo
    let disciplinaId: string | null = null;
    {
      const { data: exist, error: lookupError } = await (supabase as any)
        .from('disciplinas_catalogo')
        .select('id,nome,sigla,is_avaliavel,area')
        .eq('escola_id', userEscolaId)
        .eq('nome', parsed.data.nome)
        .maybeSingle();
      if (lookupError) return NextResponse.json({ ok: false, error: 'Não foi possível consultar o catálogo.' }, { status: 503 });
      if (exist?.id) {
        disciplinaId = exist.id;
        // Reusing a catalogue entry never rewrites its metadata.
        const identity = { sigla: parsed.data.sigla, is_avaliavel: parsed.data.is_avaliavel, area: parsed.data.area };
        if (Object.entries(identity).some(([key, value]) => value !== undefined && value !== exist[key])) {
          return NextResponse.json({ ok: false, code: 'DISCIPLINA_CATALOGO_PARTILHADO', error: 'A disciplina já existe com outra configuração. Utilize a disciplina do catálogo sem alterar os seus dados.' }, { status: 409 });
        }
      }
      else {
        if (!parsed.data.create_local_disciplina) {
          return NextResponse.json(
            {
              ok: false,
              code: "DISCIPLINA_LOCAL_CONFIRM_REQUIRED",
              error: `A disciplina "${parsed.data.nome}" ainda não existe no catálogo desta escola. Confirme a criação local antes de continuar.`,
            },
            { status: 409 }
          );
        }

        const { data: nova, error: discErr } = await (supabase as any)
          .from('disciplinas_catalogo')
          .insert({
            escola_id: userEscolaId,
            nome: parsed.data.nome,
            sigla: parsed.data.sigla ?? null,
            is_avaliavel: parsed.data.is_avaliavel ?? true,
            area: parsed.data.area ?? null,
          } as any)
          .select('id')
          .single();
        if (discErr) return NextResponse.json({ ok: false, error: discErr.message }, { status: 400 });
        disciplinaId = (nova as any)?.id ?? null;
      }
    }

    const classificacao = parsed.data.classificacao ?? (parsed.data.obrigatoria ? 'core' : 'complementar');
    if (parsed.data.grupo_opcao_turma && classificacao !== 'optativa') return NextResponse.json({ok:false,error:'Uma alternativa deve ser optativa.'},{status:400});
    const periodosAtivos = parsed.data.periodos_ativos ?? [1, 2, 3];
    const avaliacaoMode = parsed.data.avaliacao_mode ?? 'inherit_school';
    const modeloExcecaoId = parsed.data.modelo_excecao_id
      ?? (avaliacaoMode === 'custom' ? parsed.data.avaliacao_modelo_id ?? null : null);
    const statusCompletude = resolveStatusCompletude({
      carga_horaria_semanal: parsed.data.carga_horaria_semanal ?? null,
      classificacao,
      periodos_ativos: periodosAtivos,
      entra_no_horario: parsed.data.entra_no_horario ?? true,
      avaliacao_mode: avaliacaoMode,
      avaliacao_modelo_id: parsed.data.avaliacao_modelo_id ?? modeloExcecaoId,
      avaliacao_disciplina_id: parsed.data.avaliacao_disciplina_id ?? null,
      modelo_excecao_id: modeloExcecaoId,
    });

    const { draftCurriculoId } = await ensureEditableCurriculoForClass({
      supabase: supabase as any,
      escolaId: userEscolaId,
      cursoId: parsed.data.curso_id,
      classeId: parsed.data.classe_id,
    });

    let targetMatrizId: string | null = null;
    const { data: existingDraftRow, error: existingDraftError } = await (supabase as any)
      .from("curso_matriz")
      .select("id")
      .eq("escola_id", userEscolaId)
      .eq("curso_id", parsed.data.curso_id)
      .eq("classe_id", parsed.data.classe_id)
      .eq("disciplina_id", disciplinaId)
      .eq("curso_curriculo_id", draftCurriculoId)
      .maybeSingle();

    if (existingDraftError) {
      return NextResponse.json({ ok: false, error: existingDraftError.message }, { status: 400 });
    }

    if (existingDraftRow?.id) {
      targetMatrizId = String(existingDraftRow.id);
    } else {
      const { data: legacyRow, error: legacyError } = await (supabase as any)
        .from("curso_matriz")
        .select("id")
        .eq("escola_id", userEscolaId)
        .eq("curso_id", parsed.data.curso_id)
        .eq("classe_id", parsed.data.classe_id)
        .eq("disciplina_id", disciplinaId)
        .is("curso_curriculo_id", null)
        .maybeSingle();

      if (legacyError) {
        return NextResponse.json({ ok: false, error: legacyError.message }, { status: 400 });
      }

      if (legacyRow?.id) {
        const { error: migrateLegacyError } = await (supabase as any)
          .from("curso_matriz")
          .update({ curso_curriculo_id: draftCurriculoId })
          .eq("id", legacyRow.id)
          .eq("escola_id", userEscolaId);

        if (migrateLegacyError) {
          return NextResponse.json({ ok: false, error: migrateLegacyError.message }, { status: 400 });
        }
        targetMatrizId = String(legacyRow.id);
      }
    }

    const payload: any = {
      escola_id: userEscolaId,
      curso_id: parsed.data.curso_id,
      classe_id: parsed.data.classe_id,
      disciplina_id: disciplinaId,
      curso_curriculo_id: draftCurriculoId,
      obrigatoria: classificacao === 'core',
      classificacao,
      periodos_ativos: periodosAtivos,
      entra_no_horario: parsed.data.entra_no_horario ?? true,
      avaliacao_mode: avaliacaoMode,
      avaliacao_modelo_id: parsed.data.avaliacao_modelo_id ?? modeloExcecaoId,
      avaliacao_disciplina_id: parsed.data.avaliacao_disciplina_id ?? null,
      modelo_excecao_id: modeloExcecaoId,
      status_completude: statusCompletude,
    };
    if (parsed.data.grupo_opcao_turma !== undefined) payload.grupo_opcao_turma = parsed.data.grupo_opcao_turma;
    if (parsed.data.carga_horaria !== undefined) payload.carga_horaria = parsed.data.carga_horaria;
    if (parsed.data.carga_horaria_semanal !== undefined) {
      payload.carga_horaria_semanal = parsed.data.carga_horaria_semanal;
    }
    if (parsed.data.conta_para_media_med !== undefined) {
      payload.conta_para_media_med = parsed.data.conta_para_media_med;
    }
    if (parsed.data.ordem !== undefined) payload.ordem = parsed.data.ordem;

    const { data: ins, error } = targetMatrizId
      ? await (supabase as any)
          .from("curso_matriz")
          .update(payload as any)
          .eq("id", targetMatrizId)
          .eq("escola_id", userEscolaId)
          .select("id, curso_id, classe_id, disciplina_id, obrigatoria, carga_horaria, ordem")
          .single()
      : await (supabase as any)
          .from("curso_matriz")
          .insert(payload as any)
          .select("id, curso_id, classe_id, disciplina_id, obrigatoria, carga_horaria, ordem")
          .single();

    if (error) {
      // [BLINDAGEM] Tratamento de duplicidade
      if (error.code === '23505') {
        return NextResponse.json(
          { ok: false, error: `A disciplina "${parsed.data.nome}" já existe.` },
          { status: 409 } // Conflict
        );
      }
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, data: ins });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro inesperado";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function PATCH(req:NextRequest,context:{params:Promise<{id:string}>}) {
 const {id}=await context.params;
 const schema=z.object({cursoId:z.string().uuid(),classeId:z.string().uuid(),anoLetivoId:z.string().uuid(),curriculoId:z.string().uuid(),group:z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),disciplinaIds:z.array(z.string().uuid()).min(2).max(64)}).strict();
 const parsed=schema.safeParse(await req.json().catch(()=>null));
 if(!parsed.success || new Set(parsed.data.disciplinaIds).size!==parsed.data.disciplinaIds.length) return NextResponse.json({ok:false,error:"Seleccione pelo menos duas disciplinas."},{status:400});
 const supabase=await createRouteClient();
 const {data:{user}}=await supabase.auth.getUser();
 if(!user) return NextResponse.json({ok:false,error:"Não autenticado."},{status:401});
 const school=await resolveEscolaIdForUser(supabase as any,user.id,id);
 if(!school || !(await authorizeDisciplinaManage(supabase as any,school,user.id)).allowed) return NextResponse.json({ok:false,error:"Sem permissão."},{status:403});
 const p=parsed.data;
 const {data,error}=await (supabase as any).rpc("curriculo_assign_cohort_group",{p_escola_id:school,p_curso_id:p.cursoId,p_classe_id:p.classeId,p_ano_letivo_id:p.anoLetivoId,p_expected_curriculo_id:p.curriculoId,p_group:p.group,p_disciplina_ids:p.disciplinaIds});
 if(error || data?.ok!==true) {
   if(error?.code==="42501") return NextResponse.json({ok:false,error:"Sem permissão."},{status:403});
   if(error?.code==="40001") return NextResponse.json({ok:false,error:"O currículo mudou. Actualize e tente novamente."},{status:409});
   return NextResponse.json({ok:false,error:"Não foi possível guardar a escolha. Confirme as disciplinas."},{status:error?.code==="23514"?422:500});
 }
 return NextResponse.json({ok:true,data});
}
