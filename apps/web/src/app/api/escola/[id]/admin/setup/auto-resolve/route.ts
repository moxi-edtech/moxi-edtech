import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseServerTyped } from '@/lib/supabaseServer';
import type { Database } from '~types/supabase';
import {
  buildBaseHorariosPayload,
  summarizeBaseHorarios,
  type PreparedBaseHorarios,
} from '@/lib/horarios/buildBaseHorariosPayload';
import { authenticateSetupRequest, resolveSetupAccess } from '@/lib/api/setupAccess';
import { instrumentSupabaseClient, withRequestTelemetry } from '@/lib/perf/requestTelemetry';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function retryStatus(message: string) {
  return /HORARIO_RETRY|operation in progress|tente novamente/i.test(message) ? 409 : 400;
}

const BodySchema = z.object({
  action: z.enum(['teachers', 'horarios']),
  preview: z.boolean().optional(),
  expected_plan: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

type RouteContext = { params: Promise<{ id: string }> };

export const POST = withRequestTelemetry<RouteContext>(
  'setup/auto-resolve',
  async (req, { params }, telemetry) => {
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = instrumentSupabaseClient(await supabaseServerTyped<Database>(), telemetry);

    telemetry.count('auth');
    const auth = await telemetry.measure('auth', () => authenticateSetupRequest(supabase));
    if (!auth.ok) return auth.response;

    const access = await telemetry.measure('access', () => resolveSetupAccess({
      supabase,
      user: auth.user,
      requestedEscolaId,
      route: '/api/escola/[id]/admin/setup/auto-resolve',
    }));
    if (!access.ok) return access.response;
    const escolaId = access.escolaId;

    const body = await req.json().catch(() => ({}));
    const parsed = BodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Ação inválida.' }, { status: 400 });
    }

    const { action } = parsed.data;
    telemetry.setMeta('action', action);

    if (action === 'teachers') {
      if (parsed.data.preview || parsed.data.expected_plan) return NextResponse.json({ok:false,error:'A preparação de atribuições não está disponível.'},{status:422});
      const { data, error } = await (supabase as any).rpc('auto_assign_school_teachers_by_specialty', {
        p_escola_id: escolaId,
      });

      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }

      return NextResponse.json({
        ok: true,
        message: `Atribuição concluída. ${data?.assigned_count || 0} professores vinculados automaticamente.`,
        details: data?.assignments || [],
      });
    }

    if (action === 'horarios') {
      const prepared = await telemetry.measure('prepare_horarios_rpc', () =>
        (supabase as any).rpc('prepare_base_horarios', { p_escola_id: escolaId }));

      if (prepared.error || !prepared.data?.ok) {
        const message = prepared.error?.message ?? prepared.data?.error ?? 'Não foi possível preparar os horários.';
        return NextResponse.json({ ok: false, error: message }, { status: retryStatus(message) });
      }

      const preparedData = prepared.data as PreparedBaseHorarios;
      const payload = buildBaseHorariosPayload(preparedData);
      telemetry.setMeta('turmas', preparedData.turmas?.length ?? 0);
      telemetry.setMeta('turmas_a_gerar', payload.turmas.length);
      const summary = summarizeBaseHorarios(preparedData, payload);
      // Bind the comparison to the authorized actor and tenant, and sort unstable RPC row order.
      const normalized = payload.turmas.map(t => ({ ...t, items: [...t.items].sort((a,b)=>a.slot_id.localeCompare(b.slot_id)) })).sort((a,b)=>a.turma_id.localeCompare(b.turma_id));
      const plan = createHash('sha256').update(JSON.stringify([auth.user.id, escolaId, normalized, summary.pending, [...summary.review].sort((a,b)=>a.id.localeCompare(b.id))])).digest('hex');
      if (parsed.data.preview) {
        return NextResponse.json({ok:true, plan, summary}, {headers:{'Cache-Control':'no-store'}});
      }
      if (parsed.data.expected_plan && parsed.data.expected_plan !== plan) {
        return NextResponse.json({ok:false,error:'Os dados dos horários mudaram. Prepare novamente antes de confirmar.'},{status:409});
      }


      if (payload.turmas.length === 0) {
        return NextResponse.json({ ok: true, message: summary.pending ? 'Nenhum horário pôde ser preparado. Reveja as turmas pendentes.' : 'Não há turmas por gerar.', details: [] });
      }

      const applied = await telemetry.measure('apply_horarios_rpc', () =>
        (supabase as any).rpc('apply_base_horarios_bulk', {
          p_escola_id: escolaId,
          p_payload: payload,
        }));

      if (applied.error || !applied.data?.ok) {
        const message = applied.error?.message ?? applied.data?.error ?? 'Não foi possível gerar os horários.';
        return NextResponse.json({ ok: false, error: message }, { status: retryStatus(message) });
      }

      const names = new Map(payload.turmas.map((turma) => [turma.turma_id, turma.nome]));
      const details = ((applied.data.details ?? []) as Array<{ turma_id: string; status: string }>)
        .filter((detail) => detail.status === 'generated')
        .map((detail) => names.get(detail.turma_id))
        .filter((name): name is string => Boolean(name));
      telemetry.setMeta('turmas_geradas', Number(applied.data.generated ?? 0));

      return NextResponse.json({
        ok: true,
        message: `Quadro de horários gerado e publicado para ${applied.data.generated ?? 0} turmas.`,
        details,
      });
    }

    return NextResponse.json({ ok: false, error: 'Ação não suportada.' }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro interno';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
  },
);
