"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, BarChart3, CalendarRange, FileCheck2, HandCoins, Layers, Radar, Scale, TrendingUp, UsersRound, Wallet } from "lucide-react";
import { FinancialPortalLink as Link } from "@/components/layout/FinancialPortalLink";
import { EstadoVitalBanner } from "@/components/layout/escola-admin/EstadoVitalBanner";
import AcaoRapidaCard from "@/components/shared/AcaoRapidaCard";
import { OperationalMetricCard } from "@/components/shared/OperationalMetricCard";
import { BuscaBalcaoRapido } from "@/components/secretaria/BuscaBalcaoRapido";
import ExpedienteDashboardCard from "@/components/secretaria/ExpedienteDashboardCard";
import { FinanceiroAlerts } from "@/components/financeiro/FinanceiroAlerts";
import { MissingPricingAlert } from "@/components/financeiro/MissingPricingAlert";
import { formatKwanza, SCHOOL_TIME_ZONE } from "@/lib/formatters";
import type { PainelFinanceiro } from "@/lib/financeiro/painel";

type Props = { escolaId: string; base: string; painel: PainelFinanceiro };

const hora = (value: string | null) => value
  ? new Date(value).toLocaleTimeString("pt-AO", { timeZone: SCHOOL_TIME_ZONE, hour: "2-digit", minute: "2-digit" })
  : "—";

