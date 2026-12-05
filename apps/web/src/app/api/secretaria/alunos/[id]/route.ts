import { retryRolledBackTransaction } from "@/lib/student-integrity/retry-transaction";
import { identityConflictResponse, isIdentityConflict } from "@/lib/student-integrity/conflict-response";
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireRoleInSchool } from '@/lib/authz'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { recordAuditServer } from '@/lib/audit'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { applyKf2ListInvariants } from '@/lib/kf2'
import { K12_SECRETARIA_OPERACIONAL_ROLE_GROUP } from '@/lib/roles'
import { AcademicYearContextError, resolveAcademicYearContext, type AcademicWorkspaceMode } from '@/lib/academic-year/context'

import { studentRecordPatchSchema } from '@/lib/student-records/contract'
import { studentIntakeProjectionSchema } from '@/lib/student-records/intake-context'

const UpdateSchema = z.object({
  student_record_patch: studentRecordPatchSchema.optional(),
  nome: z.string().trim().min(2, 'Informe o nome completo').max(160, 'Nome demasiado longo').optional(),
  nome_anterior: z.string().nullable().optional(),
  email: z.string().email('Email inválido').nullable().or(z.string().length(0)).optional(),
  telefone: z.string().trim().nullable().optional(),
  data_nascimento: z.string().nullable().optional(),
  sexo: z.enum(['M','F','O','N']).nullable().optional(),
  bi_numero: z.string().trim().nullable().optional(),
  tipo_documento: z.string().trim().nullable().optional(),
  numero_documento: z.string().trim().nullable().optional(),
  naturalidade: z.string().trim().nullable().optional(),
  provincia: z.string().trim().nullable().optional(),
  pai_nome: z.string().trim().nullable().optional(),
  mae_nome: z.string().trim().nullable().optional(),
  nif: z.string().trim().nullable().optional(),
  endereco: z.string().trim().nullable().optional(),
  encarregado_relacao: z.string().trim().nullable().optional(),
  encarregado_email: z.string().trim().email().nullable().or(z.string().length(0)).optional(),
  responsavel: z.string().trim().nullable().optional(),
  telefone_responsavel: z.string().trim().nullable().optional(),
  responsavel_financeiro_nome: z.string().trim().nullable().optional(),
  responsavel_financeiro_nif: z.string().trim().nullable().optional(),
  mesmo_que_encarregado: z.boolean().nullable().optional(),
  status: z.enum(['ativo', 'inativo', 'suspenso', 'pendente', 'trancado', 'concluido', 'transferido', 'desistente']).optional(),
  documentos: z.record(z.unknown()).nullable().optional(),
  campos_extras: z.record(z.unknown()).nullable().optional(),
})

