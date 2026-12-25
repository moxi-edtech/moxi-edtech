"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useDropzone } from "react-dropzone";
import Link from "next/link";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { resumoImportacao } from "@/lib/financeiro/resumo-importacao";
import {
  Upload,
  FileUp,
  Landmark,
  CheckCircle,
  XCircle,
  BarChart3,
  Trash2,
  Check,
  AlertTriangle,
  Eye,
  CalendarCheck,
  Wallet,
  Filter,
  FileText,
} from "lucide-react";
import { Skeleton } from "@/components/feedback/FeedbackSystem";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { useParams } from "next/navigation";
import { ConfirmarRepetidosModal, type MovimentoEmDuvida } from "@/components/financeiro/ConfirmarRepetidosModal";
import { MovimentosRepetidosModal } from "@/components/financeiro/MovimentosRepetidosModal";
import { ConciliarTransacaoModal } from "@/components/financeiro/ConciliarTransacaoModal";

// -----------------------------
// Types
// -----------------------------
interface TransacaoBancaria {
  id: string;
  data: Date;
  descricao: string;
  referencia: string;
  valor: number;
  tipo: "credito" | "debito";
  banco: string;
  conta: string;
  status: "pendente" | "conciliado" | "ignorado";
}

type TransacaoBancariaApi = Omit<TransacaoBancaria, "data"> & {
  data: string | Date;
};

type TransacoesApiResult = {
  ok?: boolean;
  transactions?: TransacaoBancariaApi[];
  error?: string;
};

const inFlightTransactionRequests = new Map<
  string,
  Promise<{ responseOk: boolean; result: TransacoesApiResult }>
>();

function fetchTransactionsCoalesced(url: string) {
  const existing = inFlightTransactionRequests.get(url);
  if (existing) return existing;

  const request = fetch(url, { cache: "no-store" })
    .then(async (response) => ({
      responseOk: response.ok,
      result: (await response.json()) as TransacoesApiResult,
    }))
    .finally(() => {
      inFlightTransactionRequests.delete(url);
    });
  inFlightTransactionRequests.set(url, request);
  return request;
}

// -----------------------------
// Helpers (KLASSE vibe)
// -----------------------------
const cx = (...classes: Array<string | false | null | undefined>) =>
  classes.filter(Boolean).join(" ");

const kwanza = new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA" });

const formatKz = (v: number) => `${Math.round(v).toLocaleString("pt-AO")} Kz`;

const safeDate = (d: Date) => (Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("pt-AO"));

function toneByStatus(s: TransacaoBancaria["status"]): "ok" | "warn" | "neutral" {
  if (s === "conciliado") return "ok";
  if (s === "pendente") return "warn";
  return "neutral";
}

function pillClasses(tone: "ok" | "warn" | "neutral") {
  return cx(
    "inline-flex items-center rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-wide",
    tone === "ok" && "border-emerald/25 bg-emerald/10 text-emerald",
    tone === "warn" && "border-amber/25 bg-amber/10 text-amber",
    tone === "neutral" && "border-border bg-card text-foreground"
  );
}

function iconBadge(tone: "ok" | "warn" | "neutral") {
  return cx(
    "inline-flex h-10 w-10 items-center justify-center rounded-xl border",
    tone === "ok" && "border-emerald/25 bg-emerald/10",
    tone === "warn" && "border-amber/25 bg-amber/10",
    tone === "neutral" && "border-border bg-muted"
  );
}

function iconColor(tone: "ok" | "warn" | "neutral") {
  return cx(
    "h-5 w-5",
    tone === "ok" && "text-emerald",
    tone === "warn" && "text-amber",
    tone === "neutral" && "text-foreground"
  );
}

// -----------------------------
// UI atoms
// -----------------------------
function SectionHeader(props: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  action?: React.ReactNode;
}) {
  const Icon = props.icon;
  return (
    <div className="flex items-center justify-between border-b border-border pb-3 mb-4">
      <h2 className="text-xs font-semibold text-foreground uppercase tracking-wider flex items-center gap-2">
        <span className="inline-flex items-center justify-center h-8 w-8 rounded-xl bg-muted border border-border">
          <Icon className="h-4 w-4 text-foreground/80" />
        </span>
        {props.title}
      </h2>
      {props.action}
    </div>
  );
}

