import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServerTyped } from '@/lib/supabaseServer';
import { authorizePedagogicalOperation } from '@/lib/escola/disciplinas';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { PAPEL_GROUP_ESCOLA_ADMIN_SETUP } from '@/lib/permissions';
import type { Database } from '~types/supabase';
import { readEffectiveAssessmentModels } from '@/lib/academico/effective-assessment-models.server';
import { AcademicYearContextError } from '@/lib/academic-year/context';
import { applyKf2ListInvariants } from '@/lib/kf2';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

async function authorizeAcademicPreferences({client,userId,requestedEscolaId}: {
  client: SupabaseClient<Database>; userId: string; requestedEscolaId: string;
  allowedPapels: ReadonlyArray<string>; route: string;
}) {
  const escolaId = await resolveEscolaIdForUser(client, userId, requestedEscolaId);
  const allowed = escolaId && (await authorizePedagogicalOperation(
    client, escolaId, userId, 'academic.settings.manage', PAPEL_GROUP_ESCOLA_ADMIN_SETUP,
  )).allowed;
  return allowed ? {ok:true as const,escolaId:escolaId!}
    : {ok:false as const,status:403,error:'Sem permissão',code:'ACADEMIC_PREFERENCES_FORBIDDEN'};
}

const avaliacaoComponentSchema = z.object({
  code: z.string().min(1),
  peso: z.number().int().min(0).max(100),
  ativo: z.boolean(),
});

const avaliacaoConfigSchema = z.object({
  componentes: z.array(avaliacaoComponentSchema).optional(),
}).passthrough();

const payloadSchema = z.object({
  scope: z.literal('operacional').optional(),
  frequencia_modelo: z.enum(['POR_AULA', 'POR_PERIODO']),
  frequencia_min_percent: z.number().int().min(0).max(100),
  modelo_avaliacao: z.string().trim().optional(),
  avaliacao_config: avaliacaoConfigSchema.optional(),
  permitir_inscricao_condicional: z.boolean().optional(),
  permitir_progressao_com_recurso: z.boolean().optional(),
});

type AvaliacaoComponente = { code: string; peso?: number; ativo?: boolean };
type AvaliacaoConfig = { componentes?: AvaliacaoComponente[] };
type ModeloAvaliacaoRow = {
  id: string;
  escola_id: string | null;
  componentes: unknown;
};

const hasComponentes = (config: unknown): config is AvaliacaoConfig => {
  if (!config || typeof config !== 'object') return false;
  const componentes = (config as { componentes?: unknown }).componentes;
  return Array.isArray(componentes) && componentes.length > 0;
};

const normalizeComponentes = (config: unknown): AvaliacaoConfig | null => {
  if (Array.isArray(config)) return { componentes: config as AvaliacaoComponente[] };
  if (config && typeof config === 'object') {
    const componentes = (config as { componentes?: unknown }).componentes;
    if (Array.isArray(componentes)) return { componentes: componentes as AvaliacaoComponente[] };
  }
  return null;
};

const resolveDefaultModel = async (supabase: SupabaseClient<Database>, resolvedEscolaId: string) => {
  const pickCandidate = (rows: ModeloAvaliacaoRow[]) => {
    const escolaRows = rows.filter((row) => row.escola_id === resolvedEscolaId);
    const globalRows = rows.filter((row) => row.escola_id == null);
    return escolaRows[0] ?? globalRows[0] ?? null;
  };

  let defaultConfigQuery = supabase
    .from('modelos_avaliacao')
    .select('id, escola_id, componentes')
    .eq('is_default', true)
    .eq('tipo', 'trimestral')
    .is('curso_id', null)
    .or(`escola_id.eq.${resolvedEscolaId},escola_id.is.null`);

  defaultConfigQuery = applyKf2ListInvariants(defaultConfigQuery, {
    defaultLimit: 20,
    order: [{ column: 'updated_at', ascending: false }],
  });

  const { data, error } = await defaultConfigQuery;
  if (error) throw error;
  const rows = (Array.isArray(data) ? (data as unknown as ModeloAvaliacaoRow[]) : []);
  const chosen = pickCandidate(rows);
  if (!chosen) return null;

  return {
    id: chosen.id,
    schoolModel: chosen.escola_id === resolvedEscolaId,
    config: normalizeComponentes(chosen.componentes),
  };
};

const withNoStore = (response: NextResponse, start?: number) => {
  response.headers.set('Cache-Control', 'no-store');
  if (start !== undefined) {
    response.headers.set('Server-Timing', `app;dur=${Date.now() - start}`);
  }
  return response;
};

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