// GET aluno details (alunos + profiles)
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const alunoId = id
    const requestedAcademicYearId = new URL(req.url).searchParams.get('ano_letivo_id')
    if (requestedAcademicYearId && !z.string().uuid().safeParse(requestedAcademicYearId).success) {
      return NextResponse.json({ ok: false, error: 'Ano letivo inválido' }, { status: 400 })
    }
    const s = await supabaseServerTyped<any>()
    const { data: userRes } = await s.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    let requestedAcademicMode: AcademicWorkspaceMode | null = null
    if (requestedAcademicYearId) {
      const academicContext = await resolveAcademicYearContext(s as any, {
        userId: user.id,
        requestedAcademicYearId,
        operation: 'READ',
      })
      requestedAcademicMode = academicContext.mode
    }

    // perfil do requester para escopo da escola
    const { data: prof } = await s
      .from('profiles')
      .select('role, escola_id, current_escola_id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const role = (prof as any)?.role as string | undefined
    let escolaFromProfile = await resolveEscolaIdForUser(s as any, user.id)
    if (!escolaFromProfile) {
      escolaFromProfile = (prof as any)?.current_escola_id || (prof as any)?.escola_id || null
    }
    if (!escolaFromProfile) return NextResponse.json({ ok: false, error: 'Perfil não está vinculado a uma escola' }, { status: 403 })
    const authz = await requireRoleInSchool({
      supabase: s as any,
      escolaId: escolaFromProfile,
      roles: [...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP, 'financeiro', 'diretor', 'admin_secretaria', 'admin_secretario'],
    })
    if (authz.error) return authz.error

    let alunoQuery = s
      .from('alunos')
      .select('id, nome, numero_processo, email, telefone, data_nascimento, sexo, bi_numero, tipo_documento, numero_documento, naturalidade, provincia, pai_nome, mae_nome, nif, endereco, responsavel, responsavel_nome, responsavel_contato, encarregado_nome, encarregado_telefone, encarregado_email, encarregado_relacao, telefone_responsavel, responsavel_financeiro_nome, responsavel_financeiro_nif, mesmo_que_encarregado, documentos, status, created_at, profile_id, escola_id, profiles:profiles!alunos_profile_id_fkey(user_id, email_real, email_auth, nome, telefone, data_nascimento, sexo, bi_numero, naturalidade, provincia, nif, encarregado_relacao, numero_processo_login)')
      .eq('id', alunoId)
      .order('created_at', { ascending: false })
      .limit(1)

    alunoQuery = applyKf2ListInvariants(alunoQuery, { defaultLimit: 1 })

    const { data: aluno, error } = await alunoQuery.maybeSingle()

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 })
    if (!aluno) return NextResponse.json({ ok: false, error: 'Aluno não encontrado' }, { status: 404 })

    let alunoEscolaId = (aluno as any).escola_id
    if (String(alunoEscolaId) !== String(escolaFromProfile)) {
      const { data: vincMatricula, error: vincErr } = await s
        .from('matriculas')
      .select('id')
      .eq('aluno_id', alunoId)
      .eq('escola_id', escolaFromProfile)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

      if (vincErr) return NextResponse.json({ ok: false, error: vincErr.message }, { status: 400 })
      if (!vincMatricula) {
        return NextResponse.json({ ok: false, error: 'Aluno não pertence à escola ativa do usuário' }, { status: 403 })
      }
      alunoEscolaId = escolaFromProfile
    }

    const profObj = Array.isArray((aluno as any).profiles) ? (aluno as any).profiles[0] : (aluno as any).profiles
    let matriculaQuery = s
      .from('matriculas')
      .select('id, turma_id, session_id, ativo, created_at, status, turmas ( nome, turma_codigo, classes ( nome ), cursos ( nome ) )')
      .eq('aluno_id', alunoId)
      .eq('escola_id', alunoEscolaId)

    if (requestedAcademicYearId) {
      matriculaQuery = matriculaQuery.eq('session_id', requestedAcademicYearId)
      if (requestedAcademicMode === 'CURRENT') {
        matriculaQuery = matriculaQuery.eq('ativo', true)
      }
    }

    const { data: matricula } = await matriculaQuery
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const { data: candidatura } = await s
      .from('candidaturas')
      .select('nome_candidato, dados_candidato, created_at')
      .eq('aluno_id', alunoId)
      .eq('escola_id', alunoEscolaId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const turma = Array.isArray((matricula as any)?.turmas) ? (matricula as any)?.turmas?.[0] : (matricula as any)?.turmas
    const curso = Array.isArray((turma as any)?.cursos) ? (turma as any)?.cursos?.[0] : (turma as any)?.cursos
    const classe = Array.isArray((turma as any)?.classes) ? (turma as any)?.classes?.[0] : (turma as any)?.classes
    const dadosCandidato = (candidatura as any)?.dados_candidato ?? {}
    const profileEmail = profObj?.email ?? profObj?.email_real ?? profObj?.email_auth ?? null
    const responsavelNome =
      (aluno as any).responsavel || (aluno as any).responsavel_nome || (aluno as any).encarregado_nome || null
    const responsavelTelefone =
      (aluno as any).telefone_responsavel ||
      (aluno as any).responsavel_contato ||
      (aluno as any).encarregado_telefone ||
      null

    // Source declarations are private, scoped to the chosen year (or the current
    // active calendar). Never expose another school's registration context.
    let projection: z.infer<typeof studentIntakeProjectionSchema> | null = null
    if (String((aluno as any).escola_id) === String(escolaFromProfile)) {
      // NULL delegates active-year resolution to the authorized RPC. It can also
      // supply civil metadata when no active calendar exists.
      const { data: intake, error: intakeError } = await (s as any).rpc('student_year_intake_get', {
        p_escola_id: escolaFromProfile, p_aluno_id: alunoId, p_ano_letivo_id: requestedAcademicYearId ?? null,
      })
      if (!intakeError) {
        const parsed = studentIntakeProjectionSchema.safeParse(intake)
        if (parsed.success) projection = parsed.data
      }
    }
    const intakeContext = projection ? {
      ano_letivo: projection.ano_letivo,
      source: projection.source,
      conflict: projection.conflict,
      declaration: projection.declaration,
    } : null

    return NextResponse.json({
      ok: true,
      item: {
        id: (aluno as any).id,
        nome: (aluno as any).nome ?? profObj?.nome ?? (candidatura as any)?.nome_candidato ?? null,
        responsavel: responsavelNome ?? dadosCandidato?.responsavel_nome ?? null,
        telefone_responsavel: responsavelTelefone ?? dadosCandidato?.responsavel_contato ?? null,
        status: (aluno as any).status,
        profile_id: (aluno as any).profile_id,
        escola_id: alunoEscolaId,
        email: (aluno as any).email ?? profileEmail ?? dadosCandidato?.email ?? null,
        numero_processo_login: profObj?.numero_processo_login ?? null,
        numero_processo: (aluno as any).numero_processo ?? profObj?.numero_processo_login ?? null,
        telefone: (aluno as any).telefone ?? profObj?.telefone ?? dadosCandidato?.telefone ?? null,
        data_nascimento: (aluno as any).data_nascimento ?? profObj?.data_nascimento ?? dadosCandidato?.data_nascimento ?? null,
        sexo: (aluno as any).sexo ?? profObj?.sexo ?? dadosCandidato?.sexo ?? null,
        bi_numero: (aluno as any).bi_numero ?? profObj?.bi_numero ?? dadosCandidato?.bi_numero ?? null,
        tipo_documento: (aluno as any).tipo_documento ?? dadosCandidato?.tipo_documento ?? null,
        numero_documento: (aluno as any).numero_documento ?? dadosCandidato?.numero_documento ?? dadosCandidato?.bi_numero ?? (aluno as any).bi_numero ?? null,
        naturalidade: (aluno as any).naturalidade ?? profObj?.naturalidade ?? dadosCandidato?.naturalidade ?? null,
        provincia: (aluno as any).provincia ?? profObj?.provincia ?? dadosCandidato?.provincia ?? null,
        pai_nome: (aluno as any).pai_nome ?? dadosCandidato?.pai_nome ?? null,
        mae_nome: (aluno as any).mae_nome ?? dadosCandidato?.mae_nome ?? null,
        nif: (aluno as any).nif ?? profObj?.nif ?? dadosCandidato?.nif ?? null,
        endereco: (aluno as any).endereco ?? dadosCandidato?.endereco ?? null,
        encarregado_email: (aluno as any).encarregado_email ?? dadosCandidato?.encarregado_email ?? null,
        encarregado_relacao: (aluno as any).encarregado_relacao ?? profObj?.encarregado_relacao ?? dadosCandidato?.encarregado_relacao ?? null,
        responsavel_financeiro_nome: (aluno as any).responsavel_financeiro_nome ?? dadosCandidato?.responsavel_financeiro_nome ?? null,
        responsavel_financeiro_nif: (aluno as any).responsavel_financeiro_nif ?? dadosCandidato?.responsavel_financeiro_nif ?? null,
        mesmo_que_encarregado: (aluno as any).mesmo_que_encarregado ?? dadosCandidato?.mesmo_que_encarregado ?? null,
        documentos: (aluno as any).documentos ?? dadosCandidato?.documentos ?? {},
        student_record: projection?.student_record ?? null,
        intake_context: intakeContext,
        turma_id: (matricula as any)?.turma_id ?? null,
        turma_nome: (turma as any)?.nome ?? null,
        turma_codigo: (turma as any)?.turma_codigo ?? null,
        classe_nome: (classe as any)?.nome ?? null,
        turma_curso: (curso as any)?.nome ?? null,
      }
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) {
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status })
    }
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}

