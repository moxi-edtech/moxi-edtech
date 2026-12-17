// apps/web/src/app/api/secretaria/admissoes/config/route.ts
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { z } from 'zod'

import { canUseAcademicFlowScope } from '@/lib/institutional-access/academic-flow-release.server';
import { requireRoleInSchool } from '@/lib/authz';
import { applyKf2ListInvariants } from '@/lib/kf2';
import { isEscolaUuid } from '@/lib/tenant/escolaSlug'
import { resolveEscolaParam } from '@/lib/tenant/resolveEscolaParam'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import {
  DEFAULT_DOCUMENTOS_ADMISSAO,
  admissionCutoverTimestamp,
  admissionLocalDay,
  readPublicAdmissionCutover,
  resolvePublicAdmissionCycle,
  getAnoLetivoAdmissoesFromConfig,
  getAnoLetivoFormaisAbertasFromConfig,
  getDocumentosAdmissaoCatalogoFromConfig,
  getPendenciaSlaHorasFromConfig,
  getReservaExpiracaoHorasFromConfig,
  normalizeAnoLetivoAdmissoes,
  normalizeModoPortalAdmissoes,
  normalizePendenciaSlaHoras,
  normalizeReservaExpiracaoHoras,
} from '@/lib/admissoes/reserva'
import {
  K12_ADMIN_GESTAO_ROLE_GROUP,
  K12_SECRETARIA_OPERACIONAL_ROLE_GROUP,
} from '@/lib/roles'
import { formatAnoLetivoDisplay } from '@/utils/formatters'
import type { Json } from '~types/supabase'
import { resolveAnoLetivoScope } from '@/lib/financeiro/resolveAnoLetivoScope'

const searchParamsSchema = z.object({
  escolaId: z.string().trim().min(1).max(120),
  contexto: z.literal('regras').optional(),
})

const patchPayloadSchema = z.object({
  escolaId: z.string().uuid(),
  reserva_expiracao_horas: z.number().int().min(1).max(168).optional(),
  pendencia_sla_horas: z.number().int().min(1).max(720).optional(),
  ano_letivo_admissoes: z.number().int().min(2000).max(2100).nullable().optional(),
  modo_portal_admissoes: z.enum(['ingresso_imediato', 'pre_candidatura_proximo_ano']).optional(),
  documentos_admissao_catalogo: z.array(z.object({
    id: z.string().trim().min(1).max(120).regex(/^[a-z0-9_-]+$/),
    label: z.string().trim().min(2).max(120),
  })).min(1).max(30).optional(),
  abrir_admissoes_formais: z.boolean().optional(),
  ano_confirmado_abertura: z.number().int().min(2000).max(2100).optional(),
  agendar_proximo_ano: z.string().refine(value => admissionCutoverTimestamp(value) !== null).nullable().optional(),
})

type JsonObject = { [key: string]: Json | undefined }

const ADMISSOES_READ_ROLE_GROUP = [
  ...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP,
  'diretor',
] as const

const ADMISSOES_MANAGE_ROLE_GROUP = [
  'diretor',
  ...K12_ADMIN_GESTAO_ROLE_GROUP,
] as const