function StatCard(props: {
  title: string;
  value: React.ReactNode;
  icon: React.ComponentType<{ className?: string }>;
  tone?: "ok" | "warn" | "neutral";
  hint?: string;
}) {
  const Icon = props.icon;
  const tone = props.tone ?? "neutral";

  return (
    <div className="rounded-xl bg-card shadow-sm ring-1 ring-ring p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-wider font-semibold text-muted-foreground">
            {props.title}
          </div>
          <div className="mt-1 text-2xl font-black text-foreground truncate">{props.value}</div>
          {props.hint ? <div className="mt-1 text-xs text-muted-foreground">{props.hint}</div> : null}
        </div>
        <span className={iconBadge(tone)}>
          <Icon className={iconColor(tone)} />
        </span>
      </div>
    </div>
  );
}

function SoftButton(props: {
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "primary" | "secondary" | "ghost";
}) {
  const Icon = props.icon;
  const variant = props.variant ?? "secondary";

  return (
    <button
      onClick={props.onClick}
      disabled={props.disabled}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition",
        "focus:outline-none focus:ring-4 focus:ring-amber/20",
        props.disabled && "opacity-60 cursor-not-allowed",
        variant === "primary" && "bg-amber text-amber-950 hover:brightness-95",
        variant === "secondary" &&
          "border border-border bg-card text-foreground hover:bg-muted",
        variant === "ghost" && "text-foreground hover:bg-muted"
      )}
    >
      <Icon className={cx("h-4 w-4", variant !== "primary" && "text-foreground/80")} />
      {props.children}
    </button>
  );
}

