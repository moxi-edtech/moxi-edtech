import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizeDisciplinaManage } from "@/lib/escola/disciplinas";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { ensureEditableCurriculoForClass } from "@/lib/curriculo/ensureEditableCurriculoForClass";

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

async function authorize(requestedEscolaId: string) {
  const supabase = await createRouteClient();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user) return { ok: false as const, status: 401, error: "Não autenticado" };

  const resolvedEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId);
  if (!resolvedEscolaId) {
    return { ok: false as const, status: 403, error: "Sem permissão" };
  }

  const authz = await authorizeDisciplinaManage(supabase as any, resolvedEscolaId, user.id);
  if (!authz.allowed) return { ok: false as const, status: 403, error: authz.reason || 'Sem permissão' };
  return { ok: true as const, supabase, resolvedEscolaId };
}

// PUT /api/escolas/[id]/disciplinas/[disciplinaId]
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; disciplinaId: string }> }
) {
  const { id: escolaId, disciplinaId } = await params;
  const authz = await authorize(escolaId);
  if (!authz.ok) return NextResponse.json({ ok: false, error: authz.error }, { status: authz.status });
  const { supabase } = authz;
  const resolvedEscolaId = authz.resolvedEscolaId;

  try {
    const raw = await req.json();
    const schema = z.object({
      expected_ano_letivo_id: z.string().uuid().optional(),
      expected_curriculo_id: z.string().uuid().optional(),
      prepare_load_draft: z.boolean().optional(),
      nome: z.string().trim().min(1).optional(),
      tipo: z.enum(['core','eletivo']).optional(),
      curso_id: z.string().uuid().nullable().optional(),
      classe_id: z.string().uuid().nullable().optional(),
      descricao: z.string().trim().nullable().optional(),
      sigla: z.string().trim().nullable().optional(),
      is_avaliavel: z.boolean().optional(),
      conta_para_media_med: z.boolean().nullable().optional(),
      area: z.string().trim().nullable().optional(),
      carga_horaria: z.number().int().nullable().optional(),
      ordem: z.number().int().nullable().optional(),
      carga_horaria_semanal: z.number().int().positive().nullable().optional(),
      classificacao: z.enum(['core', 'complementar', 'optativa']).nullable().optional(),
      grupo_opcao_turma: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).nullable().optional(),
      periodos_ativos: z.array(z.number().int()).nullable().optional(),
      entra_no_horario: z.boolean().nullable().optional(),
      avaliacao_mode: z.enum(['inherit_school', 'custom', 'inherit_disciplina']).nullable().optional(),
      avaliacao_modelo_id: z.string().uuid().nullable().optional(),
      avaliacao_disciplina_id: z.string().uuid().nullable().optional(),
      modelo_excecao_id: z.string().uuid().nullable().optional(),
    });
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      const msg = parsed.error.issues?.[0]?.message || 'Dados inválidos';
      return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    }

    const { data: cmRow, error: cmError } = await (supabase as any)
      .from('curso_matriz')
      .select('id, disciplina_id, classe_id, curso_id, obrigatoria, carga_horaria, ordem, curso_curriculo_id, curriculo:curso_curriculos(id,status,curso_id,ano_letivo_id,version), carga_horaria_semanal, classificacao, grupo_opcao_turma, periodos_ativos, entra_no_horario, avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id, modelo_excecao_id, conta_para_media_med')
      .eq('escola_id', resolvedEscolaId)
      .eq('id', disciplinaId)
      .maybeSingle();

    if (cmError) return NextResponse.json({ ok: false, error: 'Não foi possível consultar a disciplina.' }, { status: 503 });
    if (!cmRow?.id || !cmRow?.disciplina_id || !cmRow?.classe_id || !cmRow?.curso_id) {
      return NextResponse.json({ ok: false, error: 'Disciplina não encontrada.' }, { status: 404 });
    }

    // Contextual resolution edits an existing draft only, not the shared catalog or a historical version.
    const scopedDraft = parsed.data.expected_ano_letivo_id !== undefined || parsed.data.expected_curriculo_id !== undefined;
    if (parsed.data.prepare_load_draft && (!scopedDraft || Object.keys(raw).some(k=>!["expected_ano_letivo_id","expected_curriculo_id","prepare_load_draft","carga_horaria_semanal","carga_horaria"].includes(k)))) return NextResponse.json({ok:false,error:"Alteração contextual inválida."},{status:400});
    if (scopedDraft) {
      if (!parsed.data.expected_ano_letivo_id || !parsed.data.expected_curriculo_id ||
          cmRow.curriculo?.status !== (parsed.data.prepare_load_draft ? "published" : "draft") ||
          cmRow.curriculo?.ano_letivo_id !== parsed.data.expected_ano_letivo_id ||
          cmRow.curso_curriculo_id !== parsed.data.expected_curriculo_id ||
          ["nome","sigla","is_avaliavel","area","curso_id","classe_id"].some(k=>Object.prototype.hasOwnProperty.call(parsed.data,k))) {
        return NextResponse.json({ok:false,error:"O rascunho mudou ou a alteração não pertence à classe seleccionada."},{status:409});
      }
      const {data:year,error:yearError}=await supabase.from("anos_letivos").select("id").eq("escola_id",resolvedEscolaId)
        .eq("id",parsed.data.expected_ano_letivo_id).eq("ativo",true).maybeSingle();
      if(yearError||!year)return NextResponse.json({ok:false,error:"Ano lectivo indisponível."},{status:409});
    }

    const disciplinaCatalogoId = cmRow?.disciplina_id ?? disciplinaId;

    // A class edit must never change the identity shared by other classes or historic records.
    const { data: catalogue, error: catalogueError } = await (supabase as any)
      .from('disciplinas_catalogo').select('id,nome,sigla,is_avaliavel,area')
      .eq('id', disciplinaCatalogoId).eq('escola_id', resolvedEscolaId).maybeSingle();
    if (catalogueError || !catalogue) return NextResponse.json({ ok: false, error: 'Não foi possível confirmar a disciplina.' }, { status: 409 });
    const identity = { nome: parsed.data.nome, sigla: parsed.data.sigla, is_avaliavel: parsed.data.is_avaliavel, area: parsed.data.area };
    if (Object.entries(identity).some(([key, value]) => value !== undefined && value !== catalogue[key])) {
      return NextResponse.json({ ok: false, code: 'DISCIPLINA_CATALOGO_PARTILHADO', error: 'Para alterar a identidade da disciplina, utilize Substituir no currículo da classe.' }, { status: 409 });
    }
    if (cmRow.curriculo?.status === 'archived') return NextResponse.json({ ok: false, error: 'Este currículo está arquivado.' }, { status: 409 });

    let targetMatrizId = cmRow?.id ?? null;
    if (cmRow?.curriculo?.status === 'published' || !cmRow?.curso_curriculo_id) {
      const { draftCurriculoId } = await ensureEditableCurriculoForClass({
        supabase: supabase as any,
        escolaId: resolvedEscolaId,
        cursoId: String(cmRow.curso_id),
        classeId: String(cmRow.classe_id),
        anoLetivoId: cmRow?.curriculo?.ano_letivo_id ?? null,
      });

      const { data: draftRow, error: draftRowError } = await (supabase as any)
        .from('curso_matriz')
        .select('id')
        .eq('escola_id', resolvedEscolaId)
        .eq('curso_curriculo_id', draftCurriculoId)
        .eq('disciplina_id', cmRow.disciplina_id)
        .eq('classe_id', cmRow.classe_id)
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (draftRowError) {
        return NextResponse.json({ ok: false, error: draftRowError.message }, { status: 400 });
      }

      if (draftRow?.id) {
        targetMatrizId = draftRow.id;
      } else if (!cmRow?.curso_curriculo_id) {
        const { error: migrateLegacyError } = await (supabase as any)
          .from('curso_matriz')
          .update({ curso_curriculo_id: draftCurriculoId })
          .eq('id', cmRow.id)
          .eq('escola_id', resolvedEscolaId);

        if (migrateLegacyError) {
          return NextResponse.json({ ok: false, error: migrateLegacyError.message }, { status: 400 });
        }
        targetMatrizId = cmRow.id;
      } else {
        return NextResponse.json({ ok: false, error: 'Falha ao preparar rascunho para edição.' }, { status: 409 });
      }
    }
    if (targetMatrizId) {
      const matrizUpdates: Record<string, any> = {};
      const modeloExcecaoId = parsed.data.modelo_excecao_id
        ?? (parsed.data.avaliacao_mode === 'custom'
          ? parsed.data.avaliacao_modelo_id ?? null
          : undefined);
      if (parsed.data.tipo !== undefined) {
        matrizUpdates.obrigatoria = parsed.data.tipo === 'core';
        if (parsed.data.classificacao === undefined) {
          matrizUpdates.classificacao = parsed.data.tipo === 'core' ? 'core' : 'complementar';
        }
      }
      if (parsed.data.carga_horaria !== undefined) matrizUpdates.carga_horaria = parsed.data.carga_horaria;
      if (parsed.data.ordem !== undefined) matrizUpdates.ordem = parsed.data.ordem;
      if (parsed.data.carga_horaria_semanal !== undefined) {
        matrizUpdates.carga_horaria_semanal = parsed.data.carga_horaria_semanal;
      }
      if (parsed.data.conta_para_media_med !== undefined) {
        matrizUpdates.conta_para_media_med = parsed.data.conta_para_media_med;
      }
      if (parsed.data.classificacao !== undefined) {
        matrizUpdates.classificacao = parsed.data.classificacao;
        if (parsed.data.classificacao === 'core') matrizUpdates.obrigatoria = true;
        if (parsed.data.classificacao === 'optativa') matrizUpdates.obrigatoria = false;
      }
      if (parsed.data.grupo_opcao_turma !== undefined) matrizUpdates.grupo_opcao_turma = parsed.data.grupo_opcao_turma;
      if (parsed.data.grupo_opcao_turma) {
        matrizUpdates.classificacao = 'optativa';
        matrizUpdates.obrigatoria = false;
      }
      if (parsed.data.periodos_ativos !== undefined) matrizUpdates.periodos_ativos = parsed.data.periodos_ativos;
      if (parsed.data.entra_no_horario !== undefined) matrizUpdates.entra_no_horario = parsed.data.entra_no_horario;
      if (parsed.data.avaliacao_mode !== undefined) matrizUpdates.avaliacao_mode = parsed.data.avaliacao_mode;
      if (parsed.data.avaliacao_modelo_id !== undefined || modeloExcecaoId !== undefined) {
        matrizUpdates.avaliacao_modelo_id = parsed.data.avaliacao_modelo_id ?? modeloExcecaoId ?? null;
      }
      if (parsed.data.avaliacao_disciplina_id !== undefined) {
        matrizUpdates.avaliacao_disciplina_id = parsed.data.avaliacao_disciplina_id;
      }
      if (parsed.data.modelo_excecao_id !== undefined || modeloExcecaoId !== undefined) {
        matrizUpdates.modelo_excecao_id = parsed.data.modelo_excecao_id ?? modeloExcecaoId ?? null;
      }

      const statusCompletude = resolveStatusCompletude({
        carga_horaria_semanal:
          parsed.data.carga_horaria_semanal ?? cmRow?.carga_horaria_semanal ?? null,
        classificacao: parsed.data.classificacao ?? cmRow?.classificacao ?? null,
        periodos_ativos: parsed.data.periodos_ativos ?? cmRow?.periodos_ativos ?? null,
        entra_no_horario: parsed.data.entra_no_horario ?? cmRow?.entra_no_horario ?? null,
        avaliacao_mode: parsed.data.avaliacao_mode ?? cmRow?.avaliacao_mode ?? null,
        avaliacao_modelo_id: parsed.data.avaliacao_modelo_id ?? cmRow?.avaliacao_modelo_id ?? null,
        avaliacao_disciplina_id:
          parsed.data.avaliacao_disciplina_id ?? cmRow?.avaliacao_disciplina_id ?? null,
        modelo_excecao_id: parsed.data.modelo_excecao_id ?? cmRow?.modelo_excecao_id ?? null,
      });
      matrizUpdates.status_completude = statusCompletude;

      if (Object.keys(matrizUpdates).length > 0) {
        const { data: updated, error: matrizErr } = await (supabase as any)
          .from('curso_matriz')
          .update(matrizUpdates)
          .eq('id', targetMatrizId)
          .eq('escola_id', resolvedEscolaId).select('id').maybeSingle();
        if (matrizErr || !updated) return NextResponse.json({ ok: false, error: 'Não foi possível actualizar a disciplina. Reveja o currículo.' }, { status: 409 });
      }
    }

    const { data, error } = await (supabase as any)
      .from('disciplinas_catalogo')
      .select('id, nome, sigla, is_avaliavel, area')
      .eq('id', disciplinaCatalogoId)
      .eq('escola_id', resolvedEscolaId)
      .maybeSingle();
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    const payload = {
      ...(data || {}),
      tipo: parsed.data.tipo ?? (cmRow ? (cmRow.obrigatoria ? 'core' : 'eletivo') : undefined),
      carga_horaria: parsed.data.carga_horaria ?? cmRow?.carga_horaria ?? undefined,
      ordem: parsed.data.ordem ?? cmRow?.ordem ?? undefined,
    };
    return NextResponse.json({ ok: true, data: payload });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Erro inesperado';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

