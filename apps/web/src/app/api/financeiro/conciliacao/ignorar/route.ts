import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { requireRoleInSchool } from '@/lib/authz';
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from '@/lib/roles';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const PayloadSchema = z.object({ transacaoId: z.string().uuid(), ignorar: z.boolean() }).strict();
const FALHA = 'Não foi possível guardar. Tente de novo.';

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } = {} } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });

  const escolaId = await resolveEscolaIdForUser(supabase, user.id);
  if (!escolaId) return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });

  const { error: roleError } = await requireRoleInSchool({
    supabase,
    escolaId,
    roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP],
  });
  if (roleError) return roleError;

  const parsed = PayloadSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: FALHA }, { status: 400 });

  const { transacaoId, ignorar } = parsed.data;
  const de = ignorar ? 'pendente' : 'ignorado';
  const para = ignorar ? 'ignorado' : 'pendente';

  // O estado de partida no filtro impede ignorar uma linha já conciliada noutra janela.
  const { data, error } = await supabase
    .from('financeiro_transacoes_importadas')
    .update({ status: para, updated_at: new Date().toISOString(), updated_by: user.id })
    .eq('id', transacaoId)
    .eq('escola_id', escolaId)
    .eq('status', de)
    .select('id');
  if (error) {
    console.error('Erro ao ignorar movimento do extracto:', error);
    return NextResponse.json({ error: FALHA }, { status: 500 });
  }
  if (!data?.length) {
    return NextResponse.json({ error: 'Este movimento já foi alterado. Actualize a lista.' }, { status: 409 });
  }

  const { error: auditError } = await supabase.from('audit_logs').insert({
    escola_id: escolaId,
    actor_id: user.id,
    action: ignorar ? 'CONCILIACAO_MOVIMENTO_IGNORADO' : 'CONCILIACAO_MOVIMENTO_REPOSTO',
    entity: 'financeiro_transacoes_importadas',
    entity_id: transacaoId,
    portal: 'financeiro',
    details: { de, para },
  });
  if (auditError) console.warn('Falha ao auditar movimento do extracto:', auditError);

  return NextResponse.json({ ok: true, status: para });
}
