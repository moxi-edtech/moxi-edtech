import { NextRequest, NextResponse } from "next/server"
import { createHash, randomUUID } from "crypto"
import { supabaseServer } from "@/lib/supabaseServer"
import type { Database, TablesInsert } from "~types/supabase"
import { mapPapelToGlobalRole } from "@/lib/permissions"
import { recordAuditServer } from "@/lib/audit"
// ❌ REMOVIDO: import { generateNumeroLogin } from "@/lib/generateNumeroLogin"
import { z } from 'zod'
import { hasPermission } from "@/lib/permissions"
import { assertEscolaAccessAndPermissions } from "@/lib/api/assertEscolaAccessAndPermissions"
import { invalidateEscolaSlugCache } from "@/lib/tenant/resolveEscolaParam"
import { supabaseServerRole } from "@/lib/supabaseServerRole"
import { buildBaseHorarioAssignments } from "@/lib/horarios/buildBaseHorarioAssignments"
import { ensureCurriculumCourseOffering } from "@/lib/academico/curriculo-operacao"
import { validPresetCohortPlan } from "@/lib/admission/curricular-cohort"
import { prepareCanonicalMedCalendar } from "@/lib/academico/prepare-canonical-calendar"

type FinalizePendingAction = {
  title: string
  detail: string
  href: string
}

type FinalizeSummary = {
  school_name: string | null
  curriculos_publicados: number
  cursos_processados: number
  turmas_planeadas: number
  professores_auto_atribuidos: number
  cargas_auto_corrigidas: number
  horarios_publicados: number
  horarios_pendentes: number
  horarios_publicados_turmas: string[]
  horarios_pendentes_turmas: string[]
  pending_actions: FinalizePendingAction[]
  next_steps: string[]
}

function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
}

function isPracticalDiscipline(name: string) {
  const value = normalizeText(name)
  return (
    value.includes("laborat") ||
    value.includes("oficina") ||
    value.includes("pratica") ||
    value.includes("atelier") ||
    value.includes("ateli")
  )
}

function getTurnoIdFromTurma(turno?: string | null) {
  const rawTurno = String(turno || "").toUpperCase()
  if (rawTurno === "T") return "tarde"
  if (rawTurno === "N") return "noite"
  return "matinal"
}

function buildDefaultSlots(escolaId: string, turnoId: string) {
  const timeConfigs = turnoId === 'tarde'
    ? [
        { ordem: 1, inicio: '13:00:00', fim: '13:50:00', is_intervalo: false },
        { ordem: 2, inicio: '13:50:00', fim: '14:40:00', is_intervalo: false },
        { ordem: 3, inicio: '14:40:00', fim: '15:30:00', is_intervalo: false },
        { ordem: 4, inicio: '15:30:00', fim: '15:50:00', is_intervalo: true },
        { ordem: 5, inicio: '15:50:00', fim: '16:40:00', is_intervalo: false },
        { ordem: 6, inicio: '16:40:00', fim: '17:30:00', is_intervalo: false },
      ]
    : turnoId === 'noite'
      ? [
          { ordem: 1, inicio: '18:00:00', fim: '18:50:00', is_intervalo: false },
          { ordem: 2, inicio: '18:50:00', fim: '19:40:00', is_intervalo: false },
          { ordem: 3, inicio: '19:40:00', fim: '20:30:00', is_intervalo: false },
          { ordem: 4, inicio: '20:30:00', fim: '20:45:00', is_intervalo: true },
          { ordem: 5, inicio: '20:45:00', fim: '21:35:00', is_intervalo: false },
          { ordem: 6, inicio: '21:35:00', fim: '22:25:00', is_intervalo: false },
        ]
      : [
          { ordem: 1, inicio: '07:30:00', fim: '08:20:00', is_intervalo: false },
          { ordem: 2, inicio: '08:20:00', fim: '09:10:00', is_intervalo: false },
          { ordem: 3, inicio: '09:10:00', fim: '10:00:00', is_intervalo: false },
          { ordem: 4, inicio: '10:00:00', fim: '10:20:00', is_intervalo: true },
          { ordem: 5, inicio: '10:20:00', fim: '11:10:00', is_intervalo: false },
          { ordem: 6, inicio: '11:10:00', fim: '12:00:00', is_intervalo: false },
        ]

  const slots: Array<Record<string, unknown>> = []
  for (let dia = 1; dia <= 5; dia += 1) {
    for (const cfg of timeConfigs) {
      slots.push({
        escola_id: escolaId,
        turno_id: turnoId,
        dia_semana: dia,
        ordem: cfg.ordem,
        inicio: cfg.inicio,
        fim: cfg.fim,
        is_intervalo: cfg.is_intervalo,
      })
    }
  }
  return slots
}