// PATCH aluno (alunos + profiles)
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const alunoId = id
    const json = await req.json().catch(() => ({}))
    const parsed = UpdateSchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    }
    const body = parsed.data
    const somenteNome = body.nome !== undefined && Object.keys(body).every((key) => key === 'nome' || key === 'nome_anterior')

    // requester + escopo
    const s = await supabaseServerTyped<any>()
    const { data: userRes } = await s.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })
    const { data: prof } = await s
      .from('profiles')
      .select('role, escola_id, current_escola_id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const role = (prof as any)?.role as string | undefined
    let escolaFromProfile = await resolveEscolaIdForUser(s as any, user.id)
    if (!escolaFromProfile) {
      escolaFromProfile = (prof as any)?.current_escola_id || (prof as any)?.escola_id || null
    }
    if (!escolaFromProfile) return NextResponse.json({ ok: false, error: 'Perfil não está vinculado a uma escola' }, { status: 403 })
    const authz = await requireRoleInSchool({
      supabase: s as any,
      escolaId: escolaFromProfile,
      roles: somenteNome
        ? [...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP, 'financeiro', 'admin_secretaria', 'admin_secretario', 'diretor']
        : [...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP, 'financeiro'],
    })
    if (authz.error) return authz.error

    // One SQL transaction covers name, profile mirror and remaining student fields.
    const { data: edited, error: editErr } = await retryRolledBackTransaction<{data:any;error:{code?:string;message?:string}|null}>(() => (s as any).rpc('student_integrity_edit', {
      p_escola_id: escolaFromProfile, p_aluno_id: alunoId, p_patch: body,
    }))
    if (isIdentityConflict(editErr?.message)) return identityConflictResponse(s as any, escolaFromProfile, 'edit', alunoId)
    if (editErr) {
      const status = editErr.code === '40001' || editErr.code === '40P01' ? 409 : editErr.code === '42501' ? 403 : editErr.code === 'P0002' ? 404 : 400
      return NextResponse.json({ok:false,error:status===409?'A ficha foi alterada. Actualize e tente novamente.':status===403?'Sem permissão.':status===404?'Aluno não encontrado.':'Não foi possível guardar os dados.'},{status})
    }
    if (edited?.ok !== true) return NextResponse.json({ok:false,error:'Não foi possível confirmar a edição.'},{status:503})
    if (!somenteNome) {
      await recordAuditServer({escolaId:escolaFromProfile,portal:'secretaria',acao:'ALUNO_ATUALIZADO',entity:'aluno',entityId:alunoId,details:{performed_by:user.id,role}}).catch(()=>null)
    }

    return NextResponse.json({ ok: true })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