const MODELOS_AVALIACAO_VALIDOS = new Set([
  'SIMPLIFICADO',
  'ANGOLANO_TRADICIONAL',
  'COMPETENCIAS',
  'DEPOIS',
]);

const normalizeModeloAvaliacaoCode = (value?: string | null) => {
  const normalized = (value ?? '').trim().toUpperCase();
  if (MODELOS_AVALIACAO_VALIDOS.has(normalized)) return normalized;
  return 'SIMPLIFICADO';
};

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const start = Date.now();
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return withNoStore(NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 }), start);
    }

    const access = await authorizeAcademicPreferences({
      client: supabase,
      userId: user.id,
      requestedEscolaId,
      allowedPapels: PAPEL_GROUP_ESCOLA_ADMIN_SETUP,
      route: '/api/escola/[id]/admin/configuracoes/avaliacao-frequencia',
    });
    if (!access.ok) {
      return withNoStore(
        NextResponse.json({ ok: false, error: access.error, code: access.code }, { status: access.status }),
        start
      );
    }
    const effectiveEscolaId = access.escolaId;

    const query = new URL(req.url).searchParams;
    if (query.get('vista') === 'modelos') {
      const data = await readEffectiveAssessmentModels(supabase, effectiveEscolaId, query.get('ano_letivo_id'));
      return withNoStore(NextResponse.json({ ok: true, data }), start);
    }
    const { data: config, error } = await supabase
      .from('configuracoes_escola')
      .select('frequencia_modelo, frequencia_min_percent, modelo_avaliacao, avaliacao_config')
      .eq('escola_id', effectiveEscolaId)
      .maybeSingle();

    if (error) {
      console.error('Error fetching configuracoes_escola:', error);
      return withNoStore(
        NextResponse.json({ ok: false, error: 'Erro ao carregar configurações.' }, { status: 500 }),
        start
      );
    }

    const { data: raaPolicy, error: raaPolicyError } = await (supabase as any)
      .from('configuracoes_pedagogicas')
      .select('permitir_inscricao_condicional, permitir_progressao_com_recurso')
      .eq('escola_id', effectiveEscolaId)
      .maybeSingle();

    if (raaPolicyError) {
      console.error('Error fetching RAA progression policy:', raaPolicyError);
      return withNoStore(
        NextResponse.json({ ok: false, error: 'Erro ao carregar a política de progressão.' }, { status: 500 }),
        start
      );
    }

    const defaultModel = query.get('vista') === 'operacional' ? null : await resolveDefaultModel(supabase, effectiveEscolaId);
    const modeloAvaliacao = (config?.modelo_avaliacao as string | null) ?? 'PADRAO_ESCOLA';
    const avaliacaoConfig = defaultModel?.schoolModel
      ? defaultModel.config ?? { componentes: [] }
      : hasComponentes(config?.avaliacao_config) ? config?.avaliacao_config
        : defaultModel?.config ?? { componentes: [] };

    return withNoStore(NextResponse.json({
      ok: true,
      data: {
        frequencia_modelo: config?.frequencia_modelo ?? 'POR_AULA',
        frequencia_min_percent: config?.frequencia_min_percent ?? 75,
        modelo_avaliacao: modeloAvaliacao,
        modelo_avaliacao_id: defaultModel?.schoolModel ? defaultModel.id : null,
        avaliacao_config: avaliacaoConfig,
        has_config: Boolean(config),
        permitir_inscricao_condicional: raaPolicy?.permitir_inscricao_condicional ?? false,
        permitir_progressao_com_recurso: raaPolicy?.permitir_progressao_com_recurso ?? true,
        policy_configured: Boolean(raaPolicy),
      },
    }), start);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof AcademicYearContextError) return withNoStore(NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status }), start);
    console.error('Error in avaliacao-frequencia GET API:', message);
    return withNoStore(NextResponse.json({ ok: false, error: message }, { status: 500 }), start);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const start = Date.now();
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return withNoStore(NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 }), start);
    }

    const access = await authorizeAcademicPreferences({
      client: supabase,
      userId: user.id,
      requestedEscolaId,
      allowedPapels: PAPEL_GROUP_ESCOLA_ADMIN_SETUP,
      route: '/api/escola/[id]/admin/configuracoes/avaliacao-frequencia',
    });
    if (!access.ok) {
      return withNoStore(
        NextResponse.json({ ok: false, error: access.error, code: access.code }, { status: access.status }),
        start
      );
    }
    const effectiveEscolaId = access.escolaId;

    const body = await req.json();
    const parseResult = payloadSchema.safeParse(body);

    if (!parseResult.success) {
      return withNoStore(
        NextResponse.json({ ok: false, error: 'Dados inválidos.', issues: parseResult.error.issues }, { status: 400 }),
        start
      );
    }

    const payload = parseResult.data;
    if (payload.scope === 'operacional') {
      if (payload.modelo_avaliacao !== undefined || payload.avaliacao_config !== undefined) {
        return withNoStore(NextResponse.json({ ok: false, error: 'O pedido de frequência não aceita um modelo de avaliação.' }, { status: 400 }), start);
      }
      const { data, error } = await (supabase as any).rpc('klasse_save_academic_preferences_v1', {
        p_escola_id: effectiveEscolaId,
        p_frequencia_modelo: payload.frequencia_modelo,
        p_frequencia_min_percent: payload.frequencia_min_percent,
        p_modelo_avaliacao: null,
        p_avaliacao_config: null,
        p_modelo_id: null,
        p_permitir_inscricao_condicional: payload.permitir_inscricao_condicional ?? null,
        p_permitir_progressao_com_recurso: payload.permitir_progressao_com_recurso ?? null,
      });
      if (error || data?.ok !== true) {
        console.error('Error saving operational preferences:', error);
        return withNoStore(NextResponse.json({
          ok: false, error: error?.code === '42501' ? 'Sem permissão para guardar as regras desta escola.' : 'Não foi possível guardar a frequência e progressão.',
        }, { status: error?.code === '42501' ? 403 : 500 }), start);
      }
      return withNoStore(NextResponse.json({ ok: true, data }), start);
    }
    const defaultModel = await resolveDefaultModel(supabase, effectiveEscolaId);
    const requestedModelRef = payload.modelo_avaliacao?.trim() ?? '';
    let selectedModelConfig: AvaliacaoConfig | null = null;
    if (isUuid(requestedModelRef)) {
      const { data: requested, error: requestedError } = await supabase.from('modelos_avaliacao').select('id, componentes')
        .eq('id', requestedModelRef).eq('escola_id', effectiveEscolaId).eq('tipo', 'trimestral').is('curso_id', null).maybeSingle();
      if (requestedError || !requested) return withNoStore(NextResponse.json({ ok: false, error: 'Seleccione um modelo trimestral da escola.' }, { status: 400 }), start);
      selectedModelConfig = normalizeComponentes(requested.componentes);
    }
    const {data: stored, error: storedError} = await supabase.from('configuracoes_escola')
      .select('modelo_avaliacao').eq('escola_id',effectiveEscolaId).maybeSingle();
    if (storedError) throw storedError;
    const modeloAvaliacao = normalizeModeloAvaliacaoCode(
      isUuid(requestedModelRef) || !requestedModelRef ? stored?.modelo_avaliacao : requestedModelRef
    );
    const avaliacaoConfig = isUuid(requestedModelRef)
      ? payload.avaliacao_config ?? selectedModelConfig ?? { componentes: [] }
      : hasComponentes(payload.avaliacao_config) ? payload.avaliacao_config : defaultModel?.config ?? { componentes: [] };
    const { data, error } = await (supabase as any).rpc('klasse_save_academic_preferences_v1', {
      p_escola_id: effectiveEscolaId,
      p_frequencia_modelo: payload.frequencia_modelo,
      p_frequencia_min_percent: payload.frequencia_min_percent,
      p_modelo_avaliacao: modeloAvaliacao,
      p_avaliacao_config: avaliacaoConfig,
      p_modelo_id: isUuid(requestedModelRef) ? requestedModelRef : null,
      p_permitir_inscricao_condicional: payload.permitir_inscricao_condicional ?? null,
      p_permitir_progressao_com_recurso: payload.permitir_progressao_com_recurso ?? null,
    });
    if (error || data?.ok !== true) {
      console.error('Error saving academic preferences:', error);
      const denied = error?.code === '42501';
      const invalid = error?.code === '22023';
      return withNoStore(NextResponse.json({
        ok: false,
        error: denied ? 'Sem permissão para guardar as regras desta escola.'
          : invalid ? 'Reveja o modelo de avaliação e os seus componentes.'
          : 'Não foi possível guardar as regras. Tente novamente.',
      }, { status: denied ? 403 : invalid ? 422 : 500 }), start);
    }
    if (isUuid(requestedModelRef) && data.modelo_avaliacao_id !== requestedModelRef) {
      return withNoStore(NextResponse.json({ok:false,error:'Não foi possível confirmar o modelo seleccionado. Actualize as regras.'},{status:409}),start);
    }
    return withNoStore(NextResponse.json({ ok: true, data }), start);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('Error in avaliacao-frequencia POST API:', message);
    return withNoStore(NextResponse.json({ ok: false, error: message }, { status: 500 }), start);
  }
}
