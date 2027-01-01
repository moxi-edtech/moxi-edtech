import { academicFinanceReleaseReady, academicFinanceReleaseUnavailable } from "@/lib/server/academic-finance-release";
import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { supabaseServerTyped } from '@/lib/supabaseServer';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import type { Database } from '~types/supabase';

export const dynamic = 'force-dynamic';

const turmaSchema = z.object({
  classeId: z.string().uuid(),
  opcoes_curriculares_turma: z.record(z.string().uuid()).optional(),
  quantidade: z.number().int().min(1).max(10).optional().default(1),
});

const turmaTurnoSchema = z.object({
  classeId: z.string().uuid(),
  opcoes_curriculares_turma: z.record(z.string().uuid()).optional(),
  turno: z.enum(['M', 'T', 'N']),
  quantidade: z.number().int().min(1).max(10).optional().default(1),
});

const bodySchema = z.object({
  cursoId: z.string().uuid(),
  poloId: z.string().uuid().optional(),
  anoLetivo: z.number().int().min(2020).max(2050),
  turnos: z.array(z.enum(['M', 'T', 'N'])).optional(),
  classes: z.array(turmaSchema).optional(),
  turmas: z.array(turmaTurnoSchema).optional(),
  capacidadeMaxima: z.number().int().min(1).max(80),
});

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 });
    }

    const userEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId);

    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: 'Acesso negado a esta escola.' }, { status: 403 });
    }

    const { data: hasRole, error: rolesError } = await supabase
      .rpc('user_has_role_in_school', {
        p_escola_id: userEscolaId,
        p_roles: ['admin_escola', 'secretaria', 'admin', 'staff_admin', 'admin_financeiro'],
      });

    if (rolesError) {
      return NextResponse.json({ ok: false, error: 'Erro ao verificar permissões.' }, { status: 500 });
    }

    const pedagogical = !hasRole && requestedEscolaId === userEscolaId && await hasPedagogicalCapability(supabase,userEscolaId,"classes.create");
    if (!hasRole && !pedagogical) {
      return NextResponse.json({ ok: false, error: 'Você não tem permissão para executar esta ação.' }, { status: 403 });
    }

    if (!await academicFinanceReleaseReady(supabase)) return academicFinanceReleaseUnavailable();
    const body = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Dados inválidos.', issues: parsed.error.issues }, { status: 400 });
    }

    const { cursoId, anoLetivo, turnos, classes, turmas, capacidadeMaxima } = parsed.data;
    if (pedagogical && (!turmas?.length || classes?.length || turnos?.length || turmas.length>26 || turmas.reduce((n,t)=>n+t.quantidade,0)>26)) {
      return NextResponse.json({ok:false,error:"Seleccione explicitamente as turmas a criar."},{status:400});
    }
    const idempotencyKey = req.headers.get('Idempotency-Key') ?? randomUUID();

    const { data: anoLetivoRow } = await supabase
      .from('anos_letivos')
      .select('id')
      .eq('escola_id', userEscolaId)
      .eq('ano', anoLetivo)
      .eq('ativo',true)
      .maybeSingle();

    if (!anoLetivoRow?.id) {
      return NextResponse.json({ ok: false, error: 'Ano letivo não encontrado.' }, { status: 400 });
    }

    const classIds = new Set<string>();
    (classes || []).forEach((row) => classIds.add(row.classeId));
    (turmas || []).forEach((row) => classIds.add(row.classeId));

    const {data:course,error:courseError}=await supabase.from('cursos').select('id').eq('escola_id',userEscolaId).eq('id',cursoId).maybeSingle();
    if(courseError||!course)return NextResponse.json({ok:false,error:'Curso não encontrado nesta escola.'},{status:404});
    if(classIds.size===0)return NextResponse.json({ok:false,error:'Seleccione as classes do curso antes de gerar turmas.'},{status:422});
    const resolvedClasses = classes ?? [];
    const resolvedTurnos = turnos ?? [];
    if(!turmas?.length&&(!resolvedClasses.length||!resolvedTurnos.length))return NextResponse.json({ok:false,error:'Seleccione classes e turnos do curso.'},{status:422});

    const classIdsList = Array.from(classIds.values());
    const {data:courseClasses,error:courseClassError}=await supabase.from('classes').select('id').eq('escola_id',userEscolaId).eq('curso_id',cursoId).in('id',classIdsList);
    if(courseClassError||courseClasses?.length!==classIdsList.length)return NextResponse.json({ok:false,error:'Todas as classes devem pertencer ao curso seleccionado.'},{status:422});
    const { data: publishedRows, error:publishedError } = await supabase
      .from('curso_curriculos')
      .select('classe_id')
      .eq('escola_id', userEscolaId)
      .eq('curso_id', cursoId)
      .eq('ano_letivo_id', anoLetivoRow.id)
      .eq('status', 'published')
      .in('classe_id', classIdsList.length > 0 ? classIdsList : ['']);

    if(publishedError)return NextResponse.json({ok:false,error:'Não foi possível verificar o currículo publicado.'},{status:503});
    const publishedSet = new Set((publishedRows || []).map((row: any) => row.classe_id));
    const missingClasses = classIdsList.filter((id) => !publishedSet.has(id));
    if (missingClasses.length > 0) {
      const { data: classRows } = await supabase
        .from('classes')
        .select('id, nome')
        .eq('escola_id', userEscolaId)
        .in('id', missingClasses);
      const nameById = new Map((classRows || []).map((row: any) => [row.id, row.nome]));
      return NextResponse.json({
        ok: false,
        error: `Currículo publicado não encontrado para: ${missingClasses
          .map((id) => nameById.get(id) ?? id)
          .join(', ')}.`,
      }, { status: 400 });
    }

    const { data, error } = await supabase.rpc('gerar_turmas_from_curriculo', {
      p_escola_id: userEscolaId,
      p_curso_id: cursoId,
      p_ano_letivo: anoLetivo,
      p_generation_params: JSON.parse(JSON.stringify({
        ...parsed.data,
        ...(pedagogical ? { appendNew: true } : {}),
        classes: resolvedClasses,
        turnos: resolvedTurnos,
      })), // Pass generation params as JSONB
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      console.error('Error calling gerar_turmas_from_curriculo RPC:', error);
      return NextResponse.json({
        ok: false,
        error: error.message || 'Erro ao gerar turmas.',
        details: (error as any)?.details ?? null,
        code: (error as any)?.code ?? null,
      }, { status: error.code === "42501" ? 403 : ["PT409","40001","23514"].includes(error.code) ? 409 : 500 });
    }

    try {
      if (!pedagogical) await (supabase as any).rpc('refresh_mv_turmas_para_matricula');
    } catch (refreshErr) {
      console.warn('Falha ao atualizar mv_turmas_para_matricula:', refreshErr);
    }

    return NextResponse.json({ ok: true, data, idempotency_key: idempotencyKey });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
