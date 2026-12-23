// apps/web/src/app/api/financeiro/conciliacao/confirmar/route.ts
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { requireRoleInSchool } from '@/lib/authz';
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from '@/lib/roles';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const ConfirmPayloadSchema = z.object({
  transacaoId: z.string().uuid(),
  alunoId: z.string().uuid(),
  mensalidadeId: z.string().uuid().optional(), // Mensalidade is optional for general payments
});

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } = {} } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
    }

    const escolaId = await resolveEscolaIdForUser(supabase, user.id);
    if (!escolaId) {
      return NextResponse.json({ error: 'Escola não identificada' }, { status: 403 });
    }

    const { error: roleError } = await requireRoleInSchool({
      supabase,
      escolaId,
      roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP],
    });
    if (roleError) return roleError;

    const body = await request.json();
    const parsedBody = ConfirmPayloadSchema.safeParse(body);

    if (!parsedBody.success) {
      return NextResponse.json({ error: parsedBody.error.issues }, { status: 400 });
    }

    const { transacaoId, alunoId, mensalidadeId } = parsedBody.data;

    // O actor é derivado de auth.uid() dentro da RPC; não é enviado pelo cliente.
    const { data, error: rpcError } = await supabase.rpc('confirmar_conciliacao_transacao', {
        p_escola_id: escolaId,
        p_transacao_id: transacaoId,
        p_aluno_id: alunoId,
        p_mensalidade_id: mensalidadeId,
    });

    if (rpcError) {
        console.error('Erro na RPC confirmar_conciliacao_transacao:', rpcError);
        // RAISE EXCEPTION do escritor canónico: regra de negócio com mensagem para o utilizador.
        if (rpcError.code === 'P0001') {
            return NextResponse.json(
                { ok: false, error: rpcError.message.replace(/^(DATA|STATE|AUTH|IMMUTABILITY):\s*/, '') },
                { status: 422 },
            );
        }
        throw rpcError;
    }

    // A RPC devolve { ok: false, erro } para recusas de negócio ou autorização.
    // Não tratar essas recusas como sucesso.
    const result = (data ?? {}) as { ok?: boolean; erro?: string; pagamento_id?: string };
    if (result.ok !== true) {
        const status = result.erro?.startsWith('Sem permissão') || result.erro === 'Não autenticado.' ? 403 : 422;
        return NextResponse.json(
            { ok: false, error: result.erro ?? 'Não foi possível conciliar a transação.' },
            { status },
        );
    }

    return NextResponse.json({ ok: true, pagamentoId: result.pagamento_id, message: 'Transação conciliada com sucesso!' });

  } catch (e: any) {
    console.error('Erro na API de confirmação de conciliação:', e);
    return NextResponse.json({ error: e.message || 'Erro interno do servidor.' }, { status: 500 });
  }
}
