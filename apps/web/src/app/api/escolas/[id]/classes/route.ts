import { classDefinitionBatchSchema } from "@/lib/academico/class-definition-batch";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { canUsePedagogicalClassDefinitions } from "@/lib/institutional-access/class-definition-release.server";
import { academicReadError } from "@/lib/academic-year/read-error";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { resolveStructureCatalogueActor, readPedagogicalStructurePage } from "@/lib/institutional-access/structure-catalogue.server";
import { authorizeDisciplinaManage } from "@/lib/escola/disciplinas";
import { canManageEscolaResources } from "../permissions";
import { type CurriculumKey } from "@/lib/academico/curriculum-presets";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { classIdentityFromName, parseAcademicClassNumber } from "@/lib/academico/class-level";

const CURRICULUM_CLASS_RANGES: Record<CurriculumKey, { min: number; max: number }> = {
  pre_escolar: { min: 0, max: 0 },
  primario_generico: { min: 1, max: 6 },
  esg_ciclo1: { min: 7, max: 9 },
  esg_puniv_cfb: { min: 10, max: 12 },
  esg_puniv_cej: { min: 10, max: 12 },
  esg_puniv_cch: { min: 10, max: 12 },
  esg_puniv_artes: { min: 10, max: 12 },
  tec_contabilidade: { min: 10, max: 13 },
  tec_informatica_gestao: { min: 10, max: 13 },
  tec_recursos_humanos: { min: 10, max: 13 },
  tec_secretariado: { min: 10, max: 13 },
  tec_comunicacao_social: { min: 10, max: 13 },
  tec_financas: { min: 10, max: 13 },
  tec_comercio: { min: 10, max: 13 },
  tec_saude_analises: { min: 10, max: 13 },
  tec_saude_enfermagem: { min: 10, max: 13 },
  tec_saude_estomatologia: { min: 10, max: 13 },
  tec_saude_farmacia: { min: 10, max: 13 },
  tec_saude_fisioterapia: { min: 10, max: 13 },
  tec_saude_nutricao: { min: 10, max: 13 },
  tec_saude_radiologia: { min: 10, max: 13 },
  tec_construcao_civil: { min: 10, max: 13 },
  tec_energia_eletrica: { min: 10, max: 13 },
  tec_mecanica_manut: { min: 10, max: 13 },
  tec_informatica_sistemas: { min: 10, max: 13 },
  tec_desenhador_projectista: { min: 10, max: 13 },
  tec_energias_renovaveis: { min: 10, max: 13 },
  tec_electronica_telecom: { min: 10, max: 13 },
  tec_electronica_automacao: { min: 10, max: 13 },
  tec_geologia_petroleo: { min: 10, max: 13 },
  tec_perfuracao_producao: { min: 10, max: 13 },
  tec_minas: { min: 10, max: 13 },
  tec_producao_metalomecanica: { min: 10, max: 13 },
  tec_informatica: { min: 10, max: 13 },
  tec_gestao_sistemas: { min: 10, max: 13 },
};

const normalizeClasseLabel = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

// GET /api/escolas/[id]/classes
// Lista classes da escola (usa service role com autorização)
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  try {
    const url = new URL(_req.url);
    const cursoId = url.searchParams.get('curso_id');
    const limitParam = url.searchParams.get('limit');
    const cursor = url.searchParams.get('cursor');
    const limit = limitParam ? Number(limitParam) : undefined;
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 });

    const userEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, escolaId);
    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 });
    }

    const actor=await resolveStructureCatalogueActor(supabase as any,userEscolaId,user.id);
    if(actor==="denied")return NextResponse.json({ok:false,error:"Sem permissão"},{status:403});
    if(actor==="pedagogical")return readPedagogicalStructurePage(supabase as any,userEscolaId,"classes",cursoId,cursor,limit);
    const allowed = await canManageEscolaResources(supabase as any, userEscolaId, user.id);
    if (!allowed) return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 });

    let rows: any[] = [];
    {
      let query = (supabase as any)
        .from('classes')
        .select('id, nome, numero, descricao, ordem, nivel, curso_id, ano_letivo_id, turno, carga_horaria_semanal, min_disciplinas_core')
        .eq('escola_id', userEscolaId);

      if (cursoId) query = query.eq('curso_id', cursoId);

      if (cursor) {
        const [cursorOrdem, cursorId] = cursor.split(',');
        if (cursorOrdem && cursorId) {
          query = query.or(`ordem.gt.${cursorOrdem},and(ordem.eq.${cursorOrdem},id.gt.${cursorId})`);
        }
      }

      query = applyKf2ListInvariants(query, {
        limit,
        defaultLimit: limit ? undefined : 50,
        order: [
          { column: 'ordem', ascending: true },
          { column: 'id', ascending: true },
        ],
      });

      const { data, error } = await query;
      
      if (error) throw error;
      rows = data || [];
    }

      const payload = rows.map((r: any) => ({
      id: r.id,
      nome: r.nome,
      numero: r.numero ?? null,
      descricao: r.descricao ?? undefined,
      ordem: r.ordem ?? 0,
      nivel: r.nivel ?? undefined,
      curso_id: r.curso_id ?? undefined,
      ano_letivo_id: r.ano_letivo_id ?? undefined,
      turno: r.turno ?? undefined,
      carga_horaria_semanal: r.carga_horaria_semanal ?? undefined,
      min_disciplinas_core: r.min_disciplinas_core ?? undefined,
    }));

    const pageLimit = limit ?? 50;
    const last = rows[rows.length - 1];
    const nextCursor = rows.length === pageLimit && last ? `${last.ordem},${last.id}` : null;
    return NextResponse.json({ ok: true, data: payload, next_cursor: nextCursor });
  } catch (e: any) {
    const failure = academicReadError(e);
    if (failure) return NextResponse.json({ ok: false, error: failure.message, code: failure.code }, { status: failure.status });
    const rawMessage =
      e?.message || e?.error || (typeof e === 'string' ? e : null);
    const fallbackMessage = (() => {
      if (rawMessage) return rawMessage;
      try {
        return JSON.stringify(e);
      } catch {
        return 'Erro inesperado';
      }
    })();

    return NextResponse.json(
      {
        ok: false,
        error: fallbackMessage,
        details: e?.details ?? null,
        hint: e?.hint ?? null,
        code: e?.code ?? null,
      },
      { status: 500 }
    );
  }
}

