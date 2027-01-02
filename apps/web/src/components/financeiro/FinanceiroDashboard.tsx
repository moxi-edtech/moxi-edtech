"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowUpRight, BarChart3, CalendarRange, Layers, MessageCircle, Scale, TrendingUp, UsersRound, Wallet } from "lucide-react";
import { EstadoVitalBanner } from "@/components/layout/escola-admin/EstadoVitalBanner";
import AcaoRapidaCard from "@/components/shared/AcaoRapidaCard";
import { OperationalMetricCard } from "@/components/shared/OperationalMetricCard";
import { BuscaBalcaoRapido } from "@/components/secretaria/BuscaBalcaoRapido";
import ExpedienteDashboardCard from "@/components/secretaria/ExpedienteDashboardCard";
import { useFinanceiroModais } from "@/components/financeiro/FinanceiroModais";
import { AFazerAgora } from "@/components/financeiro/AFazerAgora";
import { FinanceiroAlerts } from "@/components/financeiro/FinanceiroAlerts";
import { MissingPricingAlert } from "@/components/financeiro/MissingPricingAlert";
import { POR_COMECAR } from "@/lib/financeiro/inicio-cobranca";
import { nomeDoMes } from "@/lib/financeiro/propinas-mes";
import { formatKwanza, SCHOOL_TIME_ZONE } from "@/lib/formatters";
import { AbrirReciboButton } from "@/components/financeiro/AbrirReciboButton";
import { useCobrancaAluno } from "@/components/financeiro/useCobrancaAluno";
import { Button } from "@/components/ui/Button";
import type { EcraFinanceiro } from "@/lib/financeiro/ecras-modais";
import type { PainelFinanceiro } from "@/lib/financeiro/painel";

type Props = { escolaId: string; userId: string; painel: PainelFinanceiro };

const hora = (value: string | null) => value
  ? new Date(value).toLocaleTimeString("pt-AO", { timeZone: SCHOOL_TIME_ZONE, hour: "2-digit", minute: "2-digit" })
  : "—";

/** Primeiro o trabalho (a fazer, receber, quem contactar), depois os números. Cada destino tem um só cartão. */
export function FinanceiroDashboard({ escolaId, userId, painel }: Props) {
  const router = useRouter();
  const { ano, caixaDia, divida } = painel;
  const modais = useFinanceiroModais();
  const abre = (ecra: EcraFinanceiro) => ({ onClick: () => modais?.abrir(ecra), dialogOpen: modais?.actual === ecra });
  const verAluno = (id: string | null) => id ? () => modais?.abrirAluno(id) : undefined;
  const cobranca = useCobrancaAluno({ escolaId, anoLetivoId: ano?.id, onRecebido: () => router.refresh() });

  return (
    <>
      <div className="empty:hidden"><EstadoVitalBanner estado={painel.estado} compact /></div>

      <AFazerAgora dados={painel.agora} onAbrir={(tarefa) => modais?.abrir(tarefa.ecra, tarefa.foco)} />

      <section aria-labelledby="financeiro-receber" className="min-w-0 rounded-xl border border-border bg-card p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="financeiro-receber" className="text-base font-semibold text-foreground">Receber pagamento</h2>
          {painel.saidas?.podeRegistar && <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => modais?.abrir("saidas", "nova")}><ArrowUpRight /> Registar saída</Button>}
        </div>
        <BuscaBalcaoRapido inline area="financeiro" userScope={userId} escolaId={escolaId} initialAction="payment" onSuccess={() => router.refresh()} />
      </section>

      <div className="space-y-4 empty:hidden">
        {ano && <MissingPricingAlert key={`${escolaId}:${ano.ano}`} escolaId={escolaId} anoLetivo={ano.ano} readOnly={!ano.activo || modais?.podeGerirPrecos === false} onResolver={modais ? (foco) => modais.abrir("tabelas-mensalidade", foco) : undefined} />}
        <FinanceiroAlerts notifications={painel.avisos} />
      </div>

      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <Lista titulo={caixaDia?.quantidade ? `Pagamentos de hoje (${caixaDia.quantidade.toLocaleString("pt-AO")})` : "Pagamentos de hoje"} accao={{ rotulo: "Ver todos", ...abre("historico") }} dados={painel.pagamentos} vazio="Ainda não há pagamentos hoje.">
          {(pagamento) => (
            <Linha key={pagamento.id} nome={pagamento.aluno_nome} detalhe={`${pagamento.metodo ?? "—"} · ${pagamento.status ?? "—"} · ${hora(pagamento.created_at)}`} valor={formatKwanza(pagamento.valor_pago)} onAbrir={verAluno(pagamento.aluno_id)}>
              {pagamento.propinaComRecibo
                ? <AbrirReciboButton mensalidadeId={pagamento.propinaComRecibo} alunoNome={pagamento.aluno_nome ?? "aluno"} />
                : pagamento.aluno_id && <Button type="button" variant="outline" size="sm" aria-haspopup="dialog" onClick={verAluno(pagamento.aluno_id)} aria-label={`Extracto de ${pagamento.aluno_nome ?? "aluno"}`}>Extracto</Button>}
            </Linha>
          )}
        </Lista>
        <Lista titulo="Maiores atrasos" dados={painel.devedores} vazio="Sem propinas em atraso.">
          {(item) => {
            const aluno = { id: item.aluno_id, nome: item.aluno_nome, valorEmAtraso: item.valor_em_atraso };
            return (
              <Linha key={aluno.id} nome={aluno.nome} detalhe={`${item.dias_em_atraso} ${item.dias_em_atraso === 1 ? "dia" : "dias"} em atraso`} valor={formatKwanza(aluno.valorEmAtraso)} onAbrir={verAluno(aluno.id)}>
                <Button type="button" variant="outline" size="sm" disabled={cobranca.aAvisar === aluno.id} onClick={() => void cobranca.avisar(aluno)} aria-label={`Avisar o encarregado de ${aluno.nome}`}>
                  <MessageCircle /> {cobranca.aAvisar === aluno.id ? "A enviar…" : "Avisar"}
                </Button>
                <Button type="button" tone="gold" size="sm" disabled={cobranca.aReceber === aluno.id} onClick={() => void cobranca.receber(aluno)} aria-label={`Receber de ${aluno.nome}`}>
                  {cobranca.aReceber === aluno.id ? "A abrir…" : "Receber"}
                </Button>
              </Linha>
            );
          }}
        </Lista>
      </div>

      <Bloco titulo="Resumo" nota={ano ? [`Ano lectivo ${ano.ano}/${ano.ano + 1}`, painel.inicioCobranca && (painel.inicioCobranca === POR_COMECAR ? "cobranças por começar" : `cobranças a partir de ${nomeDoMes(painel.inicioCobranca)}`)].filter(Boolean).join(" · ") : undefined}>
        <div className={`grid auto-rows-fr grid-cols-1 gap-4 sm:grid-cols-2 ${painel.saidas ? "lg:grid-cols-3 xl:grid-cols-5" : "xl:grid-cols-4"}`}>
          {caixaDia && caixaDia.total === null
            ? <OperationalMetricCard label="Caixa de hoje" value="Por declarar" icon={Wallet} {...abre("fecho-diario")} />
            : <OperationalMetricCard label="Recebido hoje" value={caixaDia ? formatKwanza(caixaDia.total) : null} icon={Wallet} />}
          <OperationalMetricCard label="Recebido no mês" value={painel.recebidoMes === null ? null : formatKwanza(painel.recebidoMes)} icon={TrendingUp} {...abre("recebido-no-mes")} />
          {painel.saidas && <OperationalMetricCard label="Saídas do mês" value={painel.saidas.total === null ? null : formatKwanza(painel.saidas.total)} icon={ArrowUpRight} {...abre("saidas")} />}
          <OperationalMetricCard label="Propinas previstas no mês" value={painel.previstoMes === null ? null : formatKwanza(painel.previstoMes)} icon={CalendarRange} {...abre("relatorios/mensal-escolar")} />
          <OperationalMetricCard label="Em atraso" value={divida ? formatKwanza(divida.total) : null} icon={AlertTriangle} critical={(divida?.total ?? 0) > 0} />
        </div>
      </Bloco>

      <Bloco titulo="Ações rápidas">
        <div className={painel.salarios ? "grid auto-rows-fr grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5" : "operations-actions-grid grid"}>
          <ExpedienteDashboardCard escolaId={escolaId} portal="financeiro" />
          <AcaoRapidaCard dashboardCompact icon={<Scale />} label="Conciliação" {...abre("conciliacao")} />
          <AcaoRapidaCard dashboardCompact icon={<Layers />} label="Taxas e propinas" {...abre("tabelas-mensalidade")} />
          {painel.salarios && <AcaoRapidaCard dashboardCompact icon={<UsersRound />} label="Salários" {...abre("salarios")} />}
          <AcaoRapidaCard dashboardCompact icon={<BarChart3 />} label="Relatórios" {...abre("relatorios")} />
        </div>
      </Bloco>

      {cobranca.modalPagamento}
    </>
  );
}