async function autoPrepareOperationalBase(supabase: any, escolaId: string, sessionId: string) {
  let professoresAutoAtribuidos = 0
  let cargasAutoCorrigidas = 0
  const horariosPublicadosTurmas: string[] = []
  const horariosPendentesTurmas: string[] = []

  // The legacy matcher searches the teacher's name, not a verified specialty.
  // Do not create unverified assignments during academic provisioning.

  const { data: turmas, error: turmasErr } = await supabase
    .from('turmas')
    .select('id, nome, turno')
    .eq('escola_id', escolaId).eq('ano_letivo_id', sessionId)

  if (turmasErr) {
    throw new Error(`Erro ao preparar horários: ${turmasErr.message}`)
  }

  for (const turma of turmas || []) {
    const { data: cargas, error: cargasError } = await supabase.rpc('horario_auto_configurar_cargas', {
      p_escola_id: escolaId,
      p_turma_id: turma.id,
      p_strategy: 'preset_then_default',
      p_overwrite: false,
    })
    if (cargasError) { horariosPendentesTurmas.push(String(turma.nome || turma.id)); continue }
    cargasAutoCorrigidas += Array.isArray(cargas) ? cargas.length : 0

    const { data: publishedVer, error: publishedError } = await supabase
      .from('horario_versoes')
      .select('id')
      .eq('escola_id', escolaId)
      .eq('turma_id', turma.id)
      .eq('status', 'publicada')
      .limit(1)
      .maybeSingle()

    if (publishedError) { horariosPendentesTurmas.push(String(turma.nome || turma.id)); continue }
    if (publishedVer?.id) {
      horariosPublicadosTurmas.push(String(turma.nome || turma.id))
      continue
    }

    const { data: versionId, error: verErr } = await supabase.rpc('ensure_horario_versao', {
      p_escola_id: escolaId,
      p_turma_id: turma.id,
      p_versao_id: undefined,
      p_status: 'draft',
    })

    if (verErr || !versionId) {
      horariosPendentesTurmas.push(String(turma.nome || turma.id))
      continue
    }

    const { data: subjects, error: subjectsError } = await supabase
      .from('turma_disciplinas')
      .select('id, curso_matriz_id, professor_id, entra_no_horario, carga_horaria_semanal, curso_matriz:curso_matriz_id(disciplina_id, carga_horaria_semanal, disciplina:disciplinas_catalogo!curso_matriz_disciplina_id_fkey(nome))')
      .eq('escola_id', escolaId)
      .eq('turma_id', turma.id)

    if (subjectsError) { horariosPendentesTurmas.push(String(turma.nome || turma.id)); continue }
    const activeSubjects = (subjects || []).filter((s: any) => s.entra_no_horario !== false)
    if (activeSubjects.length === 0) {
      horariosPendentesTurmas.push(String(turma.nome || turma.id))
      continue
    }

    const turnoId = getTurnoIdFromTurma(turma.turno)
    let { data: slots, error: slotsError } = await supabase
      .from('horario_slots')
      .select('id, dia_semana, ordem, turno_id, is_intervalo')
      .eq('escola_id', escolaId)
      .eq('turno_id', turnoId)
      .order('dia_semana', { ascending: true })
      .order('ordem', { ascending: true })

    if (slotsError) { horariosPendentesTurmas.push(String(turma.nome || turma.id)); continue }
    if (!slots || slots.length === 0) {
      const { data: insertedSlots, error: insertSlotsErr } = await supabase
        .from('horario_slots')
        .insert(buildDefaultSlots(escolaId, turnoId))
        .select('id, dia_semana, ordem, turno_id, is_intervalo')

      if (insertSlotsErr || !insertedSlots) {
        horariosPendentesTurmas.push(String(turma.nome || turma.id))
        continue
      }
      slots = insertedSlots
    }

    const activeSlots = (slots || []).filter((slot: any) => slot.is_intervalo === false)
    if (activeSlots.length === 0) {
      horariosPendentesTurmas.push(String(turma.nome || turma.id))
      continue
    }

    const itemsToInsert: Array<Record<string, unknown>> = buildBaseHorarioAssignments(
      activeSubjects
        .map((subject: any) => ({
          disciplinaId: subject.curso_matriz?.disciplina_id ?? null,
          professorId: subject.professor_id ?? null,
          cargaSemanal: Number(
            subject.carga_horaria_semanal ??
            subject.curso_matriz?.carga_horaria_semanal ??
            0,
          ),
          requiresDouble: Number(
            subject.carga_horaria_semanal ??
            subject.curso_matriz?.carga_horaria_semanal ??
            0,
          ) >= 3,
          isPractical: isPracticalDiscipline(String(subject.curso_matriz?.disciplina?.nome ?? "")),
        }))
        .filter((subject) => Boolean(subject.disciplinaId)),
      activeSlots.map((slot: any) => ({
        id: slot.id,
        day: slot.dia_semana,
        ordem: slot.ordem,
        isIntervalo: Boolean(slot.is_intervalo),
      })),
    ).map((assignment) => ({
      escola_id: escolaId,
      turma_id: turma.id,
      disciplina_id: assignment.disciplinaId,
      professor_id: assignment.professorId,
      slot_id: assignment.slotId,
      versao_id: String(versionId),
    }))

    if (itemsToInsert.length === 0) {
      horariosPendentesTurmas.push(String(turma.nome || turma.id))
      continue
    }

    const { data: published, error: insertErr } = await supabase.rpc('upsert_quadro_horarios_versao_atomic', {
      p_escola_id: escolaId, p_turma_id: turma.id, p_versao_id: String(versionId),
      p_items: itemsToInsert, p_publish: true,
    })

    if (insertErr || published?.ok !== true || !published?.published_id) {
      horariosPendentesTurmas.push(String(turma.nome || turma.id))
      continue
    }

    horariosPublicadosTurmas.push(String(turma.nome || turma.id))
  }

  return {
    professoresAutoAtribuidos,
    cargasAutoCorrigidas,
    horariosPublicadosTurmas,
    horariosPendentesTurmas,
  }
}