// POST /api/escolas/[id]/classes
// Cria uma nova classe na escola (usa service role com autorização)
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  try {
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 });

    const userEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, escolaId);
    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 });
    }

    const allowed = (await authorizeDisciplinaManage(supabase as any,userEscolaId,user.id)).allowed;
    if (!allowed) return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    
    // [SCHEMA] Adicionei curso_id pois é necessário para a unicidade
    const schema = z.object({
      nome: z.string().trim().min(1),
      nivel: z.string().trim().nullable().optional(),
      descricao: z.string().trim().nullable().optional(),
      curso_id: z.string().uuid(),
      ordem: z.number().optional(),
      ano_letivo_id: z.string().uuid().nullable().optional(),
      turno: z.enum(['M', 'T', 'N']).nullable().optional(),
      carga_horaria_semanal: z.number().int().positive().nullable().optional(),
      min_disciplinas_core: z.number().int().min(0).nullable().optional(),
    });

    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      const msg = parsed.error.issues?.[0]?.message || 'Dados inválidos';
      return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    }

    // A classe numerada tem a sua ordem académica canónica, não uma posição
    // arbitrária no menu. Pré-Escolar não recebe numero=0 (DB aceita 1..13).
    const classIdentity = classIdentityFromName(parsed.data.nome);
    const classNum = parseAcademicClassNumber(parsed.data.nome);
    let ordem = classIdentity.ordem ?? parsed.data.ordem;
    if (ordem === undefined) {
      ordem = 1;
      try {
        const { data } = await (supabase as any)
          .from('classes')
          .select('ordem')
          .eq('escola_id', userEscolaId)
          .order('ordem', { ascending: false })
          .limit(1);
        const top = (data || [])[0] as any;
        ordem = Number(top?.ordem || 0) + 1;
      } catch {}
    }

    const payload: any = {
      escola_id: userEscolaId,
      nome: parsed.data.nome,
      ordem,
      numero: classIdentity.numero,
      curso_id: parsed.data.curso_id,
    };
    if (parsed.data.nivel !== undefined) payload.nivel = parsed.data.nivel;
    if (parsed.data.descricao !== undefined) payload.descricao = parsed.data.descricao;
    if (parsed.data.ano_letivo_id !== undefined) payload.ano_letivo_id = parsed.data.ano_letivo_id;
    if (parsed.data.turno !== undefined) payload.turno = parsed.data.turno;
    if (parsed.data.carga_horaria_semanal !== undefined) payload.carga_horaria_semanal = parsed.data.carga_horaria_semanal;
    if (parsed.data.min_disciplinas_core !== undefined) payload.min_disciplinas_core = parsed.data.min_disciplinas_core;

    const { data: cursoInfo, error: cursoErr } = await (supabase as any)
      .from("cursos")
      .select("id, curriculum_key, course_code")
      .eq("id", parsed.data.curso_id)
      .eq("escola_id", userEscolaId)
      .maybeSingle();

    if (cursoErr) {
      return NextResponse.json({ ok: false, error: cursoErr.message }, { status: 400 });
    }

    if (!cursoInfo) {
      return NextResponse.json({ ok: false, error: "Curso não encontrado para validar classe." }, { status: 404 });
    }

    if (cursoInfo.curriculum_key) {
      if (!classNum) {
        const { data: presetSubjects, error: presetSubjectsErr } = await (supabase as any)
          .from("curriculum_preset_subjects")
          .select("grade_level")
          .eq("preset_id", cursoInfo.curriculum_key);

        if (presetSubjectsErr) {
          return NextResponse.json({ ok: false, error: presetSubjectsErr.message }, { status: 400 });
        }

        const requestedClass = normalizeClasseLabel(parsed.data.nome);
        const allowedNamedClass = (presetSubjects || []).some(
          (row: any) => normalizeClasseLabel(String(row.grade_level ?? "")) === requestedClass
        );

        if (!allowedNamedClass) {
          return NextResponse.json(
            { ok: false, error: "Classe inválida para curso com currículo definido." },
            { status: 400 }
          );
        }
      } else {
        const { data: presetCatalog } = await (supabase as any)
          .from("curriculum_presets")
          .select("class_min, class_max")
          .eq("id", cursoInfo.curriculum_key)
          .maybeSingle();

        const range =
          presetCatalog?.class_min !== null &&
          presetCatalog?.class_min !== undefined &&
          presetCatalog?.class_max !== null &&
          presetCatalog?.class_max !== undefined
            ? { min: presetCatalog.class_min, max: presetCatalog.class_max }
            : CURRICULUM_CLASS_RANGES[cursoInfo.curriculum_key as CurriculumKey];

        if (!range || classNum < range.min || classNum > range.max) {
          return NextResponse.json(
            { ok: false, error: `Classe fora do intervalo permitido (${range?.min}ª–${range?.max}ª).` },
            { status: 400 }
          );
        }
      }
    }

    const { data: ins, error } = await (supabase as any)
      .from('classes')
      .insert(payload)
      .select('id, nome, numero, nivel, descricao, ordem, curso_id')
      .single();

    if (error) {
      // [BLINDAGEM] Tratamento de erro de chave duplicada
      if (error.code === '23505') {
        return NextResponse.json(
          { ok: false, error: `A classe "${parsed.data.nome}" já existe para este curso.` },
          { status: 409 } // Conflict
        );
      }
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, data: ins });
  } catch (e: any) {
    const rawMessage =
      e?.message || e?.error || (typeof e === 'string' ? e : null);
    const fallbackMessage = (() => {
      if (rawMessage) return rawMessage;
      try {
        return JSON.stringify(e);
      } catch {
        return 'Erro inesperado';
      }
    })();

    return NextResponse.json(
      {
        ok: false,
        error: fallbackMessage,
        details: e?.details ?? null,
        hint: e?.hint ?? null,
        code: e?.code ?? null,
      },
      { status: 500 }
    );
  }
}

