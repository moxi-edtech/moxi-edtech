import { authorizeCurriculumOperation } from "@/lib/escola/disciplinas";
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { supabaseServerTyped } from '@/lib/supabaseServer';
import { emitirEvento } from '@/lib/eventos/emitirEvento';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { type CurriculumKey } from '@/lib/academico/curriculum-apply';
import { CURRICULUM_PRESETS_META } from '@/lib/academico/curriculum-presets';
import { buildInstallPresetSkippedAppliedPayload, ensureCurriculumCourseOffering } from '@/lib/academico/curriculo-operacao';
import type { Database } from '~types/supabase';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const bodySchema = z.object({
  presetKey: z.string().min(1),
  ano_letivo_id: z.string().uuid().optional(),
  customData: z
    .object({
      label: z.string().min(1),
      associatedPreset: z.string().min(1),
      classes: z.array(z.string()).optional(),
      subjects: z.array(z.string()).optional(),
    })
    .optional(),
  advancedConfig: z
    .object({
      classes: z.array(z.string()),
      subjects: z.array(z.string()),
      matrix: z.record(z.boolean()),
      turnos: z.object({ manha: z.boolean(), tarde: z.boolean(), noite: z.boolean() }),
      cargaByClass: z.record(z.number()).optional(),
      subjectOptionsByPresetId: z.record(z.object({
        classification: z.enum(['core', 'complementar', 'optativa']),
        group: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).nullable().optional(),
      }).strict()).optional(),
    })
    .optional(),
  options: z
    .object({
      autoPublish: z.boolean().default(false),
      generateTurmas: z.boolean().default(true),
    })
    .optional()
    .default({ autoPublish: false, generateTurmas: true }),
});