function SelectPill(props: {
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <div className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2">
      <Filter className="h-4 w-4 text-muted-foreground" />
      <select
        className="bg-transparent text-sm font-medium text-foreground outline-none"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      >
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

// -----------------------------
// Page
// -----------------------------
const ConciliacaoBancaria: React.FC = () => {
  const params = useParams();
  const escolaId = params?.id as string;
  const { success, error, toast: rawToast } = useToast();
  const [transacoes, setTransacoes] = useState<TransacaoBancaria[]>([]);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [bancoSelecionado, setBancoSelecionado] = useState<string>("BAI");
  const [contaSelecionada, setContaSelecionada] = useState<string>("");
  const [filtroStatus, setFiltroStatus] = useState<string>("pendente");
  const [aConciliar, setAConciliar] = useState<TransacaoBancaria | null>(null);

  const [aVerRepetidos, setAVerRepetidos] = useState(false);
  const [porConfirmar, setPorConfirmar] = useState<{ file: File; banco: string; conta: string; estado: string; movimentos: MovimentoEmDuvida[] } | null>(null);

  const [processingUpload, setProcessingUpload] = useState(false);
  const [loadingTransactions, setLoadingTransactions] = useState(false);

  // -------- Fetch transactions
  const fetchTransactions = useCallback(async () => {
    if (!escolaId) return;
    setLoadingTransactions(true);
    try {
      const qs = new URLSearchParams();
      qs.set("status", filtroStatus);
      qs.set("escolaId", escolaId);

      const { responseOk, result } = await fetchTransactionsCoalesced(
        `/api/financeiro/conciliacao/transacoes?${qs.toString()}`
      );

      if (responseOk && result.ok && Array.isArray(result.transactions)) {
        const parsed = result.transactions.map((t) => ({
          ...t,
          data: new Date(t.data),
        }));
        setTransacoes(parsed);
      } else {
        rawToast({
          variant: "error",
          title: result.error || "Erro ao carregar transações.",
          duration: 6000,
        });
        setTransacoes([]);
      }
    } catch (e) {
      console.error(e);
      rawToast({
        variant: "error",
        title: "Erro de conexão ao carregar transações.",
        duration: 6000,
      });
      setTransacoes([]);
    } finally {
      setLoadingTransactions(false);
    }
  }, [escolaId, filtroStatus, rawToast]);

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  // -------- Upload
  const importar = useCallback(
    async (file: File, banco: string, conta: string, decisao?: { estado: string; novos: number[] }) => {
      setProcessingUpload(true);

      const formData = new FormData();
      formData.append("file", file);
      formData.append("banco", banco);
      formData.append("escolaId", escolaId);
      if (conta) formData.append("conta", conta);
      if (decisao) formData.append("decisao", JSON.stringify(decisao));

      try {
        const response = await fetch("/api/financeiro/conciliacao/upload", {
          method: "POST",
          body: formData,
          cache: "no-store",
        });
        const result = await response.json();

        if (response.ok && result.ok) {
          const { titulo, detalhe } = resumoImportacao(result);
          rawToast({ variant: result.linhasNaoLidas?.length ? "warning" : "success", title: titulo, message: detalhe, duration: 8000 });
          setPorConfirmar(null);
          setArquivos([file]);
          fetchTransactions();
        } else if (Array.isArray(result.duvidas)) {
          setPorConfirmar({ file, banco, conta, estado: result.estado, movimentos: result.duvidas });
        } else {
          setPorConfirmar(null);
          error(result.error || "Erro ao importar extrato.");
          setArquivos([]);
        }
      } catch (e) {
        console.error(e);
        setPorConfirmar(null);
        error("Erro de conexão ou servidor.");
        setArquivos([]);
      } finally {
        setProcessingUpload(false);
      }
    },
    [escolaId, fetchTransactions, error, rawToast]
  );

  const onDrop = useCallback(
    async (acceptedFiles: File[]) => {
      if (!escolaId) return;
      if (acceptedFiles.length === 0) {
        error("Selecione um arquivo.");
        return;
      }
      if (!bancoSelecionado) {
        error("Selecione o banco.");
        return;
      }
      await importar(acceptedFiles[0], bancoSelecionado, contaSelecionada);
    },
    [escolaId, bancoSelecionado, contaSelecionada, importar, error]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      "text/csv": [".csv"],
      "application/vnd.ms-excel": [".xls"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
    },
    multiple: false,
  });

  // -------- Actions
  const ignorarTransacao = (transacaoId: string) => {
    setTransacoes((prev) => prev.map((t) => (t.id === transacaoId ? { ...t, status: "ignorado" } : t)));
    rawToast({ variant: "info", title: "Transação marcada como ignorada." });
  };

  const resumo = useMemo(() => {
    const pendentes = transacoes.filter((t) => t.status === "pendente");
    const conciliados = transacoes.filter((t) => t.status === "conciliado");
    const ignorados = transacoes.filter((t) => t.status === "ignorado");

    return {
      total: transacoes.length,
      pendentes: pendentes.length,
      conciliados: conciliados.length,
      ignorados: ignorados.length,
      valorPendente: pendentes.reduce((sum, t) => sum + t.valor, 0),
      valorConciliado: conciliados.reduce((sum, t) => sum + t.valor, 0),
    };
  }, [transacoes]);

  // -------- Render
  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-8`}>
      {/* Top header */}
      <header className="overflow-hidden rounded-xl bg-card shadow-sm ring-1 ring-ring">
        <div className="h-1 bg-gradient-to-r from-transparent via-amber/60 to-transparent" />
        <div className="px-6 py-6 md:px-8 md:py-7">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <DashboardHeader
                title="Conciliação Bancária"
                description="Importe o extracto e associe cada entrada à propina do aluno."
                breadcrumbs={[
                  { label: "Início", href: `/escola/${escolaId}` },
                  { label: "Financeiro", href: `/escola/${escolaId}/financeiro` },
                  { label: "Conciliação" },
                ]}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <SoftButton
                icon={BarChart3}
                variant="secondary"
                onClick={() => rawToast({ variant: "info", title: "Relatório em preparação." })}
              >
                Relatório
              </SoftButton>

              <SelectPill
                value={filtroStatus}
                onChange={setFiltroStatus}
                options={[
                  { value: "todos", label: "Todos" },
                  { value: "pendente", label: "Pendentes" },
                  { value: "conciliado", label: "Conciliados" },
                  { value: "ignorado", label: "Ignorados" },
                ]}
              />
            </div>
          </div>
        </div>
      </header>

      {/* Stats */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <StatCard title="Transações" value={resumo.total} icon={FileUp} tone="neutral" hint="No filtro atual" />
        <StatCard title="Pendentes" value={resumo.pendentes} icon={CalendarCheck} tone="warn" hint="Revisar" />
        <StatCard title="Conciliados" value={resumo.conciliados} icon={CheckCircle} tone="ok" hint="Confirmados" />
        <StatCard
          title="Valor pendente"
          value={formatKz(resumo.valorPendente)}
          icon={Wallet}
          tone={resumo.valorPendente > 0 ? "warn" : "neutral"}
          hint="Somatório"
        />
      </div>

      {/* Upload + settings */}
      <section className="rounded-xl bg-card shadow-sm ring-1 ring-ring p-6">
        <SectionHeader
          icon={Landmark}
          title="Importar extrato bancário"
          action={
            <button type="button" onClick={() => setAVerRepetidos(true)} className="min-h-11 shrink-0 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted">
              Rever repetidos
            </button>
          }
        />

        {/* Bank select */}
        <div className="mb-4">
          <div className="text-sm font-medium text-foreground">Banco</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {["BAI", "BFA", "BIC", "MBWay", "Multicaixa", "Outro"].map((banco) => {
              const active = bancoSelecionado === banco;
              return (
                <button
                  key={banco}
                  onClick={() => setBancoSelecionado(banco)}
                  className={cx(
                    "rounded-xl px-4 py-2 text-sm font-medium transition border",
                    active
                      ? "border-amber/30 bg-amber/10 text-foreground"
                      : "border-border bg-card text-foreground hover:bg-muted"
                  )}
                >
                  {banco}
                </button>
              );
            })}
          </div>

          {bancoSelecionado !== "MBWay" ? (
            <div className="mt-4">
              <label className="block text-sm font-medium text-foreground">
                Conta bancária <span className="text-muted-foreground">(opcional)</span>
              </label>
              <input
                value={contaSelecionada}
                onChange={(e) => setContaSelecionada(e.target.value)}
                className="mt-2 w-full rounded-xl border border-border bg-card px-3 py-2 outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber"
                placeholder="Número da conta"
              />
            </div>
          ) : null}
        </div>

        {/* Dropzone */}
        <div
          {...getRootProps()}
          className={cx(
            "rounded-xl border-2 border-dashed p-8 text-center transition cursor-pointer",
            isDragActive
              ? "border-amber/60 bg-amber/10"
              : "border-border hover:border-border"
          )}
        >
          <input {...getInputProps()} />
          {processingUpload ? (
            <div className="mx-auto mb-3 h-12 w-12">
              <Skeleton className="h-12 w-12 rounded-full" />
            </div>
          ) : (
            <Upload className="mx-auto mb-3 h-12 w-12 text-muted-foreground" />
          )}
          <p className="text-lg font-semibold text-foreground">
            {isDragActive ? "Solte o arquivo aqui" : "Arraste ou clique para selecionar"}
          </p>
          <p className="mt-1 text-sm text-foreground/80">CSV, XLS, XLSX</p>

          <div className="mt-4">
            <button
              disabled={processingUpload}
              className="inline-flex items-center justify-center rounded-xl bg-amber px-6 py-2 text-sm font-medium text-amber-950 hover:brightness-95 disabled:opacity-60"
            >
              {processingUpload ? "Processando..." : "Selecionar arquivo"}
            </button>
          </div>
        </div>

        {/* Processed file */}
        {arquivos.length > 0 ? (
          <div className="mt-6">
            <div className="text-sm font-medium text-foreground">Arquivo processado</div>
            <div className="mt-2 space-y-2">
              {arquivos.map((file, idx) => (
                <div
                  key={`${file.name}-${idx}`}
                  className="flex items-center justify-between rounded-xl border border-border bg-muted p-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <FileUp className="h-5 w-5 text-foreground/80" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-foreground">{file.name}</div>
                      <div className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(2)} KB</div>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setArquivos([]);
                      setTransacoes([]);
                    }}
                    className="rounded-xl p-2 text-muted-foreground hover:text-red-600 hover:bg-card focus:outline-none focus:ring-4 focus:ring-amber/20"
                    title="Remover"
                  >
                    <Trash2 className="h-5 w-5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {!processingUpload && transacoes.length === 0 && arquivos.length > 0 ? (
          <div className="mt-6 rounded-xl border border-amber/25 bg-amber/10 p-4 text-foreground">
            <div className="flex items-start gap-3">
              <span className={iconBadge("warn")}>
                <AlertTriangle className={iconColor("warn")} />
              </span>
              <div>
                <div className="font-semibold">Nenhuma transação válida encontrada.</div>
                <div className="mt-1 text-sm text-foreground">
                  Verifique o formato do arquivo.
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {/* Table */}
      <section className="overflow-hidden rounded-xl bg-card shadow-sm ring-1 ring-ring">
        <div className="px-6 py-5">
          <SectionHeader
            icon={FileText}
            title="Transações"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-[720px] w-full divide-y divide-border">
            <thead className="bg-muted">
              <tr>
                <th className="px-6 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Data
                </th>
                <th className="px-6 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Descrição
                </th>
                <th className="px-6 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Referência
                </th>
                <th className="px-6 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Valor
                </th>
                <th className="px-6 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Banco
                </th>
                <th className="px-6 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Status
                </th>
                <th className="px-6 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Ações
                </th>
              </tr>
            </thead>

            <tbody className="bg-card divide-y divide-border">
              {loadingTransactions ? (
                <tr>
                  <td colSpan={7} className="px-6 py-10 text-center text-muted-foreground">
                    <div className="mx-auto space-y-2 max-w-xs">
                      <Skeleton className="h-4 w-40 mx-auto" />
                      <Skeleton className="h-3 w-56 mx-auto" />
                    </div>
                  </td>
                </tr>
              ) : transacoes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-10 text-center text-muted-foreground">
                    Nenhuma transação encontrada.
                  </td>
                </tr>
              ) : (
                transacoes
                  .filter((t) => filtroStatus === "todos" || t.status === filtroStatus)
                  .map((t) => {
                    const statusTone = toneByStatus(t.status);
                    const isCredito = t.tipo === "credito";

                    return (
                      <tr key={t.id} className="hover:bg-muted">
                        <td className="px-6 py-4 align-top whitespace-nowrap">
                          <div className="text-sm font-medium text-foreground">{safeDate(t.data)}</div>
                        </td>

                        <td className="px-6 py-4 align-top">
                          <div className="text-sm font-semibold text-foreground">{t.descricao}</div>
                          <div className="mt-1 text-xs text-muted-foreground truncate">{t.conta}</div>
                        </td>

                        <td className="px-6 py-4 align-top whitespace-nowrap">
                          <div className="text-sm text-foreground">{t.referencia || "—"}</div>
                        </td>

                        <td className="px-6 py-4 align-top whitespace-nowrap">
                          <div
                            className={cx(
                              "text-sm font-black",
                              isCredito ? "text-emerald" : "text-foreground"
                            )}
                            title={kwanza.format(t.valor)}
                          >
                            {formatKz(t.valor)}
                          </div>
                          <div className="mt-1 text-[11px] text-muted-foreground">
                            {isCredito ? "Crédito" : "Débito"}
                          </div>
                        </td>

                        <td className="px-6 py-4 align-top whitespace-nowrap">
                          <div className="text-sm font-medium text-foreground">{t.banco}</div>
                        </td>

                        <td className="px-6 py-4 align-top whitespace-nowrap">
                          <span className={pillClasses(statusTone)}>
                            {t.status === "conciliado"
                              ? "Conciliado"
                              : t.status === "pendente"
                              ? "Pendente"
                              : "Ignorado"}
                          </span>
                        </td>

                        <td className="px-6 py-4 align-top whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            {t.status === "pendente" && isCredito ? (
                              <button
                                type="button"
                                onClick={() => setAConciliar(t)}
                                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted focus:outline-none focus:ring-4 focus:ring-amber/20"
                              >
                                <Check className="h-4 w-4" />
                                Conciliar
                              </button>
                            ) : null}

                            <button
                              onClick={() => ignorarTransacao(t.id)}
                              className="rounded-xl p-2 text-foreground/80 hover:bg-muted focus:outline-none focus:ring-4 focus:ring-amber/20"
                              title="Ignorar"
                            >
                              <XCircle className="h-5 w-5" />
                            </button>

                            <button
                              onClick={() => rawToast({ variant: "info", title: "Detalhes em preparação." })}
                              className="rounded-xl p-2 text-foreground/80 hover:bg-muted focus:outline-none focus:ring-4 focus:ring-amber/20"
                              title="Detalhes"
                            >
                              <Eye className="h-5 w-5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
              )}
            </tbody>
          </table>
        </div>

        {/* Footer hint */}
        <div className="border-t border-border bg-muted px-6 py-4">
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-end">
            <Link
              href={`/escola/${escolaId}/financeiro`}
              className="inline-flex items-center justify-center rounded-xl border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
            >
              Voltar ao Financeiro
            </Link>
          </div>
        </div>
      </section>

      {aVerRepetidos ? <MovimentosRepetidosModal onClose={() => setAVerRepetidos(false)} onRecuperado={fetchTransactions} /> : null}
      {porConfirmar ? (
        <ConfirmarRepetidosModal
          key={porConfirmar.estado}
          movimentos={porConfirmar.movimentos}
          saving={processingUpload}
          onClose={() => setPorConfirmar(null)}
          onConfirm={(novos) => importar(porConfirmar.file, porConfirmar.banco, porConfirmar.conta, { estado: porConfirmar.estado, novos })}
        />
      ) : null}

      {aConciliar ? (
        <ConciliarTransacaoModal
          key={aConciliar.id}
          transacao={{ ...aConciliar, data: safeDate(aConciliar.data) }}
          onClose={() => setAConciliar(null)}
          onConciliada={() => {
            setAConciliar(null);
            success("Transacção conciliada.", "Propina paga.");
            fetchTransactions();
          }}
        />
      ) : null}
    </div>
  );
};

export default ConciliacaoBancaria;
