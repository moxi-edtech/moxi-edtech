import type { SupabaseClient } from "@supabase/supabase-js";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { RegistrarPagamentoButton } from "@/components/financeiro/RegistrarPagamentoButton";
import { ReciboPrintButton } from "@/components/financeiro/ReciboImprimivel";
import { ReverterPagamentoButton } from "@/components/financeiro/ReverterPagamentoButton";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { formatKwanza } from "@/lib/formatters";
import { todayLuanda } from "@/lib/secretaria/expediente";

const texto = (value: unknown) => typeof value === "string" ? value : null;
const dataCurta = (value: string | null) => value ? value.slice(0, 10).split("-").reverse().join("/") : "—";
const nomeMes = (mes: number | null, month: "long" | "short") => new Date(2000, (mes || 1) - 1, 1).toLocaleDateString("pt-PT", { month });

export async function ExtratoAlunoFinanceiro({ supabase, escolaId, escolaParam, alunoId }: { supabase: SupabaseClient<any>; escolaId: string; escolaParam: string; alunoId: string }) {
  const [alunoRes, mensalidadesRes, escolaRes] = await Promise.all([
    supabase.from("alunos").select("nome_completo, nome").eq("escola_id", escolaId).eq("id", alunoId).maybeSingle(),
    supabase.from("mensalidades")
      .select("id, mes_referencia, ano_referencia, data_vencimento, status, valor, valor_previsto, valor_pago_total, data_pagamento_efetiva")
      .eq("escola_id", escolaId).eq("aluno_id", alunoId)
      .order("ano_referencia", { ascending: false }).order("mes_referencia", { ascending: false }).order("id"),
    supabase.from("escolas").select("nome, logo_url, dados_pagamento").eq("id", escolaId).maybeSingle(),
  ]);
  const mensalidades = (mensalidadesRes.data ?? []) as any[];
  const pagas = mensalidades.filter((item) => item.status === "pago").map((item) => item.id);
  const pagamentosRes = pagas.length
    ? await supabase.from("pagamentos").select("id, mensalidade_id")
        .eq("escola_id", escolaId).in("mensalidade_id", pagas).in("status", ["settled", "concluido", "pago"])
        .order("created_at", { ascending: true }).order("id")
    : { data: [], error: null };
  const falhou = Boolean(alunoRes.error || mensalidadesRes.error || pagamentosRes.error);
  const pagamentoDe = new Map<string, string>((pagamentosRes.data ?? []).map((row: any) => [row.mensalidade_id, row.id]));
  const alunoNome = alunoRes.data?.nome_completo || alunoRes.data?.nome || "Aluno";
  const conta = (escolaRes.data?.dados_pagamento ?? {}) as Record<string, unknown>;
  const hoje = todayLuanda();

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader
        title={!falhou && alunoRes.data ? alunoNome : "Extracto do aluno"}
        contextualFinancialNavigation
        breadcrumbs={[{ label: "Financeiro", href: `/escola/${escolaParam}/financeiro` }, { label: "Extracto do aluno" }]}
      />
      {falhou || !alunoRes.data || mensalidades.length === 0 ? (
        <p role="status" className="rounded-xl border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">
          {falhou ? "Não foi possível carregar o extracto. Actualize a página." : alunoRes.data ? "Este aluno ainda não tem propinas." : "Aluno não encontrado nesta escola."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-5 py-3 font-medium">Propina</th>
                <th scope="col" className="px-5 py-3 font-medium">Vencimento</th>
                <th scope="col" className="px-5 py-3 font-medium">Estado</th>
                <th scope="col" className="px-5 py-3 text-right font-medium">Valor</th>
                <th scope="col" className="px-5 py-3 text-right font-medium">Acção</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {mensalidades.map((item) => {
                const valor = Number(item.valor_previsto ?? item.valor ?? 0);
                const saldo = Math.max(0, valor - Number(item.valor_pago_total ?? 0));
                const pago = item.status === "pago";
                const encerrada = ["cancelado", "isento", "anulado"].includes(String(item.status));
                const atrasada = !pago && !encerrada && item.data_vencimento && item.data_vencimento.slice(0, 10) < hoje;
                const pagamentoId = pagamentoDe.get(item.id);
                return (
                  <tr key={item.id} className="hover:bg-muted">
                    <td className="px-5 py-3 font-medium capitalize text-foreground">{nomeMes(item.mes_referencia, "long")} {item.ano_referencia}</td>
                    <td className="px-5 py-3 tabular-nums text-muted-foreground">{dataCurta(item.data_vencimento)}</td>
                    <td className={`px-5 py-3 ${atrasada ? "font-medium text-destructive" : "text-muted-foreground"}`}>
                      {pago ? "Pago" : encerrada ? (item.status === "isento" ? "Isento" : "Cancelado") : atrasada ? "Em atraso" : "Por pagar"}
                      {!pago && !encerrada && saldo < valor && <span className="block text-xs font-normal text-muted-foreground">Falta {formatKwanza(saldo)}</span>}
                    </td>
                    <td className="px-5 py-3 text-right font-semibold tabular-nums text-foreground">{formatKwanza(valor)}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-end gap-2">
                        {pago ? (
                          <>
                            {item.data_pagamento_efetiva && <ReciboPrintButton
                              mensalidadeId={item.id} escolaNome={escolaRes.data?.nome ?? "Escola"} alunoNome={alunoNome}
                              valor={Number(item.valor_pago_total ?? valor)} dataPagamento={item.data_pagamento_efetiva}
                              logoUrl={escolaRes.data?.logo_url ?? null} banco={texto(conta.banco)} titularConta={texto(conta.titular_conta)}
                              iban={texto(conta.iban)} kwikChave={texto(conta.kwik_chave)}
                            />}
                            {pagamentoId && <ReverterPagamentoButton pagamentoId={pagamentoId} label="Reverter" />}
                          </>
                        ) : !encerrada ? (
                          <RegistrarPagamentoButton escolaId={escolaId} alunoId={alunoId} alunoNome={alunoNome} mensalidadeId={item.id} valor={saldo}
                            descricao={`Propina ${nomeMes(item.mes_referencia, "short")}/${item.ano_referencia}`} />
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