function isMissingOrchestratorFunction(err: { message?: string | null; code?: string | null } | null): boolean {
  if (!err) return false;
  const code = String(err.code ?? '');
  const message = String(err.message ?? '').toLowerCase();
  return (
    code === '42883' ||
    message.includes('curriculo_install_orchestrated') ||
    (message.includes('curriculo_publish') && message.includes('is not unique'))
  );
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 });
    }

    const resolvedEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId);
    if (!resolvedEscolaId) {
      return NextResponse.json({ ok: false, error: 'Acesso negado a esta escola.' }, { status: 403 });
    }

    const authz = await authorizeCurriculumOperation(supabase as any, resolvedEscolaId, user.id, "install");
    if (!authz.allowed) return NextResponse.json({ ok: false, error: "Sem permissão para esta operação curricular." }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Dados inválidos.', issues: parsed.error.issues }, { status: 400 });
    }

    const { presetKey, ano_letivo_id, customData, advancedConfig, options } = parsed.data;
    const effectiveAnoLetivoId = ano_letivo_id ?? null;
    const { data: anoLetivo, error: anoError } = await (effectiveAnoLetivoId
      ? supabase
          .from('anos_letivos')
          .select('id, ano, ativo')
          .eq('escola_id', resolvedEscolaId)
          .eq('id', effectiveAnoLetivoId)
          .maybeSingle()
      : supabase
          .from('anos_letivos')
          .select('id, ano, ativo')
          .eq('escola_id', resolvedEscolaId)
          .order('ativo', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle());

    if (anoError || !anoLetivo?.id) {
      return NextResponse.json({ ok: false, error: 'Ano letivo não encontrado.', message: 'Ano letivo não encontrado.' }, { status: 400 });
    }

    const { data: presetCatalog } = await (supabase as any)
      .from('curriculum_presets')
      .select('course_code')
      .eq('id', presetKey)
      .maybeSingle();

    const presetMeta = CURRICULUM_PRESETS_META[presetKey as CurriculumKey];
    const courseCode = presetCatalog?.course_code ?? presetMeta?.course_code;
    if (!courseCode) {
      return NextResponse.json({ ok: false, error: 'Preset inválido.', message: 'Preset inválido.' }, { status: 400 });
    }

    // The installer holds its transaction-scoped lock inside the RPC.
    // A separate REST request cannot retain that lock.
    const orchestratorIdempotencyKey = req.headers.get('Idempotency-Key') ?? randomUUID();
    const { data: orchestratedDataRaw, error: orchestratedError } = await (supabase as any).rpc(
      'curriculo_install_orchestrated',
      {
        p_escola_id: resolvedEscolaId,
        p_preset_key: presetKey,
        p_ano_letivo_id: anoLetivo.id,
        p_auto_publish: options.autoPublish,
        p_generate_turmas: options.generateTurmas,
        p_custom_data: customData ?? null,
        p_advanced_config: advancedConfig ?? null,
        p_idempotency_key: orchestratorIdempotencyKey,
      },
    );

    if (orchestratedError && !isMissingOrchestratorFunction(orchestratedError)) {
      const message = orchestratedError.message || 'Falha na operação transacional.';
      return NextResponse.json({
        ok: false,
        error: message,
        message,
        step: 'orchestrator',
      }, { status: 409 });
    }

    if (!orchestratedError) {
      const orchestrated = Array.isArray(orchestratedDataRaw) ? orchestratedDataRaw[0] : orchestratedDataRaw;
      if (orchestrated?.ok === false && orchestrated?.step === 'already_configured') {
        return NextResponse.json({ ...orchestrated, recommended_action: { type: 'review_publish_flow', label: 'Abrir currículo escolar', path: `/escola/${resolvedEscolaId}/admin/configuracoes/turmas` } }, { status: 409 });
      }
      if (orchestrated?.ok === false && orchestrated?.step === 'already_published') {
        const cursoId = orchestrated?.applied?.curso_id;
        if (cursoId) {
          const offering = await ensureCurriculumCourseOffering(
            supabase,
            resolvedEscolaId,
            cursoId,
            presetKey,
          );
          if (offering.error || !offering.offeringId) {
            return NextResponse.json({
              ...orchestrated,
              ok: false,
              code: 'COURSE_OFFERING_NOT_CONFIRMED',
              error: 'Curso existente, mas a associação ao calendário não foi confirmada.',
              step: 'calendar_setup',
              offering_pending: true,
            }, { status: 409 });
          }
        }

        const appliedPayload = buildInstallPresetSkippedAppliedPayload(resolvedEscolaId);
        emitirEvento(supabase, {
          escola_id: resolvedEscolaId,
          tipo: 'curriculo.install_preset_skipped',
          payload: {
            preset_key: presetKey,
            curso_id: orchestrated?.applied?.curso_id ?? null,
            ano_letivo_id: anoLetivo.id,
            reason: (appliedPayload as any).reason,
            reason_code: (appliedPayload as any).reason_code,
          },
          actor_id: user.id,
          actor_role: 'admin',
          entidade_tipo: 'curriculo',
          entidade_id: null,
        }).catch(() => null);

        return NextResponse.json({
          ...orchestrated,
          applied: appliedPayload,
        }, { status: 409 });
      }

      if (orchestrated?.ok !== true) {
        return NextResponse.json({ ...orchestrated, ok: false, error: orchestrated?.error ?? orchestrated?.message ?? 'Instalação não confirmada.' }, { status: 409 });
      }
      const cursoId = orchestrated?.applied?.curso_id;
      if (!cursoId) {
        return NextResponse.json({
          ...orchestrated,
          ok: false,
          partial_failed: true,
          installation_committed: true,
          offering_pending: true,
          code: 'COURSE_OFFERING_NOT_CONFIRMED',
          error: 'Instalação concluída sem curso resolvido para associar a oferta educativa. Consulte o currículo antes de repetir.',
          step: 'calendar_setup',
        }, { status: 409 });
      }

      const offering = await ensureCurriculumCourseOffering(
        supabase,
        resolvedEscolaId,
        cursoId,
        presetKey,
      );
      if (offering.error || !offering.offeringId) {
        return NextResponse.json({
          ...orchestrated,
          ok: false,
          partial_failed: true,
          installation_committed: true,
          offering_pending: true,
          code: 'COURSE_OFFERING_NOT_CONFIRMED',
          error: 'Curso instalado, mas a associação ao calendário não foi confirmada. Consulte o currículo antes de repetir.',
          step: 'calendar_setup',
        }, { status: 409 });
      }

      return NextResponse.json({
        ...orchestrated,
        offering_id: offering.offeringId,
      });
    }

    if (orchestratedError && isMissingOrchestratorFunction(orchestratedError)) {
      console.error('[curriculo.install-preset] RPC curriculo_install_orchestrated indisponível; instalação bloqueada para preservar o fluxo único.');
      return NextResponse.json({
        ok: false,
        code: 'CURRICULUM_ORCHESTRATOR_UNAVAILABLE',
        step: 'orchestrator',
        error: 'A instalação do currículo está temporariamente indisponível. A escola precisa aplicar as migrations académicas antes de tentar novamente.',
        message: 'A instalação do currículo está temporariamente indisponível. Tente novamente após a atualização do sistema.',
      }, { status: 503 });
    }

    return NextResponse.json({ ok: false, code: 'CURRICULUM_ORCHESTRATOR_UNAVAILABLE', error: 'Resultado da instalação não confirmado.' }, { status: 503 });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