// POST /api/escolas/[id]/onboarding
// Authorizes current user against the target escola, then performs updates/inserts
// using the service role key to avoid client-side RLS violations during onboarding.
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  let releaseAttempt: (() => Promise<void>) | undefined;

  try {
    // 1) Get current user via RLS-safe server client
    const sserver = await supabaseServer()
    const admin = supabaseServerRole()
    const { data: userRes } = await sserver.auth.getUser()
    const user = userRes?.user
    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 })
    }

    const access = await assertEscolaAccessAndPermissions({
      client: sserver as any, userId: user.id, requestedEscolaId: escolaId,
      requiredPermissions: ['configurar_escola'],
      route: '/api/escolas/[id]/onboarding/core/finalize',
    })
    if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status })
    const escolaIdResolved = access.escolaId
    const globalAdmin = access.profileRole === 'super_admin' || access.profileRole === 'global_admin'
    if (!globalAdmin && !hasPermission(access.escolaPapel as any, 'configurar_escola')) {
      const { data: explicitAdmin, error: adminLinkError } = await sserver.from('escola_administradores')
        .select('user_id').eq('escola_id', escolaIdResolved).eq('user_id', user.id).limit(1)
      if (adminLinkError || !explicitAdmin?.length) return NextResponse.json({ ok: false, error: 'Sem permissão para finalizar a configuração.' }, { status: 403 })
    }
    const { data: escolaInfo, error: escolaInfoError } = await sserver.from('escolas').select('slug')
      .eq('id', escolaIdResolved).maybeSingle()
    if (escolaInfoError || !escolaInfo) return NextResponse.json({ ok: false, error: 'Escola não encontrada.' }, { status: 404 })
    const oldSlug = escolaInfo.slug ?? null
    const escolaParam = oldSlug || escolaIdResolved
    const nextPath = `/escola/${escolaParam}/admin/dashboard`

    const EmailOpt = z.preprocess(
      (val) => {
        if (typeof val !== 'string') return undefined
        const t = val.trim().toLowerCase()
        return t.length === 0 ? undefined : t
      },
      z.string().email().optional(),
    )

    const PricingRuleSchema = z.object({
      cursoNome: z.string().trim().min(1),
      classeNome: z.string().trim().min(1),
      valorMatricula: z.number().min(0),
      valorMensalidade: z.number().min(0),
      diaVencimento: z.number().int().min(1).max(28).optional(),
    })

    const MatrixRowSchema = z.object({
      nome: z.string().trim().min(1),
      manha: z.number().int().min(0).max(26).optional().default(0),
      tarde: z.number().int().min(0).max(26).optional().default(0),
      noite: z.number().int().min(0).max(26).optional().default(0),
      cursoKey: z.string().trim().min(1),
      cursoNome: z.string().trim().min(1).optional(),
      opcoes_curriculares_turma: z.record(z.string().uuid()).optional(),
      subjectOptionsByPresetId: z.record(z.object({classification:z.enum(['core','complementar','optativa']),group:z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).nullable().optional()}).strict()).optional(),
      turmaChoices:z.object({manha:z.array(z.record(z.string().uuid())).max(26).optional(),tarde:z.array(z.record(z.string().uuid())).max(26).optional(),noite:z.array(z.record(z.string().uuid())).max(26).optional()}).strict().optional(),
    })

    const TurnosSchema = z.object({
      "Manhã": z.boolean().optional(),
      "Tarde": z.boolean().optional(),
      "Noite": z.boolean().optional(),
    })

    const PayloadSchema = z.object({
      // Novo: modo “finalizar onboarding acadêmico”
      tipo: z.enum(["academico"]).optional(),
      sessionId: z.string().uuid().optional(),

      // Novos campos financeiros (Onboarding Acadêmico)
      iban: z.string().optional(),
      valorMatricula: z.number().min(0).optional(),
      valorMensalidade: z.number().min(0).optional(),
      diaVencimento: z.number().int().min(1).max(28).optional(),
      dueMode: z.enum(["common","specific"]).optional(),
      expectedDueDay: z.number().int().min(1).max(28).nullable().optional(),
      expectedPriceRules: z.array(z.object({id:z.string().uuid(),updated_at:z.string().refine(v=>Number.isFinite(Date.parse(v))).nullable()}).strict()).max(50000).optional(),
      anoLetivo: z.number().int().min(2020).max(2050).optional(),
      pricingRules: z.array(PricingRuleSchema).optional(),
      matrix: z.array(MatrixRowSchema).optional(),
      curriculumOverrides:z.record(z.number().int().min(0).max(100)).optional(),
      turnos: TurnosSchema.optional(),

      // 🔹 Campos antigos (modo “onboarding geral”)
      schoolName: z.string().trim().min(1).optional(),
      primaryColor: z
        .string()
        .regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/)
        .optional(),
      logoUrl: z.string().url().nullable().optional(),
      className: z.string().trim().optional(),
      subjects: z.string().trim().optional(),
      teacherEmail: EmailOpt,
      staffEmail: EmailOpt,
    })

    const parse = PayloadSchema.safeParse(await req.json())
    if (!parse.success) {
      const msg = parse.error.issues?.[0]?.message || 'Dados inválidos'
      return NextResponse.json({ ok: false, error: msg }, { status: 400 })
    }
    const payload = parse.data;

    const {
      tipo,
      sessionId,
      iban,
      valorMatricula,
      valorMensalidade,
      diaVencimento,
      dueMode,
      expectedDueDay,
      expectedPriceRules,
      anoLetivo,
      pricingRules,
      matrix,
      turnos,
      schoolName,
      primaryColor,
      logoUrl,
      className,
      subjects,
      teacherEmail,
      staffEmail,
    } = payload;
    if (tipo === 'academico' && !anoLetivo) return NextResponse.json({ ok: false, error: 'Seleccione o ano lectivo.' }, { status: 422 })
    // Rollout compatibility: old clients may send an explicit day only;
    // new clients must include the reviewed version of the annual catalogue.
    if (tipo === 'academico' && diaVencimento === undefined)
      return NextResponse.json({ok:false,error:'Seleccione o dia de vencimento.'},{status:422})
    if (tipo === 'academico' && ((dueMode && (expectedDueDay === undefined || !expectedPriceRules || (dueMode==='specific' && expectedDueDay!==null))) ||
      (!dueMode && (expectedDueDay!==undefined || expectedPriceRules!==undefined)) ||
      (pricingRules??[]).some(rule=>rule.diaVencimento!==undefined && (dueMode!=='specific' && rule.diaVencimento!==diaVencimento))))
      return NextResponse.json({ok:false,error:'Confirme o modo de vencimento e reveja os preços do ano lectivo.'},{status:422})
    const anoParaSetup = anoLetivo || new Date().getFullYear()
    const normalizedPricingRules = (pricingRules ?? [])
      .map((rule) => ({
        cursoNome: rule.cursoNome.trim(),
        classeNome: rule.classeNome.trim(),
        valorMatricula: Number(rule.valorMatricula ?? 0),
        valorMensalidade: Number(rule.valorMensalidade ?? 0),
        diaVencimento: rule.diaVencimento,
      }))
      .filter((rule) => rule.cursoNome && rule.classeNome)
    const normalizedMatrix = (matrix ?? [])
      .map((row) => ({
        nome: row.nome.trim(),
        cursoKey: row.cursoKey.trim(),
        cursoNome: row.cursoNome?.trim() || row.cursoKey.trim(),
        manha: turnos?.['Manhã']===false?0:Number(row.manha ?? 0),
        tarde: turnos?.['Tarde']===false?0:Number(row.tarde ?? 0),
        noite: turnos?.['Noite']===false?0:Number(row.noite ?? 0),
        opcoes_curriculares_turma: row.opcoes_curriculares_turma,
        subjectOptionsByPresetId:row.subjectOptionsByPresetId,
        turmaChoices:row.turmaChoices,
      }))
      .filter((row) => row.nome && row.cursoKey)
    // Validate the complete plan and stable model identities before provisioning.
    const requestedSubjects=new Map<string,{course:string;grade:string}>();
    const requestedClasses=new Set<string>();
    for(const row of normalizedMatrix){
      const rowKey=row.cursoKey+"::"+row.nome;
      if(requestedClasses.has(rowKey))return NextResponse.json({ok:false,error:'Classe repetida na preparação.'},{status:422});
      requestedClasses.add(rowKey);
      for(const shift of ['manha','tarde','noite'] as const) {
        if(!validPresetCohortPlan(row.subjectOptionsByPresetId??{},row.turmaChoices?.[shift],row[shift]))return NextResponse.json({ok:false,error:'Seleccione as disciplinas de cada turma.'},{status:422});
      }
      for(const id of Object.keys(row.subjectOptionsByPresetId??{})){
        if(requestedSubjects.has(id))return NextResponse.json({ok:false,error:'Disciplina repetida na preparação.'},{status:422});
        requestedSubjects.set(id,{course:row.cursoKey,grade:row.nome});
      }
    }
    if(requestedSubjects.size>0){
      if(requestedSubjects.size>1000)return NextResponse.json({ok:false,error:'Demasiadas disciplinas na preparação.'},{status:422});
      const ids=[...requestedSubjects.keys()];
      // Bounded batches avoid oversized PostgREST URLs.
      for(let i=0;i<ids.length;i+=100){
        const batch=ids.slice(i,i+100);
        const {data:subjects,error:subjectsError}=await (sserver as any).from('curriculum_preset_subjects').select('id,preset_id,grade_level,is_active').in('id',batch);
        if(subjectsError||subjects?.length!==batch.length||subjects.some((subject:any)=>{const expected=requestedSubjects.get(subject.id);return !expected||subject.is_active!==true||subject.preset_id!==expected.course||String(subject.grade_level).trim()!==expected.grade;}))
          return NextResponse.json({ok:false,error:'As disciplinas do modelo mudaram. Reveja a classe.'},{status:422});
      }
    }
    let finalizeSummary: FinalizeSummary | null = null
    let nextPathResolved = nextPath ?? `/escola/${escolaParam}/admin/dashboard`

    // 3) Bloqueia onboarding para escolas suspensas/excluídas
    const { data: esc, error: escError } = await sserver.from('escolas').select('status, needs_academic_setup').eq('id', escolaIdResolved).limit(1)
    if (escError || !esc?.length) return NextResponse.json({ ok: false, error: 'Não foi possível verificar o estado da escola.' }, { status: 403 })
    if (tipo !== 'academico' && esc[0].needs_academic_setup) return NextResponse.json({ ok:false,error:'Conclua primeiro a configuração académica.' }, { status:409 })
    const status = esc?.[0]?.status
    if (status === 'excluida') return NextResponse.json({ ok: false, error: 'Escola excluída não permite finalizar onboarding.' }, { status: 400 })
    if (status === 'suspensa') return NextResponse.json({ ok: false, error: 'Escola suspensa por pagamento. Regularize para finalizar onboarding.' }, { status: 400 })

    // --- LOGICA FINANCEIRA (Novo) ---
    if (tipo === 'academico') {
      const { data: anoLetivoRow, error: anoLetivoError } = await sserver
        .from('anos_letivos')
        .select('id')
        .eq('escola_id', escolaIdResolved)
        .eq('ano', anoParaSetup)
        .eq('ativo', true)
        .maybeSingle()

      if (anoLetivoError || !anoLetivoRow?.id) {
        throw new Error('Ano letivo não encontrado para finalizar o setup académico.')
      }

      const { data: periodosRows, error: periodosError } = await sserver
        .from('periodos_letivos')
        .select('id, numero, peso, source_template_id, source_item_id, offering_id, tipo')
        .eq('escola_id', escolaIdResolved)
        .eq('ano_letivo_id', anoLetivoRow.id)
        .order('numero', { ascending: true })

      if (periodosError) {
        throw new Error(`Erro ao validar períodos letivos: ${periodosError.message}`)
      }

      const periodos = periodosRows ?? []
      const totalPeso = periodos.reduce((sum, periodo: any) => sum + Number(periodo.peso ?? 0), 0)
      if (anoParaSetup >= 2026 &&
        (periodos.length !== 3 || totalPeso !== 100 ||
          periodos.some((periodo) => periodo.tipo !== 'TRIMESTRE' ||
            periodo.offering_id !== null || !periodo.source_template_id || !periodo.source_item_id))) {
        throw new Error('Os três trimestres devem estar sincronizados com o calendário oficial antes de finalizar.')
      }
      const requestedTurmas = normalizedMatrix.reduce(
        (sum, row) => sum + row.manha + row.tarde + row.noite,
        0,
      )

      if (normalizedMatrix.length === 0 || requestedTurmas <= 0) {
        throw new Error('Defina pelo menos uma turma na matriz antes de finalizar.')
      }

      const priceKeys = new Set<string>();
      const availablePrices = new Set(normalizedMatrix.map(row => row.cursoNome.trim().toLowerCase() + "::" + row.nome.trim().toLowerCase()));
      for (const rule of normalizedPricingRules) {
        const key = rule.cursoNome.trim().toLowerCase() + "::" + rule.classeNome.trim().toLowerCase();
        if (priceKeys.has(key) || !availablePrices.has(key)) return NextResponse.json({ ok: false, error: 'Reveja os preços por curso e classe.' }, { status: 422 });
        priceKeys.add(key);
      }
      const stableKey = (operation: string, course: string, params: unknown) =>
        createHash('sha256').update(JSON.stringify([operation, escolaIdResolved, anoParaSetup, course, params])).digest('hex');
      if (sessionId && sessionId !== anoLetivoRow.id) {
        return NextResponse.json({ ok: false, error: 'O ano lectivo mudou. Volte ao primeiro passo.' }, { status: 409 })
      }
      const attemptId = randomUUID()
      const planHash = stableKey('finalize', anoLetivoRow.id, payload)
      const finalizeArgs = {
        p_escola: escolaIdResolved, p_ano: anoParaSetup, p_session: anoLetivoRow.id,
        p_actor: user.id, p_attempt: attemptId, p_hash: planHash,
      }
      const { data: rotation, error: rotationError } = await (sserver as any).rpc('klasse_password_rotation_status')
      if (rotationError || !rotation || rotation.required !== false || rotation.session_stale !== false) {
        return NextResponse.json({ ok: false, error: 'Confirme o seu acesso antes de continuar.' }, { status: 403 })
      }
      const { data: started, error: beginError } = await (admin as any).rpc('klasse_onboarding_finalize_v1', { ...finalizeArgs, p_action: 'begin' })
      if (beginError || started?.ok !== true) {
        console.error('Onboarding begin failed:', beginError)
        return NextResponse.json({ ok: false, error: beginError?.code === '55P03'
          ? 'A configuração já está em processamento. Tente novamente.'
          : beginError?.message === 'ONBOARDING_ALREADY_COMPLETED'
            ? 'A escola já foi configurada. Utilize as configurações da escola para fazer alterações.'
            : 'Não foi possível iniciar a finalização.' }, { status: beginError?.code === '42501' ? 403 : 409 })
      }
      if (started.completed) return NextResponse.json({ ok: true, nextPath, summary: started.summary, invites: { sent: [], updated: [], failed: [] } })
      releaseAttempt = async () => {
        const { error } = await (admin as any).rpc('klasse_onboarding_finalize_v1', { ...finalizeArgs, p_action: 'release' })
        if (error) console.error('Onboarding attempt release failed:', error)
      }
      const completionPlan = new Map<string, {curso_id:string;classe_id:string;turno:string;quantidade:number;choices:Record<string,string>}>()
      // Historical setup may normalize legacy weights; the published MED
      // weights must never be silently recalculated during finalization.
      if (anoParaSetup < 2026 && periodos.length > 0 && totalPeso !== 100) {
        const basePeso = Math.floor(100 / periodos.length)
        const pesoRemainder = 100 - (basePeso * periodos.length)

        for (const [index, periodo] of periodos.entries()) {
          const peso = basePeso + (index < pesoRemainder ? 1 : 0)
          const { error: periodoUpdateError } = await admin
            .from('periodos_letivos')
            .update({ peso })
            .eq('id', periodo.id)
            .eq('escola_id', escolaIdResolved)

          if (periodoUpdateError) {
            throw new Error(`Erro ao normalizar pesos dos períodos: ${periodoUpdateError.message}`)
          }
        }
      }

      const rowsByCourse = new Map<string, typeof normalizedMatrix>()
      const resolvedCourseIds = new Map<string, string>()
      const resolvedClassIds = new Map<string, string>()
      const pricingClassKey = (cursoNome: string, classeNome: string) =>
        `${cursoNome.trim().toLowerCase()}::${classeNome.trim().toLowerCase()}`
      for (const row of normalizedMatrix) {
        const existing = rowsByCourse.get(row.cursoKey) ?? []
        existing.push(row)
        rowsByCourse.set(row.cursoKey, existing)
      }

      for (const [cursoKey, courseRows] of rowsByCourse.entries()) {
        const cursoNome = courseRows[0]?.cursoNome || cursoKey
        // Resolve and install the course only inside the canonical RPC.
        // Never rewrite an existing school course by name or by preset.
        const subjectOptionsByPresetId=Object.assign({},...courseRows.map(row=>row.subjectOptionsByPresetId??{}));
        const cargaByClass=Object.fromEntries(Object.entries(payload.curriculumOverrides??{}).filter(([key])=>key.startsWith(cursoKey+'::')).map(([key,value])=>{const [grade,...name]=key.slice(cursoKey.length+2).split('::');return [name.join('::')+'::'+grade,value];}));
        const advancedConfig = {
          subjectOptionsByPresetId,
          cargaByClass,
          classes: Array.from(new Set(courseRows.map((row) => row.nome))),
          turnos: {
            manha: courseRows.some((row) => row.manha > 0) || Boolean(turnos?.["Manhã"]),
            tarde: courseRows.some((row) => row.tarde > 0) || Boolean(turnos?.["Tarde"]),
            noite: courseRows.some((row) => row.noite > 0) || Boolean(turnos?.["Noite"]),
          },
        }

        const { data: installRaw, error: installError } = await (sserver as any).rpc(
          'curriculo_install_orchestrated',
          {
            p_escola_id: escolaIdResolved,
            p_preset_key: cursoKey,
            p_ano_letivo_id: anoLetivoRow.id,
            p_auto_publish: true,
            p_generate_turmas: false,
            p_custom_data: { label: cursoNome },
            p_advanced_config: advancedConfig,
            p_idempotency_key: stableKey('curriculum', cursoKey, { cursoNome, advancedConfig }),
          },
        )

        if (installError) {
          throw new Error(`Erro ao instalar currículo de ${cursoNome}: ${installError.message}`)
        }

        const installResult = Array.isArray(installRaw) ? installRaw[0] : installRaw
        if (installResult?.ok !== true && installResult?.step !== 'already_published') {
          throw new Error(
            installResult?.error ||
              installResult?.message ||
              `Falha ao publicar currículo de ${cursoNome}.`,
          )
        }

        let cursoId = installResult?.applied?.curso_id as string | undefined
        if (!cursoId) {
          const { data: cursoRow, error: cursoError } = await sserver
            .from('cursos')
            .select('id')
            .eq('escola_id', escolaIdResolved)
            .eq('curriculum_key', cursoKey)
            .maybeSingle()

          if (cursoError || !cursoRow?.id) {
            throw new Error(`Curso não resolvido após instalação do currículo ${cursoNome}.`)
          }
          cursoId = cursoRow.id
        }
        resolvedCourseIds.set(cursoNome.trim().toLowerCase(), cursoId)

        const offering = await ensureCurriculumCourseOffering(sserver, escolaIdResolved, cursoId, cursoKey)
        if (offering.error || !offering.offeringId) {
          throw new Error(`Currículo publicado, mas o calendário não foi associado para ${cursoNome}: ${offering.error}`)
        }

        const classNames = Array.from(new Set(courseRows.map((row) => row.nome)))
        const { data: classRows, error: classError } = await sserver
          .from('classes')
          .select('id, nome')
          .eq('escola_id', escolaIdResolved)
          .eq('curso_id', cursoId)
          .in('nome', classNames)

        if (classError) {
          throw new Error(`Erro ao carregar classes de ${cursoNome}: ${classError.message}`)
        }

        const classIdByName = new Map<string, string>(
          (classRows ?? []).map((row: any) => [String(row.nome), String(row.id)]),
        )
        for (const [className, classId] of classIdByName.entries()) {
          resolvedClassIds.set(pricingClassKey(cursoNome, className), classId)
        }

        // Translate preset identities to the school catalog through the published matrix.
        const {data:published,error:publishedError}=await (sserver as any).from('curso_curriculos').select('id').eq('escola_id',escolaIdResolved).eq('curso_id',cursoId).eq('ano_letivo_id',anoLetivoRow.id).eq('status','published');
        if(publishedError||!published?.length)throw new Error('Currículo publicado indisponível.');
        const {data:groupRows,error:groupError}=await (sserver as any).from('curso_matriz').select('classe_id,preset_subject_id,disciplina_id,grupo_opcao_turma').eq('escola_id',escolaIdResolved).eq('curso_id',cursoId).eq('ativo',true).in('curso_curriculo_id',published.map((c:any)=>c.id)).not('grupo_opcao_turma','is',null).limit(1001);
        if(groupError||groupRows?.length>1000)throw new Error('Não foi possível carregar as escolhas curriculares.');
        const turmasPayload=courseRows.flatMap(row=>{
          const classeId=classIdByName.get(row.nome);
          if(!classeId)throw new Error('Classe não encontrada.');
          const entries=(groupRows??[]).filter((g:any)=>g.classe_id===classeId);
          const groups=[...new Set<string>(entries.map((g:any)=>g.grupo_opcao_turma))];
          return (['manha','tarde','noite'] as const).flatMap(shift=>{
            const turno=shift==='manha'?'M':shift==='tarde'?'T':'N';
            if(!row[shift])return [];
            if(!groups.length){
              if(Object.values(row.subjectOptionsByPresetId??{}).some(o=>o.group))throw new Error('O currículo já existente tem escolhas diferentes. Reveja o currículo da escola.');
              return [{classeId,nome:row.nome,turno,quantidade:row[shift],opcoes_curriculares_turma:row.opcoes_curriculares_turma}];
            }
            return Array.from({length:row[shift]},(_,i)=>{
              const input=row.turmaChoices?.[shift]?.[i];
              const choices:Record<string,string>={};
              for(const group of groups){
                const matching=entries.filter((g:any)=>g.grupo_opcao_turma===group&&(input?g.preset_subject_id===input[group]:g.disciplina_id===row.opcoes_curriculares_turma?.[group]));
                if(matching.length!==1)throw new Error('Seleccione as disciplinas do currículo publicado de '+row.nome+'.');
                choices[group]=matching[0].disciplina_id;
              }
              return {classeId,nome:row.nome,turno,quantidade:1,opcoes_curriculares_turma:choices};
            });
          });
        });

        for (const planned of turmasPayload) {
          const choices = Object.fromEntries(Object.entries(planned.opcoes_curriculares_turma ?? {}).sort(([a],[b]) => a.localeCompare(b))) as Record<string,string>
          const key = JSON.stringify([cursoId,planned.classeId,planned.turno,choices])
          const existing = completionPlan.get(key)
          if (existing) existing.quantidade += planned.quantidade
          else completionPlan.set(key,{curso_id:cursoId,classe_id:planned.classeId,turno:planned.turno,quantidade:planned.quantidade,choices})
        }
        if (turmasPayload.length === 0) {
          continue
        }

        const { data: turmasRaw, error: turmasError } = await (sserver as any).rpc(
          'gerar_turmas_from_curriculo',
          {
            p_escola_id: escolaIdResolved,
            p_curso_id: cursoId,
            p_ano_letivo: anoParaSetup,
            p_generation_params: {
              cursoId,
              anoLetivo: anoParaSetup,
              turmas: turmasPayload,
            },
            p_idempotency_key: stableKey('turmas', cursoId, turmasPayload),
          },
        )

        if (turmasError) {
          throw new Error(`Erro ao gerar turmas de ${cursoNome}: ${turmasError.message}`)
        }

        const turmasResult = Array.isArray(turmasRaw) ? turmasRaw[0] : turmasRaw
        if (turmasResult?.ok !== true) {
          throw new Error(
            turmasResult?.message ||
              turmasResult?.error ||
              `Falha ao gerar turmas de ${cursoNome}.`,
          )
        }
      }

      let pricingRows: Array<{curso_id: string; classe_id: string; valor_matricula: number; valor_mensalidade: number; dia_vencimento: number}> = []
      if (normalizedPricingRules.length > 0) {
        if (normalizedMatrix.length === 0) {
          throw new Error('Defina a matriz académica antes de gravar preços por curso e classe.')
        }

        const unresolvedPricingRules = normalizedPricingRules.filter((rule) => {
          const cursoId = resolvedCourseIds.get(rule.cursoNome.trim().toLowerCase())
          if (!cursoId) return true
          return !resolvedClassIds.has(pricingClassKey(rule.cursoNome, rule.classeNome))
        })

        if (unresolvedPricingRules.length > 0) {
          const firstMissing = unresolvedPricingRules[0]
          throw new Error(
            `Preço específico sem estrutura académica correspondente: ${firstMissing.cursoNome} / ${firstMissing.classeNome}.`,
          )
        }

        pricingRows = normalizedPricingRules.map((rule) => {
          const cursoId = resolvedCourseIds.get(rule.cursoNome.trim().toLowerCase())
          const classeId = resolvedClassIds.get(pricingClassKey(rule.cursoNome, rule.classeNome))
          if (!cursoId || !classeId) {
            throw new Error(
              `Preço específico sem estrutura académica correspondente: ${rule.cursoNome} / ${rule.classeNome}.`,
            )
          }

          return {
            escola_id: escolaIdResolved,
            ano_letivo: anoParaSetup,
            curso_id: cursoId,
            classe_id: classeId,
            dia_vencimento: rule.diaVencimento ?? diaVencimento!,
            valor_matricula: rule.valorMatricula,
            valor_mensalidade: rule.valorMensalidade,
            multa_atraso_percentual: 0,
            multa_diaria: 0,
          }
        })

      }

      // The first step creates the MED year/terms. Only after the courses
      // have been installed can their own exam/event rules be applied.
      if (anoParaSetup >= 2026) {
        const calendarApplied = await prepareCanonicalMedCalendar({
          db: sserver as any, escolaId: escolaIdResolved,
          userId: user.id, anoBase: anoParaSetup,
        })
        const response = await calendarApplied.json()
        if (!calendarApplied.ok || response?.ok !== true) {
          throw new Error(response?.error || 'O calendário dos cursos ainda não está reconciliado.')
        }
      }

      try {
        await (sserver as any).rpc('refresh_mv_turmas_para_matricula')
      } catch {
        // best effort only
      }

      const operationalBase = await autoPrepareOperationalBase(sserver as any, escolaIdResolved, anoLetivoRow.id)
      nextPathResolved = nextPath ?? `/escola/${escolaParam}/admin/dashboard`
      const pendingActions: FinalizePendingAction[] = []

      if (operationalBase.horariosPendentesTurmas.length > 0) {
        pendingActions.push({
          title: 'Revisar horários pendentes',
          detail: `${operationalBase.horariosPendentesTurmas.length} turma(s) ainda precisam de ajuste fino no quadro.`,
          href: `/escola/${escolaParam}/admin/configuracoes/sistema`,
        })
      }

      pendingActions.push({
        title: 'Ajustar turmas e currículo',
        detail: 'Se precisar mexer em classes, disciplinas ou cargas, faça isso no painel de turmas e currículo.',
        href: `/escola/${escolaParam}/admin/configuracoes/turmas`,
      })
      pendingActions.push({
        title: 'Editar quadro de horários',
        detail: 'Use o quadro para trocar tempos, professores e salas sem refazer o onboarding.',
        href: `/escola/${escolaParam}/horarios/quadro`,
      })
      pendingActions.push({
        title: 'Revisar calendário e regras',
        detail: 'Calendário letivo, avaliação e frequência podem ser refinados depois do arranque.',
        href: `/escola/${escolaParam}/admin/configuracoes/calendario`,
      })

      finalizeSummary = {
        school_name: schoolName || null,
        curriculos_publicados: rowsByCourse.size,
        cursos_processados: rowsByCourse.size,
        turmas_planeadas: requestedTurmas,
        professores_auto_atribuidos: operationalBase.professoresAutoAtribuidos,
        cargas_auto_corrigidas: operationalBase.cargasAutoCorrigidas,
        horarios_publicados: operationalBase.horariosPublicadosTurmas.length,
        horarios_pendentes: operationalBase.horariosPendentesTurmas.length,
        horarios_publicados_turmas: operationalBase.horariosPublicadosTurmas,
        horarios_pendentes_turmas: operationalBase.horariosPendentesTurmas,
        pending_actions: pendingActions,
        next_steps: [
          'Revise o resumo final e confirme as áreas operacionais verdes.',
          'Use os atalhos do resumo para ajustar currículo, calendário ou horários quando necessário.',
          'Siga para o dashboard e acompanhe os primeiros lançamentos da escola.',
        ],
      }
      // Recheck session immediately before the privileged commit.
      const { data: finalRotation, error: finalRotationError } = await (sserver as any).rpc('klasse_password_rotation_status')
      const { data: finalUser } = await sserver.auth.getUser()
      if (finalRotationError || finalRotation?.required !== false || finalRotation?.session_stale !== false || finalUser?.user?.id !== user.id) {
        return NextResponse.json({ ok: false, error: 'A sessão expirou. Entre novamente para finalizar.' }, { status: 403 })
      }
      const { data: committed, error: commitError } = await (admin as any).rpc('klasse_onboarding_finalize_v1', {
        ...finalizeArgs, p_action:'commit', p_plan:[...completionPlan.values()],
        p_finance:{iban:iban?.trim()||null,matricula:valorMatricula??null,mensalidade:valorMensalidade??null,dia:diaVencimento??null,prices:dueMode?{due_mode:dueMode,expected_day:expectedDueDay,expected_rules:expectedPriceRules,rules:pricingRows}:pricingRows},
        p_summary:finalizeSummary,
      })
      if (commitError || committed?.ok !== true || committed?.completed !== true) {
        console.error('Onboarding commit failed:', commitError)
        const errors: Record<string,string> = {
          ONBOARDING_DUE_CHOICE_REQUIRED:'Seleccione e confirme o vencimento antes de finalizar.',
          TUITION_DUE_STALE:'O preçário mudou. Actualize e reveja os vencimentos antes de finalizar.',
          TUITION_DUE_COMMON_ACTIVE:'Já existe vencimento comum. Reveja a configuração antes de finalizar.',
          TUITION_DUE_CONCURRENT_CHANGE:'O preçário está a ser alterado. Actualize e tente novamente.',
          INVALID_PRICING:'Reveja os preços e os vencimentos antes de finalizar.',
          PRICING_RECONCILIATION_REQUIRED:'Existem preços gerais duplicados. Reveja os preços antes de finalizar.',
          ONBOARDING_PREFERENCES_MISSING:'Guarde primeiro as regras de avaliação e frequência.',
          ONBOARDING_CALENDAR_MISSING:'Confirme o calendário lectivo antes de finalizar.',
          ONBOARDING_CURRICULUM_MISSING:'Reveja os currículos publicados.',
          ONBOARDING_CLASSES_MISSING:'Algumas turmas ainda não estão prontas. Reveja a matriz e tente novamente.',
          ONBOARDING_OFFERING_CALENDAR_MISSING:'Confirme o calendário dos cursos.',
          ONBOARDING_YEAR_NOT_ACTIVE:'O ano lectivo mudou. Volte ao primeiro passo.',
          ONBOARDING_ATTEMPT_EXPIRED:'A operação expirou. Tente novamente.',
        }
        return NextResponse.json({ ok:false,error:errors[commitError?.message??''] || 'Não foi possível concluir a configuração. Tente novamente.' },
          { status: commitError?.code === '42501' ? 403 : 409 })
      }
      invalidateEscolaSlugCache(oldSlug)
      return NextResponse.json({ok:true,nextPath:nextPathResolved,summary:committed.summary,invites:{sent:[],updated:[],failed:[]}})

    }

    // 4) Atualizações via RLS (user context)

    // 3.1) Update escola basics
    const escolaUpdate = {
      ...(schoolName ? { nome: schoolName } : {}),
      ...(primaryColor ? { cor_primaria: primaryColor } : {}),
      ...((typeof logoUrl === 'string' && logoUrl.length > 0) ? { logo_url: logoUrl } : {}),
      onboarding_finalizado: true,
      onboarding_completed_at: new Date().toISOString(),
      onboarding_completed_by: user.id,
    }

    const { data: completedSchool, error: errUpdate } = await sserver.from('escolas').update(escolaUpdate).eq('id', escolaIdResolved).select('id').maybeSingle()
    if (errUpdate || !completedSchool) {
      return NextResponse.json(
        { ok: false, error: errUpdate?.message || 'Falha ao atualizar escola' },
        { status: 400 }
      )
    }

    const { data: escolaAfter } = await sserver
      .from('escolas')
      .select('slug')
      .eq('id', escolaIdResolved)
      .maybeSingle()
    const newSlug = escolaAfter?.slug ?? null

    invalidateEscolaSlugCache(oldSlug)
    invalidateEscolaSlugCache(newSlug)

    // 3.2) Lógica de criação de turma legada removida pois não está em conformidade com o novo modelo acadêmico.
    // A criação de turmas deve ser feita via fluxo de configuração acadêmica, que exige mais contexto (currículo, ano letivo).


    // 3.3) Create cursos if provided
    if (subjects && subjects.trim()) {
      const list = Array.from(new Set(
        subjects
          .split(',')
          .map((s: string) => s.trim())
          .filter(Boolean)
      ))

      if (list.length) {
        const { data: existing } = await sserver
          .from('cursos')
          .select('nome')
          .eq('escola_id', escolaIdResolved)
          .in('nome', list)

        const existingNames = new Set<string>((existing || []).map((r) => r.nome))
        const toCreate = list.filter((nome) => !existingNames.has(nome))

        if (toCreate.length) {
          const cursoRows = toCreate.map((nome) => ({
            nome,
            escola_id: escolaIdResolved,
            codigo: nome.substring(0, 10).toUpperCase() // Cursos require codigo
          }))
          const { error: subjectsError } = await sserver.from('cursos').insert(cursoRows)
          if (subjectsError) {
            return NextResponse.json({ ok: true, warning: subjectsError.message })
          }
        }
      }
    }

    // 3.4) Optional: invite initial staff (professor/secretaria) if emails provided
    const invites: Array<{ email: string; papel: 'professor' | 'secretaria'; nome?: string | null }> = []
    if (teacherEmail) invites.push({ email: teacherEmail, papel: 'professor' })
    if (staffEmail) invites.push({ email: staffEmail, papel: 'secretaria' })

    const inviteResult = { sent: [] as string[], updated: [] as string[], failed: [] as string[] }

    for (const inv of invites) {
      try {
        const papel = inv.papel === 'professor' ? 'professor' : 'secretaria'
        const { data: profile, error: profileError } = await sserver.from('profiles')
          .select('user_id,role,escola_id,deleted_at').eq('email', inv.email.trim().toLowerCase()).maybeSingle()
        if (profileError || !profile || profile.deleted_at || profile.escola_id !== escolaIdResolved || profile.role !== mapPapelToGlobalRole(papel)) {
          inviteResult.failed.push(inv.email)
          continue
        }
        const { data: membership, error: membershipError } = await sserver.from('escola_users')
          .select('papel').eq('user_id',profile.user_id).eq('escola_id',escolaIdResolved).maybeSingle()
        if (membershipError || membership?.papel !== papel) {
          inviteResult.failed.push(inv.email)
          continue
        }
        // Existing account already provisioned. Never implicitly reassign role or tenant.
        inviteResult.updated.push(inv.email)
      } catch (_) {
        inviteResult.failed.push(inv.email)
      }
    }

    recordAuditServer({
      escolaId: escolaIdResolved,
      portal: 'admin_escola',
      acao: 'ONBOARDING_FINALIZADO',
      entity: 'escolas',
      entityId: escolaIdResolved,
      details: {
        tipo: tipo ?? 'geral',
        sessionId: sessionId ?? null,
        convites: inviteResult,
      },
    }).catch(() => null)

    return NextResponse.json({
      ok: true,
      nextPath: nextPath ?? `/escola/${escolaParam}/admin/dashboard`,
      invites: inviteResult,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('Onboarding finalization error:', err)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  } finally {
    if (releaseAttempt) { try { await releaseAttempt() } catch (error) { console.error('Onboarding release error:', error) } }
  }
}
