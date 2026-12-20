// apps/web/src/app/api/financeiro/cobrancas/campanhas/nova/route.ts
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireRoleInSchool, type Role } from "@/lib/authz";
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { z } from 'zod';
import { AcademicYearContextError, resolveAcademicYearContext } from '@/lib/academic-year/context';
import { resolveSchoolOperatingProfile } from '@/lib/school-profile/resolve-school-profile';
import { requireFinanceChargeMessages } from '@/lib/school-profile/guards';

const collectionRoles: Role[] = ["secretaria", "admin_secretaria", "admin_secretario", "secretaria_financeiro", "financeiro", "admin_financeiro", "admin", "admin_escola", "staff_admin", "diretor"];

export const dynamic = 'force-dynamic';

const NovaCampanhaSchema = z.object({
  escolaId: z.string().min(1).optional(),
  sms: z.object({
    key: z.string().uuid(), consent: z.literal(true), school: z.string().uuid(),
    targets: z.array(z.object({ matricula: z.string().uuid(), version: z.string().regex(/^[a-f0-9]{64}$/) })).min(1),
  }).optional(),
  nome: z.string().min(1, 'Nome da campanha é obrigatório.'),
  canal: z.enum(['whatsapp', 'sms', 'email', 'push']),
  templateId: z.string().uuid('Template inválido').optional().nullable(),
  destinatariosTipo: z.enum(['todos', 'turma', 'selecionados', 'atraso']),
  destinatariosIds: z.array(z.string().uuid()).optional(),
  turmaId: z.string().uuid().optional().nullable(),
  diasAtrasoMinimo: z.number().int().min(0).optional(),
  dataAgendamento: z.string().datetime('Data de agendamento inválida.'), // ISO string
  mensagemPersonalizada: z.string().optional().nullable(),
  ano_letivo_id: z.string().uuid('Ano letivo inválido.').optional().nullable(),
});

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
    }

    const parsedBody = NovaCampanhaSchema.safeParse(await request.json().catch(() => null));
    if (!parsedBody.success) return NextResponse.json({ error: parsedBody.error.issues }, { status: 400 });

    const escolaId = await resolveEscolaIdForUser(supabase, user.id, parsedBody.data.escolaId ?? parsedBody.data.sms?.school);
    if (!escolaId) return NextResponse.json({ error: 'Escola não identificada' }, { status: 403 });
    const access = await requireRoleInSchool({ supabase, escolaId, roles: collectionRoles, productContext: "k12" });
    if (access.error) return access.error;
    const financeGuard = requireFinanceChargeMessages(await resolveSchoolOperatingProfile(supabase as any, escolaId));
    if (!financeGuard.ok) return NextResponse.json(financeGuard, { status: 409 });

    const {
      nome,
      canal,
      templateId,
      dataAgendamento,
      destinatariosTipo,
      destinatariosIds,
      ano_letivo_id,
    } = parsedBody.data;

    const academicContext = await resolveAcademicYearContext(supabase as any, {
      userId: user.id,
      requestedAcademicYearId: ano_letivo_id,
      requestedEscolaId: escolaId,
      operation: 'WRITE',
    });

    if (canal === 'sms') {
      const sms = parsedBody.data.sms;
      if (request.headers.get('origin') !== new URL(request.url).origin || sms?.school !== escolaId)
        return NextResponse.json({error:'Contexto da escola inválido.'},{status:403});
      if (process.env.KLASSE_CONNECT_ENABLED !== 'true' || process.env.KLASSE_CONNECT_QUEUE_ENABLED !== 'true' || process.env.KLASSE_CONNECT_FINANCE_ENABLED !== 'true')
        return NextResponse.json({error:'SMS financeiro indisponível.'},{status:403});
      if (!sms || destinatariosTipo !== 'selecionados' || templateId || parsedBody.data.mensagemPersonalizada || Date.parse(dataAgendamento)>Date.now()+30000)
        return NextResponse.json({error:'Seleccione os contactos para uma cobrança SMS imediata.'},{status:409});
      const {data:campaign,error:failure}=await (supabase as any).rpc('klasse_sms_finance_campaign',{
        p_school:escolaId,p_year:academicContext.anoLetivoId,p_key:sms.key,p_name:nome,p_targets:sms.targets,
      });
      if(failure) return NextResponse.json({error: failure.code==='42501'?'Sem autorização para esta cobrança.':failure.code==='22023'?'Contactos, dívidas ou disponibilidade alterados. Actualize o Radar.':'Sem confirmação. Repita o mesmo pedido.'},{status:failure.code==='42501'?403:failure.code==='22023'?409:503});
      return NextResponse.json({ok:true,campaign});
    }
    if (destinatariosIds?.length) {
      const { data: memberships, error: membershipError } = await supabase
        .from('matriculas')
        .select('aluno_id')
        .eq('escola_id', academicContext.escolaId)
        .eq('session_id', academicContext.anoLetivoId)
        .in('aluno_id', destinatariosIds);
      if (membershipError) throw membershipError;
      const allowed = new Set((memberships ?? []).map((row: any) => String(row.aluno_id)));
      if (destinatariosIds.some((id) => !allowed.has(id))) {
        return NextResponse.json(
          { error: 'Existem destinatários que não pertencem ao ano letivo selecionado.', code: 'CROSS_YEAR_ENTITY_MISMATCH' },
          { status: 409 },
        );
      }
    }

    const destinatariosStats = {
      tipo: destinatariosTipo,
      total: destinatariosIds?.length ?? 0,
      alunos_ids: destinatariosIds ?? [],
    };

    const { data: campaign, error } = await supabase
      .from('financeiro_campanhas_cobranca')
      .insert({
        escola_id: escolaId,
        nome: nome,
        canal: canal,
        template_id: templateId,
        data_agendamento: new Date(dataAgendamento).toISOString(),
        status: 'agendada', // New campaigns are always 'agendada' initially
        criado_por: user.id,
        destinatarios_stats: destinatariosStats,
        // data_envio will be updated later
      })
      .select('*')
      .single();

    if (error) throw error;

    return NextResponse.json({ ok: true, campaign });
  } catch (e: any) {
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    }
    console.error('Erro ao criar nova campanha:', e);
    return NextResponse.json({ error: e.message || 'Erro interno do servidor.' }, { status: 500 });
  }
}