/** Mesma ordem da Secretaria e da Direcção: estado, hoje, visão geral, atendimento, ações e gestão. */
export function FinanceiroDashboard({ escolaId, base, painel }: Props) {
  const router = useRouter();
  const { ano, caixaDia, divida } = painel;
  const comAno = (path: string) => `${base}/${path}${ano ? `?ano_letivo_id=${encodeURIComponent(ano.id)}` : ""}`;

  return (
    <>
      <div className="space-y-4 empty:hidden">
        <EstadoVitalBanner estado={painel.estado} compact />
        {ano && <MissingPricingAlert key={`${escolaId}:${ano.ano}`} escolaId={escolaId} anoLetivo={ano.ano} readOnly={!ano.activo} />}
        <FinanceiroAlerts notifications={painel.avisos} />
      </div>

      <Bloco titulo="Hoje">
        <div className="operations-kpi-grid grid">
          {caixaDia && caixaDia.total === null
            ? <OperationalMetricCard label="Caixa de hoje" value="Por declarar" icon={Wallet} href={`${base}/fecho-diario`} prefetch={false} />
            : <OperationalMetricCard label="Recebido hoje" value={caixaDia ? formatKwanza(caixaDia.total) : null} icon={Wallet} href={`${base}/recebimentos?vista=historico&days=1`} prefetch={false} />}
          <OperationalMetricCard label="Pagamentos" value={caixaDia?.quantidade} icon={HandCoins} href={`${base}/recebimentos?vista=historico&days=1`} prefetch={false} />
          <OperationalMetricCard label="Por validar" value={painel.porValidar} icon={FileCheck2} needsAttention={(painel.porValidar ?? 0) > 0} href={`${base}/recebimentos`} prefetch={false} />
          <OperationalMetricCard label="Por conciliar" value={painel.porConciliar} icon={Scale} needsAttention={(painel.porConciliar ?? 0) > 0} href={`${base}/conciliacao`} prefetch={false} />
        </div>
      </Bloco>

      <Bloco titulo="Visão geral do financeiro" nota={ano ? `Ano lectivo ${ano.ano}/${ano.ano + 1}` : undefined}>
        <div className="operations-kpi-grid grid">
          <OperationalMetricCard label="Recebido no mês" value={painel.recebidoMes === null ? null : formatKwanza(painel.recebidoMes)} icon={TrendingUp} />
          <OperationalMetricCard label="Propinas previstas no mês" value={painel.previstoMes === null ? null : formatKwanza(painel.previstoMes)} icon={CalendarRange} />
          <OperationalMetricCard label="Em atraso" value={divida ? formatKwanza(divida.total) : null} icon={AlertTriangle} needsAttention={(divida?.total ?? 0) > 0} href={comAno("cobrancas")} prefetch={false} />
          <OperationalMetricCard label="Alunos em atraso" value={divida?.alunos} icon={UsersRound} needsAttention={(divida?.alunos ?? 0) > 0} href={comAno("cobrancas")} prefetch={false} />
        </div>
      </Bloco>

      <section aria-labelledby="financeiro-receber" className="min-w-0 rounded-xl border border-border bg-card p-5 shadow-sm">
        <h2 id="financeiro-receber" className="mb-4 text-base font-semibold text-foreground">Receber pagamento</h2>
        <BuscaBalcaoRapido inline escolaId={escolaId} initialAction="payment" onSuccess={() => router.refresh()} />
      </section>

      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <Lista titulo="Pagamentos de hoje" href={`${base}/recebimentos?vista=historico&days=1`} dados={painel.pagamentos} vazio="Ainda não há pagamentos hoje.">
          {(pagamento) => (
            <Linha key={pagamento.id} nome={pagamento.aluno_nome} detalhe={`${pagamento.metodo ?? "—"} · ${pagamento.status ?? "—"} · ${hora(pagamento.created_at)}`} valor={formatKwanza(pagamento.valor_pago)} />
          )}
        </Lista>
        <Lista titulo="Maiores atrasos" href={comAno("cobrancas")} dados={painel.devedores} vazio="Sem propinas em atraso.">
          {(aluno) => (
            <Linha key={aluno.aluno_id} href={`${base}?aluno=${aluno.aluno_id}`} nome={aluno.aluno_nome} detalhe={`${aluno.dias_em_atraso} ${aluno.dias_em_atraso === 1 ? "dia" : "dias"} em atraso`} valor={formatKwanza(aluno.valor_em_atraso)} />
          )}
        </Lista>
      </div>

      <Bloco titulo="Ações rápidas">
        <div className="operations-actions-grid grid">
          <ExpedienteDashboardCard escolaId={escolaId} portal="financeiro" />
          <AcaoRapidaCard dashboardCompact icon={<FileCheck2 />} label="Validar comprovativos" href={`${base}/recebimentos`} prefetch={false} />
          <AcaoRapidaCard dashboardCompact icon={<HandCoins />} label="Cobranças" href={comAno("cobrancas")} prefetch={false} />
          <AcaoRapidaCard dashboardCompact icon={<Scale />} label="Conciliação bancária" href={`${base}/conciliacao`} prefetch={false} />
        </div>
      </Bloco>

      <Bloco titulo="Gestão">
        <div className="operations-actions-grid grid">
          <AcaoRapidaCard dashboardCompact icon={<Layers />} label="Taxas e propinas" href={comAno("tabelas-mensalidade")} prefetch={false} />
          <AcaoRapidaCard dashboardCompact icon={<UsersRound />} label="Turmas e alunos" href={comAno("turmas-alunos")} prefetch={false} />
          <AcaoRapidaCard dashboardCompact icon={<Radar />} label="Avisos de cobrança" href={comAno("radar")} prefetch={false} />
          <AcaoRapidaCard dashboardCompact icon={<BarChart3 />} label="Relatórios" href={`${base}/relatorios`} prefetch={false} />
        </div>
      </Bloco>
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

function Lista<T>({ titulo, href, dados, vazio, children }: { titulo: string; href: string; dados: T[] | null; vazio: string; children: (item: T) => ReactNode }) {
  return (
    <section aria-label={titulo} className="min-w-0 rounded-xl border border-border bg-card shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
        <h2 className="text-base font-semibold text-foreground">{titulo}</h2>
        <Link href={href} prefetch={false} className="text-sm font-medium text-foreground underline-offset-4 hover:underline">Ver todos</Link>
      </div>
      {dados === null
        ? <p role="status" className="px-5 py-8 text-center text-sm text-muted-foreground">Dados indisponíveis. Actualize a página.</p>
        : dados.length === 0
          ? <p className="px-5 py-8 text-center text-sm text-muted-foreground">{vazio}</p>
          : <ul className="divide-y divide-border">{dados.map(children)}</ul>}
    </section>
  );
}

function Linha({ nome, detalhe, valor, href }: { nome: string | null; detalhe: string; valor: string; href?: string }) {
  const conteudo = (
    <>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-foreground">{nome || "Aluno não identificado"}</span>
        <span className="block truncate text-xs text-muted-foreground">{detalhe}</span>
      </span>
      <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{valor}</span>
    </>
  );
  const classe = "flex items-center justify-between gap-4 px-5 py-3";
  return <li>{href ? <Link href={href} prefetch={false} className={`${classe} hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`}>{conteudo}</Link> : <div className={classe}>{conteudo}</div>}</li>;
}
