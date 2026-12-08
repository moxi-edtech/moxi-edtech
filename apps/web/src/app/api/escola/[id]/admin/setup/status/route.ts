// @kf2 allow-scan
import { NextResponse } from 'next/server';
import { supabaseServerTyped } from '@/lib/supabaseServer';
import { assertEscolaAccessAndPermissions } from '@/lib/api/assertEscolaAccessAndPermissions';
import { PAPEL_GROUP_ESCOLA_ADMIN_SETUP } from '@/lib/permissions';
import type { Database } from '~types/supabase';
import { loadSchoolSetup } from '@/lib/api/loadSchoolSetup';
import { applyKf2ListInvariants } from '@/lib/kf2';
import { instrumentSupabaseClient, withRequestTelemetry } from '@/lib/perf/requestTelemetry';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type RouteContext = { params: Promise<{ id: string }> };

export const GET = withRequestTelemetry<RouteContext>(
  'setup/status',
  async (request, { params }, telemetry) => {
    try {
      const { id: requestedEscolaId } = await params;
      const supabase = instrumentSupabaseClient(await supabaseServerTyped<Database>(), telemetry);

      telemetry.count('auth');
      const auth = await telemetry.measure('auth', async (): Promise<{ response: Response } | { user: { id: string } }> => {
        const { data: { user } } = await supabase.auth.getUser();
        return user ? { user } : { response: NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 }) };
      });
      if ('response' in auth) return auth.response;

      const access = await telemetry.measure('access', async (): Promise<{ response: Response } | { escolaId: string }> => {
        const result = await assertEscolaAccessAndPermissions({
          client: supabase as any,
          userId: auth.user.id,
          requestedEscolaId,
          allowedPapels: PAPEL_GROUP_ESCOLA_ADMIN_SETUP,
          route: '/api/escola/[id]/admin/setup/status',
        });
        if (!result.ok) {
          return { response: NextResponse.json({ ok: false, error: result.error, code: result.code }, { status: result.status }) };
        }
        return { escolaId: result.escolaId };
      });
      if ('response' in access) return access.response;

      const userEscolaId = access.escolaId;
      const loaded = await telemetry.measure('loader', () =>
        loadSchoolSetup(supabase, userEscolaId, new URL(request.url).searchParams.get("ano"), telemetry));
      if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: loaded.status });
      const { anoLetivo: anoLetivoAtivo, requestedYear, onboardingFinalizado, needsAcademicSetup, state: stateData, operationalReadiness, readinessUnavailable, progress: progressPercent } = loaded;

      if (!anoLetivoAtivo) {
        return NextResponse.json({ ok: true, data: {
          escola_id: userEscolaId,
          has_ano_letivo_ativo: false,
          has_3_trimestres: false,
          has_curriculo_published: false,
          has_turmas_no_ano: false,
          ano_letivo_ok: false,
          periodos_ok: false,
          avaliacao_ok: false,
          frequencia_ok: false,
          avaliacao_frequencia_ok: false,
          curriculo_ok: false,
          turmas_ok: false,
          progress_percent: 0,
          modelo_avaliacao: '',
          onboarding_finalizado: onboardingFinalizado,
          needs_academic_setup: needsAcademicSetup,
          operational_readiness: null,
          operational_readiness_unavailable: false,
        } }, { status: 200 });
      }

      const badges = stateData?.badges ?? {};

      const extras = await telemetry.measure('extras', async () => {
        const { data: estruturaCounts, error: estruturaError } = await supabase
          .from('vw_escola_estrutura_counts')
          .select('cursos_total, classes_total, disciplinas_total')
          .eq('escola_id', userEscolaId)
          .maybeSingle();

        if (estruturaError) {
          console.warn('Error fetching estrutura counts:', estruturaError);
        }

        let configQuery = supabase
          .from('configuracoes_escola')
          .select('modelo_avaliacao')
          .eq('escola_id', userEscolaId);

        configQuery = applyKf2ListInvariants(configQuery, {
          defaultLimit: 1,
          order: [{ column: 'updated_at', ascending: false }],
        });

        const { data: config } = await configQuery.maybeSingle();
        return { estruturaCounts, modeloAvaliacao: (config?.modelo_avaliacao ?? '').toString() };
      });

      const { estruturaCounts, modeloAvaliacao } = extras;
      const avaliacaoOk = Boolean(badges.avaliacao_ok);
      const frequenciaOk = Boolean(badges.avaliacao_ok);
      const avaliacaoFrequenciaOk = Boolean(badges.avaliacao_ok);
      const setupData = {
        escola_id: userEscolaId,
        has_ano_letivo_ativo: Boolean(badges.ano_letivo_ok),
        has_3_trimestres: Boolean(badges.periodos_ok),
        has_curriculo_published: Boolean(badges.curriculo_published_ok),
        has_turmas_no_ano: Boolean(badges.turmas_ok),
      };


      return NextResponse.json({
        ok: true,
        data: {
          ...setupData,
          ano_letivo: anoLetivoAtivo,
          ano_letivo_consultado: requestedYear ?? null,
          ano_letivo_ok: setupData.has_ano_letivo_ativo,
          periodos_ok: setupData.has_3_trimestres,
          avaliacao_ok: avaliacaoOk,
          frequencia_ok: frequenciaOk,
          avaliacao_frequencia_ok: avaliacaoFrequenciaOk,
          curriculo_ok: setupData.has_curriculo_published,
          turmas_ok: setupData.has_turmas_no_ano,
          progress_percent: progressPercent,
          modelo_avaliacao: modeloAvaliacao,
          onboarding_finalizado: onboardingFinalizado,
          needs_academic_setup: needsAcademicSetup,
          operational_readiness: operationalReadiness,
          operational_readiness_unavailable: readinessUnavailable,
          estrutura_counts: estruturaCounts
            ? {
              cursos_total: estruturaCounts.cursos_total ?? 0,
              classes_total: estruturaCounts.classes_total ?? 0,
              disciplinas_total: estruturaCounts.disciplinas_total ?? 0,
            }
            : undefined,
        },
      }, { status: 200 });

    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error('Error in setup status API:', message);
      return NextResponse.json({
        ok: false,
        error: 'Erro ao consultar configuração da escola.'
      }, { status: 500 });
    }
  },
);