// DELETE /api/escolas/[id]/disciplinas/[disciplinaId]
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; disciplinaId: string }> }
) {
  const { id: escolaId, disciplinaId } = await params;
  const authz = await authorize(escolaId);
  if (!authz.ok) {
    return NextResponse.json({ ok: false, error: authz.error }, { status: authz.status });
  }
  const { supabase } = authz;
  const resolvedEscolaId = authz.resolvedEscolaId;

  try {
    const { data: cmRow, error: cmError } = await (supabase as any)
      .from('curso_matriz')
      .select('id, disciplina_id, classe_id, curso_id, curso_curriculo_id, curriculo:curso_curriculos(status,ano_letivo_id)')
      .eq('escola_id', resolvedEscolaId)
      .eq('id', disciplinaId)
      .maybeSingle();

    if (cmError) return NextResponse.json({ ok: false, error: 'Não foi possível consultar a disciplina.' }, { status: 503 });
    if (cmRow?.id) {
      if (cmRow.curriculo?.status === 'archived') return NextResponse.json({ ok: false, error: 'Este currículo está arquivado.' }, { status: 409 });
      let targetDeleteId = cmRow.id;

      if (cmRow?.curriculo?.status === 'published' || !cmRow?.curso_curriculo_id) {
        const { draftCurriculoId } = await ensureEditableCurriculoForClass({
          supabase: supabase as any,
          escolaId: resolvedEscolaId,
          cursoId: String(cmRow.curso_id),
          classeId: String(cmRow.classe_id),
          anoLetivoId: cmRow?.curriculo?.ano_letivo_id ?? null,
        });

        const { data: draftRow, error: draftRowError } = await (supabase as any)
          .from('curso_matriz')
          .select('id')
          .eq('escola_id', resolvedEscolaId)
          .eq('curso_curriculo_id', draftCurriculoId)
          .eq('disciplina_id', cmRow.disciplina_id)
          .eq('classe_id', cmRow.classe_id)
          .order('id', { ascending: true })
          .limit(1)
          .maybeSingle();

        if (draftRowError) {
          return NextResponse.json({ ok: false, error: draftRowError.message }, { status: 400 });
        }

        if (draftRow?.id) {
          targetDeleteId = draftRow.id;
        } else if (!cmRow?.curso_curriculo_id) {
          const { error: migrateLegacyError } = await (supabase as any)
            .from('curso_matriz')
            .update({ curso_curriculo_id: draftCurriculoId })
            .eq('id', cmRow.id)
            .eq('escola_id', resolvedEscolaId);

          if (migrateLegacyError) {
            return NextResponse.json({ ok: false, error: migrateLegacyError.message }, { status: 400 });
          }
          targetDeleteId = cmRow.id;
        } else {
          return NextResponse.json({ ok: false, error: 'Falha ao preparar rascunho para remoção.' }, { status: 409 });
        }
      }

      const { data: deleted, error } = await (supabase as any)
        .from('curso_matriz')
        .delete()
        .eq('id', targetDeleteId)
        .eq('escola_id', resolvedEscolaId).select('id').maybeSingle();
      if (!deleted && !error) return NextResponse.json({ ok: false, error: 'A disciplina mudou. Actualize o currículo.' }, { status: 409 });
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true });
    }

    // Catalogue deletion is not a class curriculum operation. Other consumers
    // (historic grades, equivalences, timetable and evaluation inheritance)
    // can reference a catalogue identity without a matrix row visible here.
    return NextResponse.json({ ok: false, code: 'DISCIPLINA_CATALOGO_PARTILHADO',
      error: 'Seleccione a disciplina na classe para a remover do currículo.' }, { status: 409 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Erro inesperado';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
