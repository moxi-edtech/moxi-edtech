// @kf2 allow-scan
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { requireRoleInSchool } from '@/lib/authz';
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from '@/lib/roles';
import { lerValor } from '@/lib/financeiro/extracto-bancario';
import { MOVIMENTOS_POR_PAGINA } from '@/lib/financeiro/movimentos-extracto';
import { limparPesquisa } from '@/lib/financeiro/pesquisa-pagamentos';

export const dynamic = 'force-dynamic';

const FALHA = 'Não foi possível carregar os movimentos.';
const FORA_DA_LISTA = 'PGRST103';
const SEM_CACHE = { headers: { 'Cache-Control': 'private, no-store' } };

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } = {} } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: 'Sessão expirada.' }, { status: 401 });

    const escolaId = await resolveEscolaIdForUser(supabase, user.id);
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });

    // A Direcção consulta, mas não concilia: o ecrã só mostra acções a quem as pode concluir.
    const operacional = await requireRoleInSchool({ supabase, escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP] });
    if (operacional.error) {
      const { error: roleError } = await requireRoleInSchool({ supabase, escolaId, roles: ['diretor'] });
      if (roleError) return roleError;
    }
    const podeOperar = !operacional.error;

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || 'pendente';
    const tipo = searchParams.get('tipo');
    const textoPesquisa = (searchParams.get('q') ?? '').trim().slice(0, 80);
    const pagina = Math.trunc(Number(searchParams.get('pagina')));

    let query = supabase
      .from('financeiro_transacoes_importadas')
      .select('id, data, descricao, referencia, valor, tipo, banco, conta, status', { count: 'exact' })
      .eq('escola_id', escolaId);
    if (status !== 'todos') query = query.eq('status', status);
    if (tipo === 'credito' || tipo === 'debito') query = query.eq('tipo', tipo);

    const q = limparPesquisa(textoPesquisa);
    if (q) {
      // As saídas guardam-se negativas; quem pesquisa escreve só o número.
      const valor = lerValor(textoPesquisa);
      query = query.or([`descricao.ilike.%${q}%`, `referencia.ilike.%${q}%`, ...(valor === null ? [] : [`valor.in.(${valor},${-valor})`])].join(','));
    }

    query = query.order('data', { ascending: false }).order('id', { ascending: true });
    // Sem `pagina` responde a lista inteira, como já esperam os percursos de homologação.
    if (pagina >= 1) query = query.range((pagina - 1) * MOVIMENTOS_POR_PAGINA, pagina * MOVIMENTOS_POR_PAGINA - 1);

    const { data, count, error } = await query;
    // A última linha de uma página saiu da lista: não é uma falha, é uma página vazia.
    if (error?.code === FORA_DA_LISTA) return NextResponse.json({ ok: true, transactions: [], total: 0, podeOperar }, SEM_CACHE);
    if (error) throw error;

    return NextResponse.json({ ok: true, transactions: data ?? [], total: count ?? 0, podeOperar }, SEM_CACHE);
  } catch (e) {
    console.error('Erro ao listar movimentos do extracto:', e);
    return NextResponse.json({ ok: false, error: FALHA }, { status: 500 });
  }
}
