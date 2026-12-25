import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { requireRoleInSchool } from '@/lib/authz';
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from '@/lib/roles';

export const dynamic = 'force-dynamic';

const POR_PAGINA = 50;
const Busca = z.object({ inicio: z.coerce.number().int().min(0).default(0), q: z.string().trim().max(80).default('') });
const Pedido = z.object({ chave: z.string().min(1).max(300) });

async function acesso() {
  const supabase = await createClient();
  const { data: { user } = {} } = await supabase.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: 'Não autenticado' }, { status: 401 }) };
  const escolaId = await resolveEscolaIdForUser(supabase, user.id);
  if (!escolaId) return { response: NextResponse.json({ error: 'Escola não identificada' }, { status: 403 }) };
  const { error } = await requireRoleInSchool({ supabase, escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP] });
  return error ? { response: error } : { supabase, escolaId };
}

/** Movimentos que a escola marcou como já importados. */
export async function GET(request: Request) {
  try {
    const a = await acesso();
    if ('response' in a) return a.response;
    const busca = Busca.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!busca.success) return NextResponse.json({ error: 'Pesquisa inválida.' }, { status: 400 });
    const { inicio, q } = busca.data;

    let query = a.supabase
      .from('vw_financeiro_extracto_repetidos')
      .select('chave_movimento, data, descricao, referencia, valor, banco, conta, ficheiro', { count: 'exact' })
      .eq('escola_id', a.escolaId);
    const valor = /^[\d\s.,]+$/.test(q) ? Number(q.replace(/[\s.]/g, '').replace(',', '.')) : NaN;
    if (Number.isFinite(valor)) query = query.in('valor', [valor, -valor]);
    else if (q) query = query.ilike('descricao', `%${q.replace(/[\\%_]/g, '\\$&')}%`);

    const { data, count, error } = await query
      .order('decidido_em', { ascending: false })
      .order('chave_movimento')
      .range(inicio, inicio + POR_PAGINA - 1);
    if (error) throw error;
    return NextResponse.json({ ok: true, items: data, total: count });
  } catch (e) {
    console.error('Erro ao listar movimentos repetidos:', e);
    return NextResponse.json({ error: 'Não foi possível carregar os movimentos.' }, { status: 500 });
  }
}

/** Desfaz a resposta: o movimento entra na lista por conciliar. */
export async function POST(request: Request) {
  try {
    const a = await acesso();
    if ('response' in a) return a.response;
    const pedido = Pedido.safeParse(await request.json().catch(() => null));
    if (!pedido.success) return NextResponse.json({ error: 'Movimento inválido.' }, { status: 400 });
    const { error } = await a.supabase.rpc('recuperar_movimento_repetido', { p_escola_id: a.escolaId, p_chave: pedido.data.chave });
    if (error?.code === 'P0002') return NextResponse.json({ error: 'Movimento não encontrado.' }, { status: 404 });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('Erro ao recuperar movimento repetido:', e);
    return NextResponse.json({ error: 'Não foi possível guardar. Tente de novo.' }, { status: 500 });
  }
}
