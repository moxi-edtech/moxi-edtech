import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import {
  Wallet,
  TrendingUp,
  ArrowRight,
  Radar,
  Receipt,
  Scale,
  BarChart3,
  CheckCircle,
  Clock,
  AlertCircle,
  Search,
  DollarSign,
  LayoutDashboard,
  AlertTriangle,
  BadgePercent,
  ClipboardCheck,
} from "lucide-react";
import { FinancialPortalLink as Link } from "@/components/layout/FinancialPortalLink";
import { resolveAcademicYearScope } from "@/lib/academic-year/context";
import { cookies, headers } from "next/headers";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { GerarMensalidadesDialog } from "@/app/financeiro/_components/GerarMensalidadesDialog";
import { RegistrarPagamentoButton } from "@/components/financeiro/RegistrarPagamentoButton";
import { ReciboPrintButton } from "@/components/financeiro/ReciboImprimivel";
import { ReverterPagamentoButton } from "@/components/financeiro/ReverterPagamentoButton";
import type { Database } from "~types/supabase";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { FinanceiroAlerts } from "@/components/financeiro/FinanceiroAlerts";
import { MissingPricingAlert } from "@/components/financeiro/MissingPricingAlert";
import { IndicadorIndisponivel } from "@/components/financeiro/IndicadorIndisponivel";
import { todayLuanda } from "@/lib/secretaria/expediente";
import OperationalFeedSection from "@/components/layout/escola-admin/OperationalFeedSection";

export const dynamic = 'force-dynamic';

const INDISPONIVEL = "Indisponível";
const horaLuanda = (value: string) =>
  new Date(value).toLocaleTimeString("pt-PT", { timeZone: "Africa/Luanda", hour: "2-digit", minute: "2-digit" });

const kwanza = new Intl.NumberFormat("pt-AO", {
  style: "currency",
  currency: "AOA",
});

type Notification = Database["public"]["Tables"]["notifications"]["Row"];
type Mensalidade = Database["public"]["Tables"]["mensalidades"]["Row"] & {
  turmas?: { nome?: string | null } | null;
  valor?: number | null;
};
type PagamentoStatusRow = { status: string | null; total: number | null };
type Resumo = {
  previsto: number;
  pago_do_mes: number;
  recebido_no_mes: number;
  percent_pago: number;
  inadimplencia: number;
  alunos_inadimplentes: number;
  alunos_em_dia: number;
  actualizado_em: string | null;
};
type CaixaDia = {
  recebido: number;
  recebimentos: number;
  estornado: number;
  estornos: number;
  estornado_de_outros_dias: number;
  liquido: number;
  origem: { propinas_do_ano: number; propinas_de_outros_anos: number; servicos: number } | null;
  por_confirmar: { quantidade: number; valor: number };
};
type AlunoEmAtraso = { aluno_id: string; aluno_nome: string | null; valor_em_atraso: number | null; dias_em_atraso: number | null };
type PagamentoRecente = {
  id: string;
  aluno_nome: string | null;
  valor_pago: number | null;
  metodo_label: string | null;
  status: string | null;
  created_at: string | null;
};
type PagamentoMensalidade = {
  id: string;
  mensalidade_id: string | null;
  status: string | null;
  created_at: string | null;
};