function isJsonObject(value: Json | null | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function missingAdmissionRequirements(badges: Record<string, unknown>) {
  return [
    !badges.curriculo_published_ok ? 'currículo publicado' : null,
    !badges.turmas_ok ? 'turmas com disciplinas' : null,
    !badges.precos_ok ? 'tabela de preços' : null,
  ].filter((item): item is string => Boolean(item))
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const validation = searchParamsSchema.safeParse(Object.fromEntries(searchParams))

  if (!validation.success) {
    return NextResponse.json({ error: validation.error.format() }, { status: 400 })
  }

  const { escolaId: escolaParam, contexto } = validation.data
  const supabase = await createClient()

  const { data: userRes } = await supabase.auth.getUser()
  const user = userRes?.user
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const escolaId = isEscolaUuid(escolaParam) ? escolaParam : (await resolveEscolaParam(supabase, escolaParam)).escolaId
  if (!escolaId) return NextResponse.json({ error: 'Escola não encontrada' }, { status: 404 })

  const resolvedEscolaId = await resolveEscolaIdForUser(supabase, user.id, escolaId)
  if (!resolvedEscolaId || resolvedEscolaId !== escolaId) {
    return NextResponse.json({ error: 'Sem vínculo com a escola' }, { status: 403 })
  }

  const { error: authError } = await requireRoleInSchool({ 
    supabase, 
    escolaId, 
    roles: [...ADMISSOES_READ_ROLE_GROUP],
  });
  if (authError && (contexto !== 'regras' || !await canUseAcademicFlowScope(supabase, escolaId))) return authError;

  try {
    const cursosQuery = contexto === 'regras' ? null : applyKf2ListInvariants(
      supabase.from('cursos').select('id, nome').eq('escola_id', escolaId),
      { defaultLimit: 50, order: [{ column: 'nome', ascending: true }] }
    )
    const classesQuery = contexto === 'regras' ? null : applyKf2ListInvariants(
      supabase.from('classes').select('id, nome, curso_id').eq('escola_id', escolaId),
      { defaultLimit: 50, order: [{ column: 'nome', ascending: true }] }
    )
    const escolaQuery = supabase
      .from('escolas')
      .select('config_portal_admissao, status')
      .eq('id', escolaId)
      .maybeSingle()
    const anosLetivosQuery = supabase
      .from('anos_letivos')
      .select('id, ano, ativo, data_inicio, data_fim')
      .eq('escola_id', escolaId)
      .order('ano', { ascending: false })

    const [cursos, classes, escola, anosLetivos] = await Promise.all([cursosQuery, classesQuery, escolaQuery, anosLetivosQuery])
    if (escola.error || anosLetivos.error) throw escola.error || anosLetivos.error
    if (!escola.data) return NextResponse.json({ error: 'Escola não encontrada' }, { status: 404 })
    const anos = (Array.isArray(anosLetivos.data) ? anosLetivos.data : []).map((ano) => ({
      ...ano,
      label: formatAnoLetivoDisplay(ano),
    }))
    const activeYearScope = await resolveAnoLetivoScope(supabase, escolaId)
    const fallbackAno = activeYearScope?.ano ?? null
    const configAdmissoes = isJsonObject(escola.data?.config_portal_admissao)
      ? escola.data?.config_portal_admissao
      : {}
    const anoLetivoAdmissoesConfigurado = normalizeAnoLetivoAdmissoes(configAdmissoes.ano_letivo_admissoes)
    const intake = resolvePublicAdmissionCycle(configAdmissoes, anos.find(year => year.ativo)?.ano ?? null, fallbackAno)
    const anoLetivoAdmissoesEfetivo = intake.year

    return NextResponse.json({
      escola_id: escolaId,
      portal_publico_ativo: escola.data.status === 'ativa',
      cursos: cursos?.data ?? [],
      classes: classes?.data ?? [],
      anos_letivos: anos,
      admissoes: {
        ano_letivo_admissoes: anoLetivoAdmissoesConfigurado,
        ano_letivo_admissoes_label: anoLetivoAdmissoesConfigurado
          ? formatAnoLetivoDisplay(anoLetivoAdmissoesConfigurado)
          : null,
        ano_letivo_admissoes_efetivo: anoLetivoAdmissoesEfetivo,
        ano_letivo_admissoes_efetivo_label: formatAnoLetivoDisplay(anoLetivoAdmissoesEfetivo),
        modo_portal_admissoes: intake.pre ? 'pre_candidatura_proximo_ano' : 'ingresso_imediato',
        public_admission_cutover: intake.cutover,
        public_admissions_open: intake.open,
        ano_letivo_formais_aberto: getAnoLetivoFormaisAbertasFromConfig(configAdmissoes),
        reserva_expiracao_horas: getReservaExpiracaoHorasFromConfig(escola.data?.config_portal_admissao),
        pendencia_sla_horas: getPendenciaSlaHorasFromConfig(escola.data?.config_portal_admissao),
        documentos_admissao_catalogo: getDocumentosAdmissaoCatalogoFromConfig(escola.data?.config_portal_admissao),
      },
    })
  } catch (error) {
    console.error('Error fetching admission config:', error)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  const supabase = await createClient()
  const body = await request.json().catch(() => null)
  const validation = patchPayloadSchema.safeParse(body)

  if (!validation.success) {
    return NextResponse.json({ error: validation.error.format() }, { status: 400 })
  }

  const { escolaId, reserva_expiracao_horas, pendencia_sla_horas, ano_letivo_admissoes, modo_portal_admissoes, documentos_admissao_catalogo, abrir_admissoes_formais, ano_confirmado_abertura, agendar_proximo_ano } = validation.data

  const { data: userRes } = await supabase.auth.getUser()
  const user = userRes?.user
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const resolvedEscolaId = await resolveEscolaIdForUser(supabase, user.id, escolaId)
  if (!resolvedEscolaId || resolvedEscolaId !== escolaId) {
    return NextResponse.json({ error: 'Sem vínculo com a escola' }, { status: 403 })
  }

  const { error: authError } = await requireRoleInSchool({
    supabase,
    escolaId,
    roles: [...ADMISSOES_MANAGE_ROLE_GROUP],
  })
  if (authError && !await canUseAcademicFlowScope(supabase, escolaId)) return authError

  try {
    const { data: escola, error: fetchError } = await supabase
      .from('escolas')
      .select('config_portal_admissao, status')
      .eq('id', escolaId)
      .maybeSingle()

    if (fetchError) throw fetchError
    if (!escola) return NextResponse.json({ error: 'Escola não encontrada' }, { status: 404 })

    if (ano_letivo_admissoes !== undefined && ano_letivo_admissoes !== null) {
      const { data: selectedAcademicYear, error: selectedYearError } = await supabase
        .from('anos_letivos')
        .select('id')
        .eq('escola_id', escolaId)
        .eq('ano', ano_letivo_admissoes)
        .maybeSingle()
      if (selectedYearError) throw selectedYearError
      if (!selectedAcademicYear) {
        return NextResponse.json({ error: 'O ano letivo selecionado ainda não foi criado para esta escola.' }, { status: 409 })
      }
    }

    if (agendar_proximo_ano !== undefined && (abrir_admissoes_formais !== undefined || ano_letivo_admissoes !== undefined || modo_portal_admissoes !== undefined)) {
      return NextResponse.json({ error: 'Guarde o agendamento e as regras em operações separadas.' }, { status: 400 })
    }

    const currentConfig = isJsonObject(escola.config_portal_admissao) ? escola.config_portal_admissao : {}
    const activeScope = await resolveAnoLetivoScope(supabase, escolaId)
    const operationalYear = activeScope?.ano ?? null
    const existingCutover = readPublicAdmissionCutover(currentConfig)
    let newCutover = existingCutover
    if (agendar_proximo_ano !== undefined) {
      const currentIntake = resolvePublicAdmissionCycle(currentConfig, operationalYear)
      const nextYear = operationalYear === null ? null : operationalYear + 1
      if (nextYear !== null && currentIntake.year === nextYear && currentIntake.open) {
        return NextResponse.json({ error: 'O formulário já recebe pedidos para o próximo ano.' }, { status: 409 })
      }
      if (agendar_proximo_ano === null) {
        newCutover = null
      } else {
        if (agendar_proximo_ano < admissionLocalDay()) return NextResponse.json({ error: "Use a data de hoje ou uma data futura." }, { status: 400 })
        if (nextYear === null || escola.status !== 'ativa') {
          return NextResponse.json({ error: 'Prepare o ano lectivo e confirme que o portal está activo.' }, { status: 409 })
        }
        const { data: next, error: nextError } = await supabase.from('anos_letivos').select('id').eq('escola_id', escolaId).eq('ano', nextYear).maybeSingle()
        if (nextError) throw nextError
        if (!next) return NextResponse.json({ error: 'Crie o próximo ano lectivo antes de agendar.' }, { status: 409 })
        const { data: readiness, error: readinessError } = await (supabase as any).rpc('get_school_operational_readiness', {
          p_escola_id: escolaId, p_ano_letivo: nextYear,
        })
        if (readinessError || !readiness?.ok) return NextResponse.json({ error: 'Não foi possível conferir a preparação do próximo ano.' }, { status: 503 })
        const missing = missingAdmissionRequirements(readiness.badges ?? {})
        if (missing.length) return NextResponse.json({ error: 'O próximo ano ainda não está pronto.', missing }, { status: 409 })
        newCutover = { year: nextYear, starts_on: agendar_proximo_ano }
      }
    }

    let confirmedOpenYear: number | null = null
    if (abrir_admissoes_formais === true) {
      if (ano_confirmado_abertura !== undefined && escola.status !== 'ativa') {
        return NextResponse.json({ error: 'O portal público desta escola não está activo.' }, { status: 409 })
      }
      const fallbackYear = activeScope
      const targetYear = getAnoLetivoAdmissoesFromConfig(
        ano_letivo_admissoes !== undefined
          ? { ano_letivo_admissoes }
          : escola.config_portal_admissao,
        fallbackYear?.ano ?? null,
      )
      if (!targetYear) return NextResponse.json({ error: 'Defina o ano de admissões antes de abrir candidaturas.' }, { status: 409 })

      if (ano_confirmado_abertura !== undefined && (ano_confirmado_abertura !== targetYear || ano_confirmado_abertura !== fallbackYear?.ano)) {
        return NextResponse.json({ error: 'O ano activo mudou. Actualize a página antes de abrir as matrículas.' }, { status: 409 })
      }

      const { data: readiness, error: readinessError } = await (supabase as any).rpc('get_school_operational_readiness', {
        p_escola_id: escolaId,
        p_ano_letivo: targetYear,
      })
      if (readinessError || !readiness?.ok) {
        return NextResponse.json({ error: 'Não foi possível validar a prontidão do ano de admissões.' }, { status: 503 })
      }
      const missing = missingAdmissionRequirements(readiness.badges ?? {})
      if (missing.length > 0) {
        return NextResponse.json({ error: 'Resolva os requisitos antes de abrir candidaturas formais.', missing }, { status: 409 })
      }
      confirmedOpenYear = targetYear
    }

    const nextConfig: JsonObject = {
      ...currentConfig,
      ...(reserva_expiracao_horas !== undefined
        ? { reserva_expiracao_horas: normalizeReservaExpiracaoHoras(reserva_expiracao_horas) }
        : {}),
      ...(pendencia_sla_horas !== undefined
        ? { pendencia_sla_horas: normalizePendenciaSlaHoras(pendencia_sla_horas) }
        : {}),
      ...(ano_letivo_admissoes !== undefined
        ? { ano_letivo_admissoes: normalizeAnoLetivoAdmissoes(ano_letivo_admissoes) as unknown as Json }
        : {}),
      ...(modo_portal_admissoes !== undefined
        ? { modo_portal_admissoes: normalizeModoPortalAdmissoes(modo_portal_admissoes) }
        : {}),
      ...(documentos_admissao_catalogo !== undefined
        ? { documentos_admissao_catalogo }
        : {}),
      ...(abrir_admissoes_formais !== undefined
        ? { ano_letivo_formais_aberto: confirmedOpenYear }
        : {}),
      ...(agendar_proximo_ano !== undefined
        ? { public_admission_cutover: newCutover }
        : {}),
    }

    if (nextConfig.documentos_admissao_catalogo === undefined) {
      nextConfig.documentos_admissao_catalogo = [...DEFAULT_DOCUMENTOS_ADMISSAO] as unknown as Json
    }

    const { data: saved, error: updateError } = await (supabase as any).rpc('klasse_governance_write_v1', {
      p_escola_id: escolaId, p_action: 'config', p_payload: nextConfig,
      p_expected: escola.config_portal_admissao,
    })
    if (updateError || !saved?.ok) {
      const status = updateError?.code === '42501' ? 403 :
        ['PT409','40001','23505'].includes(updateError?.code ?? '') ? 409 :
        ['22023','22P02','22007','22008'].includes(updateError?.code ?? '') ? 400 : 503
      return NextResponse.json({ error: status === 403 ? 'Sem autorização para alterar a configuração.' :
        status === 409 ? 'A configuração ou os requisitos mudaram. Actualize a página antes de repetir.' :
        status === 400 ? 'Confirme as regras e as datas indicadas.' : 'Não foi possível guardar as regras.' }, { status })
    }

    const fallbackAnoLetivo = activeScope

    const anoLetivoAdmissoesConfigurado = normalizeAnoLetivoAdmissoes(nextConfig.ano_letivo_admissoes)
    const intake = resolvePublicAdmissionCycle(nextConfig, operationalYear)
    const anoLetivoAdmissoesEfetivo = intake.year

    return NextResponse.json({
      ok: true,
      admissoes: {
        ano_letivo_admissoes: anoLetivoAdmissoesConfigurado,
        ano_letivo_admissoes_label: anoLetivoAdmissoesConfigurado
          ? formatAnoLetivoDisplay(anoLetivoAdmissoesConfigurado)
          : null,
        ano_letivo_admissoes_efetivo: anoLetivoAdmissoesEfetivo,
        ano_letivo_admissoes_efetivo_label: formatAnoLetivoDisplay(
          fallbackAnoLetivo && Number(fallbackAnoLetivo.ano) === Number(anoLetivoAdmissoesEfetivo)
            ? { ano: fallbackAnoLetivo.ano, data_inicio: fallbackAnoLetivo.dataInicio, data_fim: fallbackAnoLetivo.dataFim }
            : anoLetivoAdmissoesEfetivo
        ),
        modo_portal_admissoes: intake.pre ? 'pre_candidatura_proximo_ano' : 'ingresso_imediato',
        public_admission_cutover: intake.cutover,
        public_admissions_open: intake.open,
        ano_letivo_formais_aberto: getAnoLetivoFormaisAbertasFromConfig(nextConfig),
        reserva_expiracao_horas: getReservaExpiracaoHorasFromConfig(nextConfig),
        pendencia_sla_horas: getPendenciaSlaHorasFromConfig(nextConfig),
        documentos_admissao_catalogo: getDocumentosAdmissaoCatalogoFromConfig(nextConfig),
      },
    })
  } catch (error) {
    console.error('Error updating admission config:', error)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}
