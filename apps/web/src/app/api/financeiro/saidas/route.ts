import { NextResponse } from "next/server";
import { proofExtension } from "@/lib/financeiro/manual-proof";
import { lerRecebidoNoMes } from "@/lib/financeiro/periodo-pagamentos";
import { proofSizeLimit } from "@/lib/financeiro/proof-policy";
import { lerSaidasDoMes, mesSchema, novaSaidaSchema, podeRegistarSaidas, podeVerSaidas, SAIDAS_POR_PAGINA, type SaidasDoMes } from "@/lib/financeiro/saidas";
import { expedienteAccess } from "@/lib/secretaria/expediente";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SEM_CACHE = { "Cache-Control": "private, no-store" };
const falha = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: SEM_CACHE });

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const mes = mesSchema.safeParse(query.get("mes"));
  const pagina = Number(query.get("pagina") ?? "0");
  if (!mes.success || !Number.isInteger(pagina) || pagina < 0 || pagina > 1000) return falha(400, "Escolha um mês.");
  try {
    const acesso = await expedienteAccess(query.get("escolaId") ?? "");
    if (!acesso.ok) return falha(acesso.status, "Sem permissão.");
    if (!podeVerSaidas(acesso.roles)) return falha(403, "Sem permissão.");
    const { supabase, escolaId } = acesso;
    const inicio = `${mes.data}-01`;
    const [ano, numero] = mes.data.split("-").map(Number);
    const fim = new Date(Date.UTC(ano!, numero!, 1)).toISOString().slice(0, 10);
    const de = pagina * SAIDAS_POR_PAGINA;
    const [lista, total, recebido] = await Promise.all([
      supabase.from("financeiro_saidas").select("id, dia, valor, motivo, metodo, comprovativo_path, criada_por, anulada_motivo")
        .eq("escola_id", escolaId).gte("dia", inicio).lt("dia", fim)
        .order("dia", { ascending: false }).order("criada_em", { ascending: false }).order("id").range(de, de + SAIDAS_POR_PAGINA),
      lerSaidasDoMes(supabase, escolaId, inicio),
      lerRecebidoNoMes(supabase, escolaId, inicio).catch(() => null),
    ]);
    if (lista.error) throw lista.error;
    const linhas = (lista.data ?? []).slice(0, SAIDAS_POR_PAGINA);
    const autores = [...new Set<string>(linhas.map((linha: { criada_por: string }) => linha.criada_por))];
    const nomes = autores.length
      ? await supabase.from("profiles").select("user_id, nome").eq("escola_id", escolaId).in("user_id", autores).limit(SAIDAS_POR_PAGINA)
      : { data: [] };
    const nomeDe = new Map<string, string | null>((nomes.data ?? []).map((perfil: { user_id: string; nome: string | null }) => [perfil.user_id, perfil.nome]));
    const corpo: SaidasDoMes = {
      saidas: linhas.map((linha: any) => ({
        id: linha.id, dia: linha.dia, valor: Number(linha.valor), motivo: linha.motivo, metodo: linha.metodo,
        temRecibo: Boolean(linha.comprovativo_path), por: nomeDe.get(linha.criada_por) ?? null, anulada: linha.anulada_motivo,
      })),
      haMais: (lista.data?.length ?? 0) > SAIDAS_POR_PAGINA,
      saiu: total.total, quantidade: total.quantidade, entrou: recebido?.total ?? null,
      podeRegistar: podeRegistarSaidas(acesso.roles),
    };
    return NextResponse.json({ ok: true, ...corpo }, { headers: SEM_CACHE });
  } catch {
    return falha(503, "Não foi possível carregar as saídas.");
  }
}

export async function POST(request: Request) {
  try {
    const form = await request.formData().catch(() => null);
    const texto = (campo: string) => { const valor = form?.get(campo); return typeof valor === "string" ? valor : undefined; };
    const pedido = novaSaidaSchema.safeParse({
      escolaId: texto("escolaId"), pedido: texto("pedido"), dia: texto("dia"), valor: texto("valor"), motivo: texto("motivo"), metodo: texto("metodo"),
    });
    if (!pedido.success) return falha(400, "Confirme o valor, o motivo e a data.");
    const acesso = await expedienteAccess(pedido.data.escolaId);
    if (!acesso.ok) return falha(acesso.status, "Sem permissão.");
    if (!podeRegistarSaidas(acesso.roles)) return falha(403, "Sem permissão.");
    const { supabase, escolaId } = acesso;

    let caminho: string | null = null;
    const recibo = form?.get("recibo");
    if (recibo instanceof File && recibo.size > 0) {
      if (recibo.size > proofSizeLimit(recibo.type)) return falha(413, "O recibo é demasiado grande.");
      const bytes = new Uint8Array(await recibo.arrayBuffer());
      const extensao = proofExtension(recibo.type, bytes);
      if (!extensao) return falha(415, "O recibo tem de ser uma fotografia ou um PDF.");
      // O nome é o do pedido: repetir o envio não deixa um segundo ficheiro.
      caminho = `${escolaId}/saidas/${pedido.data.pedido}.${extensao}`;
      const { error } = await supabase.storage.from("billing-proofs").upload(caminho, bytes, { contentType: recibo.type, upsert: false });
      const jaEnviado = error && (String((error as { statusCode?: unknown }).statusCode) === "409" || /already exists/i.test(error.message));
      if (error && !jaEnviado) return falha(503, "Não foi possível guardar o recibo. Tente novamente.");
    }

    const { error } = await supabase.rpc("financeiro_saida_registar", {
      p_escola_id: escolaId, p_request_id: pedido.data.pedido, p_dia: pedido.data.dia, p_valor: pedido.data.valor,
      p_motivo: pedido.data.motivo, p_metodo: pedido.data.metodo, p_comprovativo_path: caminho,
    });
    if (error?.code === "42501") return falha(403, "Sem permissão.");
    if (error?.code === "22023") return falha(400, "Confirme o valor, o motivo e a data.");
    if (error?.code === "23505") return falha(409, "Esta saída já foi registada.");
    if (error) return falha(503, "Não foi possível registar a saída. Tente novamente.");
    return NextResponse.json({ ok: true }, { headers: SEM_CACHE });
  } catch {
    return falha(500, "Não foi possível registar a saída. Tente novamente.");
  }
}
