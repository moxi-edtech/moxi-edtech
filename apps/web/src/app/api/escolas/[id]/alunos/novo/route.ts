import { retryRolledBackTransaction } from "@/lib/student-integrity/retry-transaction";
import { identityConflictResponse, isIdentityConflict } from "@/lib/student-integrity/conflict-response";
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServer } from '@/lib/supabaseServer'
import { hasPermission } from '@/lib/permissions'
import { buildPlanLimitError, checkAlunoPlanLimit } from '@/lib/plan/limits'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'

const BodySchema = z.object({
  nome: z.string().trim().min(1, 'Informe o nome'),
  email: z.string().email().optional().nullable(),
  // Campos extras
  data_nascimento: z.string().optional().nullable(),
  sexo: z.enum(['M', 'F', 'O', 'N']).optional().nullable(),
  bi_numero: z.string().optional().nullable(),
  naturalidade: z.string().optional().nullable(),
  provincia: z.string().optional().nullable(),
  responsavel_nome: z.string().optional().nullable(),
  responsavel_contato: z.string().optional().nullable(),
  encarregado_relacao: z.string().optional().nullable(),
})

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: escolaId } = await context.params

  try {
    const bodyRaw = await req.json()
    const parse = BodySchema.safeParse(bodyRaw)

    if (!parse.success) {
      return NextResponse.json(
        { ok: false, error: parse.error.issues[0]?.message || 'Dados inválidos' },
        { status: 400 },
      )
    }

    const body = parse.data
    const s = await supabaseServer()
    const { data: userRes } = await s.auth.getUser()
    const user = userRes?.user

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })
    }

    const resolvedEscolaId = await resolveEscolaIdForUser(s as any, user.id, escolaId)
    if (!resolvedEscolaId) {
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    }

    // 1. Verificação de Permissões
    const { data: vinc } = await s
      .from('escola_users')
      .select('papel')
      .eq('user_id', user.id)
      .eq('escola_id', resolvedEscolaId)
      .limit(1)
    const papel = (vinc?.[0] as any)?.papel || null

    if (!hasPermission(papel as any, 'criar_matricula')) {
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    }

    const { data: profCheck } = await s
      .from('profiles' as any)
      .select('escola_id')
      .eq('user_id', user.id)
      .maybeSingle()

    if (!profCheck || (profCheck as any).escola_id !== resolvedEscolaId) {
      return NextResponse.json({ ok: false, error: 'Perfil não vinculado à escola' }, { status: 403 })
    }

    // Student and durable Auth job commit together. No external account is
    // created before the database has accepted this identity and plan quota.
    if (!body.email) return NextResponse.json({ok:false,error:'E-mail obrigatório.'},{status:400})
    const {data:registration,error:registrationErr}=await retryRolledBackTransaction<{data:any;error:{code?:string;message?:string}|null}>(() => (s as any).rpc('student_integrity_register',{
      p_escola_id:resolvedEscolaId,p_payload:body,
    }))
    if (isIdentityConflict(registrationErr?.message)) return identityConflictResponse(s as any,resolvedEscolaId,'registration')
    if (registrationErr?.message==='PLAN_LIMIT') {
      const check=await checkAlunoPlanLimit(s as any,resolvedEscolaId,1)
      return NextResponse.json(buildPlanLimitError(resolvedEscolaId,check),{status:403})
    }
    if (registrationErr || registration?.ok!==true || typeof registration.id!=='string') {
      return NextResponse.json({ok:false,error:'Não foi possível concluir o cadastro.'},{status:registrationErr?.code==='42501'?403:registrationErr?.code==='22023'||registrationErr?.code==='22007'?400:503})
    }
    return NextResponse.json({ok:true,id:registration.id,reused:registration.reused===true,auth_pending:typeof registration.event_id==='string',numero_processo_login:null})

  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
