import { NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabaseServer'
import { PATCH as updateCanonicalPrice } from '../tabelas/route'
import { type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~types/supabase'
import { applyKf2ListInvariants } from '@/lib/kf2'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'

// Lista e cria/atualiza regras de mensalidade por escola/curso/classe usando
// a tabela padrão `financeiro_tabelas` (valor_mensalidade).


async function possuiVinculo(client: SupabaseClient<Database>, userId: string, escolaId: string) {
  try {
    const { data } = await client
      .from('escola_users')
      .select('id')
      .eq('user_id', userId)
      .eq('escola_id', escolaId)
      .limit(1)
    if (data && data.length > 0) return true
  } catch {}

  return false
}

const parseValor = (raw: unknown) => {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const str = raw.trim();
  if (!str) return null;
  if (str.includes(',')) {
    const normalized = str.replace(/\./g, '').replace(/,/g, '.');
    const num = Number(normalized);
    return Number.isFinite(num) ? num : null;
  }
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

function parseAnoLetivo(raw?: string | null) {
  if (!raw) return null
  const num = Number(raw)
  return Number.isFinite(num) ? Math.trunc(num) : null
}

export async function GET(req: Request) {
  try {
    const s = await supabaseServer()
    const { data: userRes } = await s.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const escolaId = await resolveEscolaIdForUser(s, user.id)
    if (!escolaId) return NextResponse.json({ ok: true, items: [] })

    const url = new URL(req.url)
    const anoParam = parseAnoLetivo(url.searchParams.get('ano_letivo') || url.searchParams.get('ano'))
    const anoLetivo = anoParam ?? new Date().getFullYear()

    const vinculado = await possuiVinculo(s, user.id, escolaId)
    if (!vinculado) return NextResponse.json({ ok: false, error: 'Sem vínculo com a escola' }, { status: 403 })

    let query = s
      .from('financeiro_tabelas')
      .select('id, curso_id, classe_id, valor_mensalidade, dia_vencimento, ano_letivo, created_at, updated_at')
      .eq('escola_id', escolaId)
      .eq('ano_letivo', anoLetivo)

    query = applyKf2ListInvariants(query);

    const { data, error } = await query;

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 })

    const items = (data || []).map((row) => ({
      id: row.id,
      curso_id: row.curso_id,
      classe_id: row.classe_id,
      valor: row.valor_mensalidade,
      dia_vencimento: row.dia_vencimento,
      ativo: true,
      created_at: row.created_at,
      updated_at: row.updated_at,
      ano_letivo: row.ano_letivo,
    }))

    return NextResponse.json({ ok: true, items })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
// Legacy read contract preserved. Updates of an identified existing rule delegate
// to the canonical versioned writer; never reset matriculation or move scope.
export async function POST(req: Request) {
  try {
    const s=await supabaseServer();
    const {data:{user}}=await s.auth.getUser();
    if(!user)return NextResponse.json({ok:false,error:"Não autenticado"},{status:401});
    const body=await req.json().catch(()=>null);
    const valor=parseValor(body?.valor);
    if(!body?.id||valor===null||valor<=0)return NextResponse.json({ok:false,error:"Abra Taxas e propinas para criar ou editar uma regra."},{status:409});
    const escolaId=await resolveEscolaIdForUser(s,user.id);
    if(!escolaId||!await possuiVinculo(s,user.id,escolaId))return NextResponse.json({ok:false,error:"Sem permissão"},{status:403});
    const {data:row,error}=await s.from("financeiro_tabelas").select("id,ano_letivo,curso_id,classe_id,updated_at").eq("escola_id",escolaId).eq("id",body.id).maybeSingle();
    if(error||!row)return NextResponse.json({ok:false,error:"Regra não encontrada"},{status:404});
    if((body.ano_letivo!=null&&Number(body.ano_letivo)!==row.ano_letivo)||(body.curso_id!==undefined&&(body.curso_id||null)!==row.curso_id)||(body.classe_id!==undefined&&(body.classe_id||null)!==row.classe_id))return NextResponse.json({ok:false,error:"Abra Taxas e propinas para alterar o âmbito."},{status:409});
    const payload:Record<string,unknown>={id:row.id,escola_id:escolaId,expected_updated_at:body.expected_updated_at??row.updated_at,valor_mensalidade:valor};
    if(body.dia_vencimento!==undefined)payload.dia_vencimento=body.dia_vencimento;
    return updateCanonicalPrice(new Request(req.url,{method:"PATCH",headers:req.headers,body:JSON.stringify(payload)}));
  }catch{return NextResponse.json({ok:false,error:"Não foi possível editar a regra."},{status:500});}
}
// The retired screen was the only located caller; do not silently sever
// historical mensalidades.tabela_id via ON DELETE SET NULL.
export async function DELETE(){
  return NextResponse.json({ok:false,error:"A eliminação de regras não está disponível neste ecrã. Abra Taxas e propinas."},{status:409});
}