export default async function FinanceiroDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ aluno?: string; view?: string; ano_letivo_id?: string }>;
}) {
  const { id: escolaParam } = await params;
  const p = (searchParams ? await searchParams : {}) as { aluno?: string; view?: string; ano_letivo_id?: string };
  const { aluno } = p;
  const view = p.view === "atrasos" || p.view === "descontos" || p.view === "fecho" ? p.view : "visao";
  const anoLetivoQuery = p.ano_letivo_id ? `&ano_letivo_id=${encodeURIComponent(p.ano_letivo_id)}` : "";
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const escolaId = user
    ? await resolveEscolaIdForUser(supabase, user.id, escolaParam)
    : null;

  const cookieHeader = (await cookies()).toString();
  const host = (await headers()).get("host");
  const protocol = process.env.NODE_ENV === "development" ? "http" : "https";
  const baseUrl = host ? `${protocol}://${host}` : "";

  // null = não foi possível ler. Nunca confundir com zero.
  const fetchJson = async <T,>(path: string): Promise<T | null> => {
    if (!baseUrl) return null;
    try {
      const res = await fetch(`${baseUrl}${path}`, {
        cache: "no-store",
        headers: cookieHeader ? { cookie: cookieHeader } : undefined,
      });
      const json = (await res.json().catch(() => null)) as ({ ok?: boolean } & T) | null;
      return res.ok && json?.ok ? json : null;
    } catch {
      return null;
    }
  };

  const hoje = todayLuanda();
  const [resumoRes, atrasosRes, diaRes, statusRes] = escolaId
    ? await Promise.all([
        fetchJson<{ data: Resumo }>(`/api/financeiro/dashboard/resumo?mes=${hoje.slice(0, 7)}&escolaId=${escolaId}${anoLetivoQuery}`),
        fetchJson<{ data: AlunoEmAtraso[] }>(`/api/financeiro/inadimplencia/top?limit=5&escolaId=${escolaId}${anoLetivoQuery}`),
        fetchJson<{ caixa: CaixaDia; data: PagamentoRecente[] }>(`/api/financeiro/pagamentos/recentes?limit=20&day_key=${hoje}&escolaId=${escolaId}${anoLetivoQuery}`),
        fetchJson<{ items: PagamentoStatusRow[] }>(`/api/financeiro/relatorios/pagamentos-status?escolaId=${escolaId}${anoLetivoQuery}`),
      ])
    : [null, null, null, null];

  const resumo = resumoRes?.data ?? null;
  const caixa = diaRes?.caixa ?? null;
  const atrasos = atrasosRes?.data ?? null;
  const pagamentosRecentes = diaRes?.data ?? [];
  const porConfirmar = caixa?.por_confirmar ?? null;
  const totalConfirmados = statusRes
    ? statusRes.items.reduce((acc, row) => (["settled", "concluido", "pago"].includes(String(row.status)) ? acc + Number(row.total ?? 0) : acc), 0)
    : null;
  const valor = (n: number | null | undefined) => (n == null ? INDISPONIVEL : kwanza.format(Number(n)));

  let mensalidades: Mensalidade[] = [];
  let pagamentosPorMensalidade = new Map<string, PagamentoMensalidade>();
  let extratoFalhou = false;
  let alunoNome = "";
  let financeNotifications: Notification[] = [];
  let escolaNome = "Escola";
  let escolaLogoUrl: string | null = null;
  let escolaDadosPagamento: {
    banco: string | null;
    titular_conta: string | null;
    iban: string | null;
    kwik_chave: string | null;
  } | null = null;
  let anoLetivo: number | null = null;
  let yearActive = false;

  if (aluno) {
    const { data, error } = await supabase
      .from("mensalidades")
      .select("*, turmas(nome)")
      .eq("aluno_id", aluno)
      .order("ano_referencia", { ascending: false })
      .order("mes_referencia", { ascending: false });
    extratoFalhou = Boolean(error);
    mensalidades = (data as Mensalidade[]) ?? [];

    const mensalidadesPagas = mensalidades
      .filter((mens) => mens.status === "pago")
      .map((mens) => mens.id);

    if (mensalidadesPagas.length > 0) {
      const { data: pagamentosMensalidades } = await supabase
        .from("pagamentos")
        .select("id, mensalidade_id, status, created_at")
        .in("mensalidade_id", mensalidadesPagas)
        .in("status", ["settled", "concluido", "pago"])
        .order("created_at", { ascending: false });

      pagamentosPorMensalidade = new Map(
        ((pagamentosMensalidades as PagamentoMensalidade[] | null) ?? [])
          .filter((pagamento) => pagamento.mensalidade_id)
          .map((pagamento) => [pagamento.mensalidade_id as string, pagamento])
      );
    }

    const { data: alunoRow } = await supabase
      .from("alunos")
      .select("nome_completo, nome")
      .eq("id", aluno)
      .maybeSingle();
    alunoNome = alunoRow?.nome_completo || alunoRow?.nome || "Aluno";
  }

  if (escolaId) {
    const [yearScope, escolaRes, notificationsRes] = await Promise.all([
      resolveAcademicYearScope(supabase as any, { escolaId, requestedAcademicYearId: p.ano_letivo_id, operation: "READ" }).catch(() => null),
      supabase
        .from("escolas")
        .select("nome, logo_url, dados_pagamento")
        .eq("id", escolaId)
        .maybeSingle(),
      supabase
        .from("notifications")
        .select("id, titulo, mensagem, link_acao, lida, created_at, tipo, target_role")
        .eq("escola_id", escolaId)
        .in("target_role", ["financeiro", "secretaria_financeiro", "admin_financeiro"])
        .eq("lida", false)
        .order("created_at", { ascending: false })
        .limit(5),
    ]);

    anoLetivo = yearScope?.ano ?? null;
    yearActive = yearScope?.status === "ACTIVE";
    escolaNome = escolaRes.data?.nome ?? escolaNome;
    escolaLogoUrl = escolaRes.data?.logo_url ?? null;
    const rawPagamento = (escolaRes.data?.dados_pagamento as Record<string, unknown> | null) ?? null;
    escolaDadosPagamento = rawPagamento
      ? {
          banco: typeof rawPagamento.banco === "string" ? rawPagamento.banco : null,
          titular_conta: typeof rawPagamento.titular_conta === "string" ? rawPagamento.titular_conta : null,
          iban: typeof rawPagamento.iban === "string" ? rawPagamento.iban : null,
          kwik_chave: typeof rawPagamento.kwik_chave === "string" ? rawPagamento.kwik_chave : null,
        }
      : null;
    financeNotifications = (notificationsRes.data as Notification[]) || [];
  }

  const tabs = [
    { id: "visao", label: "Visão Geral", icon: LayoutDashboard, badge: null },
    { id: "atrasos", label: "Em Atraso", icon: AlertTriangle, badge: resumo?.alunos_inadimplentes || null },
    { id: "descontos", label: "Descontos", icon: BadgePercent, badge: null },
    { id: "fecho", label: "Fecho do Mês", icon: ClipboardCheck, badge: null },
  ] as const;

  const hrefForTab = (id: string) => {
    const qp = new URLSearchParams();
    if (aluno) qp.set("aluno", aluno);
    if (p.ano_letivo_id) qp.set("ano_letivo_id", p.ano_letivo_id);
    if (id !== "visao") qp.set("view", id);
    const query = qp.toString();
    return query ? `/escola/${escolaParam}/financeiro?${query}` : `/escola/${escolaParam}/financeiro`;
  };

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader
        title="Financeiro"
        contextualFinancialNavigation
        description="Controlo total do mês em um único ecrã operacional."
        breadcrumbs={[
          { label: "Início", href: `/escola/${escolaParam}` },
          { label: "Financeiro" },
        ]}
        actions={
          escolaId ? (
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/escola/${encodeURIComponent(escolaParam)}/financeiro/fecho-diario`}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ClipboardCheck aria-hidden="true" className="h-4 w-4" /> Conferir caixa
              </Link>
              <GerarMensalidadesDialog />
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">Associe-se a uma escola para gerar cobranças.</div>
          )
        }
      />

      {escolaId && anoLetivo !== null ? <MissingPricingAlert key={`${escolaId}:${anoLetivo}`} escolaId={escolaId} anoLetivo={anoLetivo} readOnly={!yearActive} /> : escolaId ? <p role="status" className="text-sm text-muted-foreground">Não foi possível verificar o ano lectivo do preçário.</p> : null}
      <FinanceiroAlerts notifications={financeNotifications} />
      {escolaId ? <OperationalFeedSection escolaId={escolaId} portalBase="admin" /> : null}

      <section className="rounded-xl border border-border/70 bg-card p-2 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = view === tab.id;
            return (
              <Link
                key={tab.id}
                href={hrefForTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-all ${
                  active
                    ? "bg-klasse-gold/10 text-klasse-gold-900 dark:text-klasse-gold-300 ring-1 ring-klasse-gold/25"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
                {tab.badge ? (
                  <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {tab.badge}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          {view === "visao" && (
            <>
              {escolaId && (!resumo || !caixa) ? (
                <IndicadorIndisponivel>Não foi possível carregar todos os valores.</IndicadorIndisponivel>
              ) : null}
              <section className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
                <Card title="Propinas recebidas este mês" value={valor(resumo?.recebido_no_mes)} valueClassName="text-klasse-green dark:text-klasse-green-300" helper="Inclui propinas de outros meses" icon={<Wallet />} />
                <Card title="Previsto do mês" value={valor(resumo?.previsto)} valueClassName="text-foreground" helper="Propinas que vencem este mês" icon={<TrendingUp />} />
                <Card title="Em Atraso" value={valor(resumo?.inadimplencia)} valueClassName="text-rose-600" helper={resumo ? `${resumo.alunos_inadimplentes} alunos` : ""} icon={<AlertCircle />} />
                <Card title="Pagamentos por confirmar" value={valor(porConfirmar?.valor)} valueClassName="text-amber-600" helper={porConfirmar ? `${porConfirmar.quantidade} ${porConfirmar.quantidade === 1 ? "pagamento" : "pagamentos"}` : ""} icon={<Clock />} />
              </section>
              {resumo?.actualizado_em ? (
                <p className="text-xs text-muted-foreground">Propinas e atrasos actualizados às {horaLuanda(resumo.actualizado_em)}.</p>
              ) : null}

              {resumo ? (
                <section className="rounded-xl border border-border/70 bg-card p-5 shadow-sm">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-semibold text-foreground">Propinas deste mês</h2>
                      <p className="text-xs text-muted-foreground">{kwanza.format(resumo.pago_do_mes)} pagos de {kwanza.format(resumo.previsto)}</p>
                    </div>
                    <span className="font-mono text-2xl font-bold text-klasse-green dark:text-klasse-green-300">{resumo.percent_pago}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-klasse-green"
                      style={{ width: `${Math.max(0, Math.min(100, resumo.percent_pago))}%` }}
                    />
                  </div>
                </section>
              ) : null}

              <section className="space-y-4">
                <h2 className="text-lg font-semibold text-foreground">Acessos rápidos</h2>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  <QuickLink href={`/escola/${escolaParam}/financeiro/radar`} title="Cobranças" description="Cobranças e risco por aluno." icon={<Radar className="h-6 w-6" />} />
                  <QuickLink href={`/escola/${escolaParam}/financeiro/radar`} title="Histórico de Cobranças" description="Mensagens, respostas e pagamentos." icon={<Receipt className="h-6 w-6" />} />
                  <QuickLink href={`/escola/${escolaParam}/financeiro/conciliacao`} title="Conciliação TPA" description="Concilie Multicaixa/TPA sem ruído." icon={<Scale className="h-6 w-6" />} />
                  <QuickLink href={`/escola/${escolaParam}/financeiro/relatorios`} title="Relatórios Financeiros" description="Análise completa para decisão." icon={<BarChart3 className="h-6 w-6" />} />
                </div>
              </section>
            </>
          )}

          {view === "atrasos" && (
            <section className="rounded-xl border border-border/70 bg-card p-5 shadow-sm">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">Em Atraso</h2>
                  <p className="text-xs text-muted-foreground">{resumo && atrasos && resumo.alunos_inadimplentes > atrasos.length ? `As ${atrasos.length} maiores dívidas de ${resumo.alunos_inadimplentes} alunos em atraso.` : "Cobrar ou regularizar."}</p>
                </div>
                <Link href={`/escola/${escolaParam}/financeiro/radar`} className="text-xs font-semibold text-klasse-green dark:text-klasse-green-300 hover:underline">
                  Abrir gestão de cobranças
                </Link>
              </div>
              <div className="space-y-3">
                {!atrasos ? (
                  <IndicadorIndisponivel>Não foi possível carregar os atrasos.</IndicadorIndisponivel>
                ) : atrasos.length === 0 ? (
                  <div className="text-sm text-muted-foreground">Nenhuma pendência encontrada.</div>
                ) : (
                  atrasos.map((row) => (
                    <div key={row.aluno_id} className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="text-sm font-semibold text-foreground">{row.aluno_nome || "Aluno"}</div>
                        <div className="text-xs text-muted-foreground">{row.dias_em_atraso ? `${row.dias_em_atraso} dias em atraso` : "Sem histórico de dias"}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="text-sm font-bold text-rose-600">{kwanza.format(Number(row.valor_em_atraso ?? 0))}</div>
                        <Link href={`/escola/${escolaParam}/financeiro/pagamentos?aluno=${row.aluno_id}`} className="rounded-lg bg-amber px-3 py-2 text-xs font-semibold text-white hover:brightness-95">
                          Registar
                        </Link>
                        <Link href={`/escola/${escolaParam}/financeiro/radar?aluno=${row.aluno_id}`} className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground hover:border-klasse-green hover:text-klasse-green dark:hover:text-klasse-green-300">
                          Avisar
                        </Link>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          )}

          {view === "descontos" && (
            <section className="rounded-xl border border-border/70 bg-card p-5 shadow-sm">
              <h2 className="text-lg font-semibold text-foreground">Descontos e Isenções</h2>
              <p className="mt-1 text-xs text-muted-foreground">Ajuste de política e revisão sem sair do fluxo financeiro.</p>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <Link href={`/escola/${escolaParam}/financeiro/tabelas-mensalidade`} className="rounded-xl border border-border p-4 text-sm font-semibold text-foreground hover:border-klasse-green hover:text-klasse-green dark:hover:text-klasse-green-300">
                  Tabelas de mensalidade
                  <p className="mt-1 text-xs font-normal text-muted-foreground">Configurar preço-base e regras por turma.</p>
                </Link>
                <Link href={`/escola/${escolaParam}/financeiro/configuracoes/precos`} className="rounded-xl border border-border p-4 text-sm font-semibold text-foreground hover:border-klasse-green hover:text-klasse-green dark:hover:text-klasse-green-300">
                  Preços e benefícios
                  <p className="mt-1 text-xs font-normal text-muted-foreground">Revisar descontos activos e pendências.</p>
                </Link>
              </div>
            </section>
          )}

          {view === "fecho" && (
            <section className="rounded-xl border border-border/70 bg-card p-5 shadow-sm">
              <h2 className="text-lg font-semibold text-foreground">Fecho do mês</h2>
              <p className="mt-1 text-xs text-muted-foreground">Checklist progressiva para não deixar passos críticos para trás.</p>
              <div className="mt-4 space-y-3">
                {!resumo || !caixa ? <IndicadorIndisponivel>Não foi possível verificar todos os passos.</IndicadorIndisponivel> : null}
                <ChecklistItem ok={caixa ? caixa.recebimentos > 0 : null} label="Recebimentos de hoje registados" detail={caixa ? `${caixa.recebimentos} ${caixa.recebimentos === 1 ? "recebimento" : "recebimentos"}` : INDISPONIVEL} />
                <ChecklistItem ok={resumo ? resumo.previsto > 0 : null} label="Propinas do mês geradas" detail={valor(resumo?.previsto)} />
                <ChecklistItem ok={resumo ? resumo.percent_pago >= 60 : null} label="Cobrança dentro do nível esperado" detail={resumo ? `${resumo.percent_pago}% das propinas do mês` : INDISPONIVEL} />
                <ChecklistItem ok={porConfirmar ? porConfirmar.quantidade === 0 : null} label="Pagamentos confirmados" detail={porConfirmar ? `${porConfirmar.quantidade} por confirmar` : INDISPONIVEL} />
              </div>
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <Link href={`/escola/${escolaParam}/financeiro/fecho`} className="rounded-lg bg-amber px-4 py-2 text-sm font-semibold text-white hover:brightness-95">
                  Abrir fecho do mês
                </Link>
                <Link href={`/escola/${escolaParam}/financeiro/relatorios/fluxo-caixa`} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground hover:border-klasse-green hover:text-klasse-green dark:hover:text-klasse-green-300">
                  Relatório de fluxo
                </Link>
              </div>
            </section>
          )}

          <section className="space-y-4">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-foreground">
              <DollarSign className="h-5 w-5" /> Extrato por aluno
            </h2>
            {!aluno ? (
              <div className="rounded-xl border border-dashed border-border/70 bg-muted py-12 text-center">
                <Search className="mx-auto mb-3 h-12 w-12 text-muted-foreground" />
                <h3 className="text-lg font-medium text-foreground">Nenhum aluno selecionado</h3>
                <p className="text-muted-foreground">Use a Busca Global (Ctrl+K) para abrir o dossiê financeiro.</p>
              </div>
            ) : extratoFalhou ? (
              <IndicadorIndisponivel>Não foi possível carregar o extrato.</IndicadorIndisponivel>
            ) : (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-bold text-foreground">Extrato de: {alunoNome}</h3>
                  <p className="text-sm text-muted-foreground">Histórico completo de cobranças</p>
                </div>

                <div className="overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
                  <table className="min-w-full divide-y divide-border/70 text-sm">
                    <thead className="bg-muted">
                      <tr>
                        <th className="px-6 py-3 text-left font-medium uppercase text-muted-foreground">Referência</th>
                        <th className="px-6 py-3 text-left font-medium uppercase text-muted-foreground">Vencimento</th>
                        <th className="px-6 py-3 text-left font-medium uppercase text-muted-foreground">Valor</th>
                        <th className="px-6 py-3 text-center font-medium uppercase text-muted-foreground">Status</th>
                        <th className="px-6 py-3 text-right font-medium uppercase text-muted-foreground">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70 bg-card">
                      {mensalidades.map((mens) => (
                        <tr key={mens.id} className="hover:bg-muted">
                          <td className="px-6 py-4 font-medium text-foreground">
                            {new Date(0, (mens.mes_referencia || 1) - 1).toLocaleString("pt-PT", { month: "long" })} / {mens.ano_referencia}
                          </td>
                          <td className="px-6 py-4 text-muted-foreground">
                            {mens.data_vencimento ? new Date(mens.data_vencimento).toLocaleDateString("pt-PT") : "—"}
                          </td>
                          <td className="px-6 py-4 font-bold text-foreground">{kwanza.format(mens.valor_previsto ?? mens.valor ?? 0)}</td>
                          <td className="px-6 py-4 text-center">
                            {mens.status === "pago" ? (
                              <span className="inline-flex items-center rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800">
                                <CheckCircle className="mr-1 h-3 w-3" /> Pago
                              </span>
                            ) : mens.data_vencimento && new Date(mens.data_vencimento) < new Date() ? (
                              <span className="inline-flex items-center rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800">
                                <AlertCircle className="mr-1 h-3 w-3" /> Atrasado
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full bg-yellow-100 px-2.5 py-0.5 text-xs font-medium text-yellow-800">
                                <Clock className="mr-1 h-3 w-3" /> Pendente
                              </span>
                            )}
                          </td>
                          <td className="px-6 py-4 text-right">
                            {mens.status !== "pago" && escolaId ? (
                              <RegistrarPagamentoButton 
                                escolaId={escolaId}
                                alunoId={aluno || ""}
                                alunoNome={alunoNome}
                                mensalidadeId={mens.id}
                                valor={mens.valor_previsto ?? mens.valor ?? 0}
                                descricao={`Propina ${new Date(0, (mens.mes_referencia || 1) - 1).toLocaleString("pt-PT", { month: "short" })}/${mens.ano_referencia}`}
                              />
                            ) : mens.status !== "pago" ? (
                              <span className="text-xs text-muted-foreground">Escola indisponível</span>
                            ) : (
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                <ReciboPrintButton
                                  mensalidadeId={mens.id}
                                  escolaNome={escolaNome}
                                  alunoNome={alunoNome}
                                  valor={mens.valor_pago_total ?? mens.valor_previsto ?? mens.valor ?? 0}
                                  dataPagamento={mens.data_pagamento_efetiva ?? new Date().toISOString()}
                                  logoUrl={escolaLogoUrl}
                                  banco={escolaDadosPagamento?.banco ?? null}
                                  titularConta={escolaDadosPagamento?.titular_conta ?? null}
                                  iban={escolaDadosPagamento?.iban ?? null}
                                  kwikChave={escolaDadosPagamento?.kwik_chave ?? null}
                                />
                                {pagamentosPorMensalidade.get(mens.id) ? (
                                  <ReverterPagamentoButton
                                    pagamentoId={pagamentosPorMensalidade.get(mens.id)!.id}
                                    label="Reverter"
                                  />
                                ) : (
                                  <span className="text-xs text-muted-foreground">Sem pagamento reversível</span>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24">
          <section className="rounded-xl border border-border/70 bg-card p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-foreground">Pagamentos do dia</h2>
              </div>
              <Link href={`/escola/${escolaParam}/financeiro/pagamentos`} className="text-xs font-semibold text-klasse-green dark:text-klasse-green-300 hover:underline">
                Ver todos
              </Link>
            </div>
            {caixa ? (
              <dl className="mb-4 space-y-1.5 border-b border-border pb-4 text-sm">
                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Recebido ({caixa.recebimentos})</dt><dd className="font-semibold text-foreground">{kwanza.format(caixa.recebido)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Estornos ({caixa.estornos})</dt><dd className="font-semibold text-foreground">{kwanza.format(caixa.estornado)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="font-semibold text-foreground">Líquido</dt><dd className="font-bold text-foreground">{kwanza.format(caixa.liquido)}</dd></div>
                {caixa.estornado_de_outros_dias > 0 ? <p className="text-xs text-muted-foreground">{kwanza.format(caixa.estornado_de_outros_dias)} dos estornos são de pagamentos de outros dias.</p> : null}
                {caixa.origem && (caixa.origem.propinas_de_outros_anos > 0 || caixa.origem.servicos > 0) ? (
                  <p className="text-xs text-muted-foreground">Propinas do ano {kwanza.format(caixa.origem.propinas_do_ano)} · outros anos {kwanza.format(caixa.origem.propinas_de_outros_anos)} · serviços {kwanza.format(caixa.origem.servicos)}</p>
                ) : null}
              </dl>
            ) : null}
            <div className="space-y-3">
              {!diaRes ? (
                <IndicadorIndisponivel>Não foi possível carregar os pagamentos do dia.</IndicadorIndisponivel>
              ) : pagamentosRecentes.length === 0 ? (
                <div className="text-sm text-muted-foreground">Nenhum pagamento hoje.</div>
              ) : (
                pagamentosRecentes.slice(0, 8).map((pagamento) => {
                  const status = String(pagamento.status ?? "").toLowerCase();
                  const canReverter = ["settled", "concluido", "pago"].includes(status);

                  return (
                    <div key={pagamento.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-foreground">
                          {pagamento.aluno_nome ?? "Aluno"}
                        </div>
                        <div className="text-xs text-muted-foreground">{pagamento.metodo_label ?? "—"}{["voided", "estornado"].includes(status) ? " · Estornado" : status === "pending" ? " · Por confirmar" : ""}</div>
                      </div>
                      <div className="flex flex-col items-end gap-2 text-right">
                        <div>
                          <div className="text-sm font-semibold text-foreground">{kwanza.format(Number(pagamento.valor_pago ?? 0))}</div>
                          <div className="text-xs text-muted-foreground">
                            {pagamento.created_at
                              ? horaLuanda(pagamento.created_at)
                              : "—"}
                          </div>
                        </div>
                        {canReverter && (
                          <ReverterPagamentoButton
                            pagamentoId={pagamento.id}
                            label="Reverter"
                            compact
                          />
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-border/70 bg-card p-5 shadow-sm">
            <h2 className="text-lg font-semibold text-foreground">Resumo do ano lectivo</h2>
            <div className="grid gap-3">
              <MiniStat label="Alunos em atraso" value={resumo?.alunos_inadimplentes} />
              <MiniStat label="Alunos em dia" value={resumo?.alunos_em_dia} />
              <MiniStat label="Pagamentos confirmados" value={totalConfirmados} />
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

//
// --- COMPONENTES DE APOIO ---
//


function ChecklistItem({ ok, label, detail }: { ok: boolean | null; label: string; detail: string }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border p-3">
      <span className={`mt-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${ok ? "bg-klasse-green text-white" : "bg-muted text-muted-foreground"}`}>
        {ok ? "✓" : "•"}
      </span>
      <div className="min-w-0">
        <p className={`text-sm font-semibold ${ok ? "text-muted-foreground line-through" : "text-foreground"}`}>{label}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
}

function Card({
  title,
  value,
  icon,
  helper,
  valueClassName,
}: {
  title: string;
  value: string | number;
  icon: React.ReactNode;
  helper?: string;
  valueClassName?: string;
}) {
  return (
    <div
      className="p-4 rounded-xl border border-border/70 bg-card shadow-sm flex flex-col gap-2"
    >
      <div className="flex items-center justify-between">
        <span className="text-sm text-muted-foreground">{title}</span>
        <div className="text-amber-400">{icon}</div>
      </div>
      <div className={`text-2xl font-bold ${valueClassName || "text-foreground"}`}>{value}</div>
      {helper && <div className="text-xs text-muted-foreground">{helper}</div>}
    </div>
  );
}

function QuickLink({
  href,
  title,
  description,
  icon,
}: {
  href: string;
  title: string;
  description: string;
  icon: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="group bg-card border border-border/70 p-5 rounded-xl shadow-sm hover:shadow-md transition-all flex flex-col gap-3"
    >
      <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center text-amber-500">
        {icon}
      </div>

      <div>
        <h3 className="text-foreground font-semibold text-sm">{title}</h3>
        <p className="text-muted-foreground text-xs leading-relaxed">{description}</p>
      </div>

      <div className="flex items-center gap-1 text-emerald-500 text-sm font-medium group-hover:underline mt-auto pt-2">
        Aceder
        <ArrowRight className="h-4 w-4" />
      </div>
    </Link>
  );
}

function MiniStat({
  label,
  value,
}: {
  label: string;
  value: number | null | undefined;
}) {
  return (
    <div className="p-4 rounded-xl border border-border/70 bg-card shadow-sm">
      <div className="text-2xl font-bold text-foreground">{value ?? INDISPONIVEL}</div>
      <div className="text-muted-foreground text-xs mt-1">{label}</div>
    </div>
  );
}
