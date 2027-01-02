import { NextResponse } from "next/server";
import { diaDeVencimentoSchema, inicioParaData, lerInicioCobranca, mesDeInicioSchema, podeDefinirInicio, POR_COMECAR, ultimoMesSchema } from "@/lib/financeiro/inicio-cobranca";
import { expedienteAccess } from "@/lib/secretaria/expediente";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SEM_CACHE = { "Cache-Control": "private, no-store" };
const falha = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: SEM_CACHE });

async function responder(escola: string, mes: string | null, dia: number | null, ultimo: string | null, aplicar: boolean) {
  const naoDeu = aplicar ? "Não foi possível guardar. Tente novamente." : "Não foi possível carregar o início das cobranças.";
  try {
    const acesso = await expedienteAccess(escola);
    if (!acesso.ok) return falha(acesso.status, "Sem permissão.");
    if (!podeDefinirInicio(acesso.roles)) return falha(403, "Sem permissão.");
    const { data, error } = await acesso.supabase.rpc("financeiro_cobranca_escola", {
      p_escola_id: acesso.escolaId, p_inicio: mes ? inicioParaData(mes) : null, p_dia: dia, p_ultimo: ultimo ? `${ultimo}-01` : null, p_aplicar: aplicar,
    });
    if (error?.code === "42501") return falha(403, "Sem permissão.");
    if (error?.code === "22023") return falha(409, mes === POR_COMECAR ? "A escola já recebeu propinas este ano. Escolha um mês." : "Já há propinas recebidas antes desse mês. Escolha um mês mais cedo.");
    if (error?.code === "22008") return falha(409, "As cobranças não podem começar depois do último mês das classes de exame.");
    if (error?.code === "P0002") return falha(409, "Abra primeiro o ano lectivo, com as datas de início e de fim.");
    if (error?.code === "55000") return falha(409, "Os preços estão a ser alterados. Tente novamente daqui a pouco.");
    if (error || !data) return falha(503, naoDeu);
    return NextResponse.json({ ok: true, ...lerInicioCobranca(data) }, { headers: SEM_CACHE });
  } catch {
    return falha(503, naoDeu);
  }
}

/** Sem nenhuma escolha, o que está definido; com ela, o que mudaria. Nunca grava. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const mes = mesDeInicioSchema.nullable().safeParse(query.get("mes"));
  if (!mes.success) return falha(400, "Escolha um mês.");
  const dia = diaDeVencimentoSchema.nullable().safeParse(query.has("dia") ? Number(query.get("dia")) : null);
  if (!dia.success) return falha(400, "Escolha um dia entre 1 e 28.");
  const ultimo = ultimoMesSchema.nullable().safeParse(query.get("ultimo"));
  if (!ultimo.success) return falha(400, "Escolha o último mês.");
  return responder(query.get("escolaId") ?? "", mes.data, dia.data, ultimo.data, false);
}

export async function PUT(request: Request) {
  const corpo = await request.json().catch(() => null);
  const mes = mesDeInicioSchema.nullable().safeParse(corpo?.mes ?? null);
  const dia = diaDeVencimentoSchema.nullable().safeParse(corpo?.dia ?? null);
  if (!dia.success) return falha(400, "Escolha um dia entre 1 e 28.");
  const ultimo = ultimoMesSchema.nullable().safeParse(corpo?.ultimo ?? null);
  if (!ultimo.success) return falha(400, "Escolha o último mês.");
  if (!mes.success || (!mes.data && !dia.data && !ultimo.data)) return falha(400, "Escolha um mês.");
  return responder(typeof corpo?.escolaId === "string" ? corpo.escolaId : "", mes.data, dia.data, ultimo.data, true);
}