function Bloco({ titulo, nota, children }: { titulo: string; nota?: string; children: ReactNode }) {
  return (
    <section aria-label={titulo} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">{titulo}</h2>
        {nota && <p className="text-xs text-muted-foreground">{nota}</p>}
      </div>
      {children}
    </section>
  );
}

function Lista<T>({ titulo, accao, dados, vazio, children }: { titulo: string; accao?: { rotulo: string; onClick: () => void; dialogOpen: boolean }; dados: T[] | null; vazio: string; children: (item: T) => ReactNode }) {
  return (
    <section aria-label={titulo} className="min-w-0 rounded-xl border border-border bg-card shadow-sm">
      <div className="flex min-h-14 items-center justify-between gap-3 border-b border-border px-5">
        <h2 className="text-base font-semibold text-foreground">{titulo}</h2>
        {accao && <Button type="button" variant="ghost" size="sm" aria-haspopup="dialog" aria-expanded={accao.dialogOpen} onClick={accao.onClick}>{accao.rotulo}</Button>}
      </div>
      {dados === null
        ? <p role="status" className="px-5 py-8 text-center text-sm text-muted-foreground">Dados indisponíveis. Actualize a página.</p>
        : dados.length === 0
          ? <p className="px-5 py-8 text-center text-sm text-muted-foreground">{vazio}</p>
          : <ul className="divide-y divide-border">{dados.map(children)}</ul>}
    </section>
  );
}

function Linha({ nome, detalhe, valor, onAbrir, children }: { nome: string | null; detalhe: string; valor: string; onAbrir?: () => void; children?: ReactNode }) {
  const rotulo = nome || "Aluno não identificado";
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3">
      <div className="min-w-0 flex-1 basis-40">
        {onAbrir
          ? <button type="button" aria-haspopup="dialog" title="Ver extracto" onClick={onAbrir} className="block max-w-full truncate rounded text-left text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{rotulo}</button>
          : <p className="truncate text-sm font-medium text-foreground">{rotulo}</p>}
        <p className="truncate text-xs text-muted-foreground">{detalhe}</p>
      </div>
      <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{valor}</span>
      <div className="flex shrink-0 items-center justify-end gap-2 empty:hidden">{children}</div>
    </li>
  );
}
