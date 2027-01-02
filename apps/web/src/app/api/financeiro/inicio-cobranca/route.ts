import { NextResponse } from "next/server";
import { inicioParaData, lerInicioCobranca, mesDeInicioSchema, podeDefinirInicio, POR_COMECAR } from "@/lib/financeiro/inicio-cobranca";
import { expedienteAccess } from "@/lib/secretaria/expediente";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SEM_CACHE = { "Cache-Control": "private, no-store" };
const falha = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: SEM_CACHE });

async function responder(escola: string, mes: string | null, aplicar: boolean) {
  const naoDeu = aplicar ? "Não foi possível guardar. Tente novamente." : "Não foi possível carregar o início das cobranças.";
  try {
    const acesso = await expedienteAccess(escola);
    if (!acesso.ok) return falha(acesso.status, "Sem permissão.");
    if (!podeDefinirInicio(acesso.roles)) return falha(403, "Sem permissão.");
    const { data, error } = await acesso.supabase.rpc("financeiro_inicio_cobranca", {
      p_escola_id: acesso.escolaId, p_inicio: mes ? inicioParaData(mes) : null, p_aplicar: aplicar,
    });
    if (error?.code === "42501") return falha(403, "Sem permissão.");
    if (error?.code === "22023") return falha(409, mes === POR_COMECAR ? "A escola já recebeu propinas este ano. Escolha um mês." : "Já há propinas recebidas antes desse mês. Escolha um mês mais cedo.");
    if (error?.code === "P0002") return falha(409, "Abra primeiro o ano lectivo, com as datas de início e de fim.");
    if (error || !data) return falha(503, naoDeu);
    return NextResponse.json({ ok: true, ...lerInicioCobranca(data) }, { headers: SEM_CACHE });
  } catch {
    return falha(503, naoDeu);
  }
}

/** Sem `mes`, o que está definido; com `mes`, o que mudaria. Nunca grava. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const mes = mesDeInicioSchema.nullable().safeParse(query.get("mes"));
  if (!mes.success) return falha(400, "Escolha um mês.");
  return responder(query.get("escolaId") ?? "", mes.data, false);
}

export async function PUT(request: Request) {
  const corpo = await request.json().catch(() => null);
  const mes = mesDeInicioSchema.safeParse(corpo?.mes);
  if (!mes.success) return falha(400, "Escolha um mês.");
  return responder(typeof corpo?.escolaId === "string" ? corpo.escolaId : "", mes.data, true);
}