// PATCH: one authenticated, atomic class-definition batch for the exact DP role.
// The approved writer rechecks institutional/polo scope, CAS and references in SQL.
export async function PATCH(req:NextRequest,context:{params:Promise<{id:string}>}){
  const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
  try{
    const {id:school}=await context.params;
    if(!z.string().uuid().safeParse(school).success)return reply({ok:false,error:"Escola inválida."},400);
    const db=await createRouteClient();
    const {data:auth,error:authError}=await db.auth.getUser();
    if(authError||!auth?.user)return reply({ok:false,error:"Sessão expirada."},401);
    const schoolId=await resolveEscolaIdForUser(db as any,auth.user.id,school);
    if(schoolId!==school)return reply({ok:false,error:"Sem permissão."},403);
    const authority=await readInstitutionalAuthority(db as any,schoolId,auth.user.id);
    if(!canUsePedagogicalClassDefinitions(authority))return reply({ok:false,error:"Edição de classes indisponível."},403);
    const parsed=classDefinitionBatchSchema.safeParse(await req.json().catch(()=>null));
    if(!parsed.success)return reply({ok:false,error:parsed.error.issues[0]?.message||"Dados inválidos."},400);
    const {data,error}=await db.rpc("klasse_pedagogical_class_definitions_save_v1" as never,{
      p_school:schoolId,p_course:parsed.data.curso_id,p_rows:parsed.data.rows,
    } as never);
    if(error){
      if(error.code==="42501")return reply({ok:false,error:"Sem permissão para alterar a estrutura da escola."},403);
      if(error.code==="PT409"||error.code==="23505"||error.code==="40001")return reply({ok:false,error:"As classes foram alteradas ou já têm vínculos. Actualize a listagem."},409);
      if(error.code==="22023"||error.code==="22P02"||error.code==="23514")return reply({ok:false,error:"Classe ou turno inválido para o curso."},400);
      return reply({ok:false,error:"Não foi possível confirmar a gravação."},503);
    }
    const result=data as unknown as {ok?:boolean;data?:unknown[]}|null;
    if(result?.ok!==true||!Array.isArray(result.data)||result.data.length!==parsed.data.rows.length)
      return reply({ok:false,error:"Não foi possível confirmar a gravação."},503);
    return reply(result);
  }catch{
    return reply({ok:false,error:"Não foi possível confirmar a gravação."},503);
  }
}
