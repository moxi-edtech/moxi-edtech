"use client";

import React, {
  useEffect, useState, useTransition,
  useCallback, useRef, useMemo,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { isKlasseStudentSearch } from "@/lib/alunos/student-search-mode";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";
import { BalcaoWorkspace } from "@/components/secretaria/BalcaoWorkspace";
import { academicAlunoListHref, type AcademicAlunoListState } from "@/lib/aluno/academic-list-navigation";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { downloadAlunosExport } from "@/lib/services/alunosExportDownload.client";
import {
  Search, UserPlus, Archive, RotateCcw, Trash2,
  X, AlertTriangle, CheckCircle2, Loader2, Users,
  ChevronDown, RefreshCw, Download, FileText,
  FileSpreadsheet, MessageSquare, ArrowUpDown, CheckSquare,
  Square, Minus, DollarSign, AlertCircle,
  ChevronRight, CreditCard, Banknote, Smartphone, Receipt,
  SlidersHorizontal, XCircle, Flame,
} from "lucide-react";

// ═════════════════════════════════════════════════════════════════════════════
// Tipos
// ═════════════════════════════════════════════════════════════════════════════

export type SituacaoFinanceira = "em_dia" | "em_atraso" | "sem_registo";
export type StatusMatricula    = "matriculado" | "sem_matricula" | "pendente";
type MetodoPagamento    = "numerario" | "transferencia" | "multicaixa" | "referencia";

export type Aluno = {
  id:                  string;
  nome:                string | null;
  email:               string | null;
  numero_processo_login:        string | null;
  numero_processo?:    string | null;
  documento_identificacao?: string | null;
  created_at:          string;
  status?:             string | null;
  origem?:             "aluno" | "candidatura" | null;
  turma_nome?:         string | null;
  turma_id?:           string | null;
  turma_codigo?:       string | null;
  turma_ano?:          number | null;
  turma_curso?:        string | null;
  situacao_financeira: SituacaoFinanceira;
  meses_atraso?:       number;
  valor_em_divida?:    number;
  status_matricula:    StatusMatricula;
};

export type Turma = {
  id: string;
  nome: string;
  turma_codigo?: string | null;
  ano_letivo?: number | null;
  curso?: string | null;
  classe_id?: string | null;
  classe_nome?: string | null;
  turno?: string | null;
};

type Filtros = {
  situacao_financeira: SituacaoFinanceira | "";
  turma_id:            string;
  status_matricula:    StatusMatricula | "";
  ano_letivo_id:       string;
  bolsa:               "" | "sim" | "nao";
  documento:           "" | "sem";
  classe_id:           string;
  turno:               "" | "manha" | "tarde" | "noite";
};

type AlunosResponse = {
  ok: boolean;
  items: Aluno[];
  next_cursor?: string | null;
  error?: string;
};

// ═════════════════════════════════════════════════════════════════════════════
// Helpers visuais
// ═════════════════════════════════════════════════════════════════════════════

function formatKz(valor?: number) {
  if (valor === undefined || valor === null) return null;
  return new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 })
    .format(valor);
}

function useDebounce<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function SituacaoFinanceiraChip({ situacao, meses, valor }: {
  situacao: SituacaoFinanceira;
  meses?:   number;
  valor?:   number;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  if (situacao === "em_dia") return (
    <span className="inline-flex items-center gap-1 rounded-full bg-klasse-green/10
      px-2.5 py-1 text-[11px] font-bold text-klasse-green dark:text-klasse-green-300">
      <CheckCircle2 size={10} /> Em dia
    </span>
  );

  if (situacao === "em_atraso") return (
    <div>
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100
        px-2.5 py-1 text-[11px] font-bold text-rose-700">
        <AlertCircle size={10} />
        {meses ? `${meses} ${meses === 1 ? "mês" : "meses"}` : "Em atraso"}
      </span>
      {valor && mounted && (
        <p className="text-[10px] text-rose-500 mt-0.5 font-semibold">{formatKz(valor)}</p>
      )}
    </div>
  );

  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted
      px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
      <Minus size={10} /> Sem registo
    </span>
  );
}

function MatriculaBadge({ status, academicOnly = false }: { status: string | null; academicOnly?: boolean }) {
  const cfg = ({
    ativa: { bg: "bg-klasse-green/10 text-klasse-green", label: "Activa" },
    ativo: { bg: "bg-klasse-green/10 text-klasse-green", label: "Activa" },
    active: { bg: "bg-klasse-green/10 text-klasse-green", label: "Activa" },
    transferido: { bg: "bg-muted text-muted-foreground", label: "Transferida" },
    cancelado: { bg: "bg-muted text-muted-foreground", label: "Cancelada" },
    concluido: { bg: "bg-muted text-muted-foreground", label: "Concluída" },
    matriculado:    { bg: "bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300",  label: "Matriculado" },
    sem_matricula:  { bg: "bg-muted text-muted-foreground",      label: "Sem matrícula" },
    pendente:       { bg: "bg-klasse-gold/10 text-klasse-gold-900 dark:text-klasse-gold-300",  label: "Pendente" },
  } as Record<string, { bg: string; label: string }>)[status ?? ""] ?? { bg: "bg-muted text-muted-foreground", label: academicOnly ? "Por confirmar" : "Sem matrícula" };
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${cfg.bg}`}>
      {cfg.label}
    </span>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Modal de confirmação
// ═════════════════════════════════════════════════════════════════════════════

type ModalConfig = {
  open:    boolean;
  title:   string;
  message: string;
  confirm: string;
  danger?: boolean;
  loading?: boolean;
  action:  () => Promise<void>;
};

function ConfirmModal({ cfg, onConfirm, onCancel }: {
  cfg:       ModalConfig;
  onConfirm: () => void;
  onCancel:  () => void;
}) {
  useEffect(() => {
    if (!cfg.open) return;
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [cfg.open, onCancel]);

  if (!cfg.open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative bg-card rounded-xl shadow-2xl border border-border
        w-full max-w-md p-6 animate-in zoom-in-95 duration-150">
        <div className="flex items-start gap-4">
          <div className={`flex-shrink-0 p-2.5 rounded-xl ${cfg.danger ? "bg-rose-100" : "bg-klasse-gold/10"}`}>
            <AlertTriangle size={20} className={cfg.danger ? "text-rose-600" : "text-klasse-gold-900 dark:text-klasse-gold-300"} />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-base font-bold text-foreground">{cfg.title}</h3>
            <p className="text-sm text-muted-foreground mt-1 leading-relaxed">{cfg.message}</p>
          </div>
          <button onClick={onCancel} className="text-muted-foreground hover:text-muted-foreground">
            <X size={18} />
          </button>
        </div>
        <div className="flex justify-end gap-3 mt-6">
          <button onClick={onCancel} disabled={cfg.loading}
            className="rounded-xl border border-border px-4 py-2 text-sm font-semibold
              text-muted-foreground hover:bg-muted transition-colors disabled:opacity-50">
            Cancelar
          </button>
          <button onClick={onConfirm} disabled={cfg.loading}
            className={`flex items-center gap-2 rounded-xl px-5 py-2 text-sm font-bold text-white
              transition-colors disabled:opacity-50
              ${cfg.danger ? "bg-rose-600 hover:bg-rose-700" : "bg-klasse-green hover:brightness-95"}`}>
            {cfg.loading && <Loader2 size={13} className="animate-spin" />}
            {cfg.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Toast inline
// ═════════════════════════════════════════════════════════════════════════════

function PagamentoDrawer({ aluno, onClose, onSuccess }: {
  aluno:     Aluno | null;
  onClose:   () => void;
  onSuccess: (msg: string) => void;
}) {
  const { error } = useToast();
  const [valor,   setValor]   = useState("");
  const [metodo,  setMetodo]  = useState<MetodoPagamento>("numerario");
  const [ref,     setRef]     = useState("");
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (aluno) {
      setValor(aluno.valor_em_divida ? String(aluno.valor_em_divida) : "");
      setMetodo("numerario");
      setRef("");
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [aluno]);

  useEffect(() => {
    if (!aluno) return;
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [aluno, onClose]);

  const metodos: Array<{ id: MetodoPagamento; label: string; icon: React.ReactNode }> = [
    { id: "numerario",    label: "Numerário",    icon: <Banknote size={14} /> },
    { id: "transferencia",label: "Transferência", icon: <ArrowUpDown size={14} /> },
    { id: "multicaixa",   label: "Multicaixa",   icon: <CreditCard size={14} /> },
    { id: "referencia",   label: "Referência",   icon: <Smartphone size={14} /> },
  ];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aluno || !valor || Number(valor) <= 0) return;
    setLoading(true);
    try {
      const idempotencyKey = `pag-${aluno.id}-${Date.now()}`;
      const res = await fetch(`/api/secretaria/alunos/${aluno.id}/pagamento-rapido`, {
        method:  "POST",
        headers: {
          "Content-Type":    "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          valor:       Number(valor),
          metodo_pagamento: metodo,
          referencia:  ref || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao registar pagamento.");
      onSuccess(`Pagamento registado com sucesso.`);
      onClose();
    } catch (err: any) {
      error("Erro no pagamento", "Não foi possível processar o pagamento no momento. Por favor, tente novamente.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Overlay */}
      {aluno ? (
        <div
          className="fixed inset-0 z-40 bg-black/30 backdrop-blur-sm transition-opacity opacity-100"
          onClick={onClose}
        />
      ) : null}

      {/* Drawer */}
      {aluno ? (
      <div className="fixed right-0 top-0 bottom-0 z-50 w-full max-w-sm bg-card shadow-2xl
        border-l border-border flex flex-col transition-transform duration-300 translate-x-0">

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-klasse-green/10">
              <Receipt size={16} className="text-klasse-green dark:text-klasse-green-300" />
            </div>
            <div>
              <p className="text-sm font-black text-foreground">Registar Pagamento</p>
              <p className="text-xs text-muted-foreground mt-0.5 truncate max-w-[180px]">
                {aluno?.nome ?? "—"}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-muted-foreground transition-colors">
            <X size={18} />
          </button>
        </div>

        {/* Situação actual */}
        {aluno && (
          <div className={`mx-5 mt-5 rounded-xl px-4 py-3
            ${aluno.situacao_financeira === "em_atraso"
              ? "bg-rose-50 border border-rose-200"
              : "bg-muted border border-border"}`}>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5">
              Situação actual
            </p>
            <div className="flex items-center justify-between">
              <SituacaoFinanceiraChip
                situacao={aluno.situacao_financeira}
                meses={aluno.meses_atraso}
                valor={aluno.valor_em_divida}
              />
              {aluno.valor_em_divida && (
                <span className="text-sm font-black text-rose-700">
                  {formatKz(aluno.valor_em_divida)}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Formulário */}
        <form onSubmit={submit} className="flex-1 overflow-y-auto px-5 py-5 space-y-5">

          {/* Valor */}
          <div>
            <label className="block text-xs font-bold text-muted-foreground mb-2">
              Valor a registar (Kz) <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-muted-foreground">
                Kz
              </span>
              <input
                ref={inputRef}
                type="number"
                min="1"
                step="1"
                required
                value={valor}
                onChange={e => setValor(e.target.value)}
                className="w-full pl-10 pr-4 py-3 rounded-xl border border-border
                  text-base font-bold focus:outline-none focus:ring-2
                  focus:ring-klasse-gold/20 focus:border-klasse-gold"
                placeholder="0"
              />
            </div>
          </div>

          {/* Método */}
          <div>
            <label className="block text-xs font-bold text-muted-foreground mb-2">
              Método de pagamento
            </label>
            <div className="grid grid-cols-2 gap-2">
              {metodos.map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMetodo(m.id)}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2.5
                    text-sm font-semibold transition-all
                    ${metodo === m.id
                      ? "border-klasse-green bg-klasse-green/5 text-klasse-green dark:text-klasse-green-300"
                      : "border-border text-muted-foreground hover:border-ring"}`}
                >
                  {m.icon} {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Referência (opcional) */}
          <div>
            <label className="block text-xs font-bold text-muted-foreground mb-2">
              Referência / Nº comprovativo <span className="text-muted-foreground font-normal">(opcional)</span>
            </label>
            <input
              type="text"
              value={ref}
              onChange={e => setRef(e.target.value)}
              className="w-full rounded-xl border border-border px-3 py-2.5 text-sm
                focus:outline-none focus:ring-2 focus:ring-klasse-gold/20 focus:border-klasse-gold"
              placeholder="Ex: TRF-2026-00123"
            />
          </div>
        </form>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-border space-y-2">
          <button
            onClick={submit as any}
            disabled={loading || !valor || Number(valor) <= 0}
            className="w-full flex items-center justify-center gap-2 rounded-xl
              bg-klasse-green py-3 text-sm font-bold text-white
              hover:brightness-95 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading
              ? <><Loader2 size={14} className="animate-spin" /> A registar…</>
              : <><Receipt size={14} /> Registar pagamento</>
            }
          </button>
          <button
            onClick={onClose}
            className="w-full rounded-xl border border-border py-2.5 text-sm
              font-semibold text-muted-foreground hover:bg-muted transition-colors"
          >
            Cancelar
          </button>
        </div>
      </div>
      ) : null}
    </>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Barra contextual de selecção múltipla
// ═════════════════════════════════════════════════════════════════════════════

function SelectionBar({ selected, total, onClear, onArchive, onMessage, onExportSelection }: {
  selected:          Set<string>;
  total:             number;
  onClear:           () => void;
  onArchive:         () => void;
  onMessage:         () => void;
  onExportSelection: () => void;
}) {
  const count = selected.size;
  if (count === 0) return null;

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-30
      flex items-center gap-3 rounded-xl bg-klasse-dark px-5 py-3.5
      shadow-2xl shadow-black/30 animate-in slide-in-from-bottom-3 duration-200 border border-border">

      <div className="flex items-center gap-2.5">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-klasse-gold text-xs font-black text-klasse-gold-900">
          {count}
        </div>
        <span className="text-sm font-semibold text-white">
          {count === 1 ? "aluno seleccionado" : "alunos seleccionados"}
        </span>
        <span className="text-white/75 text-xs">de {total}</span>
      </div>

      <div className="h-4 w-px bg-muted-foreground/30 mx-1" />

      <div className="flex items-center gap-2">
        <button
          onClick={onExportSelection}
          className="flex items-center gap-1.5 rounded-xl border border-border
            px-3 py-1.5 text-xs font-semibold text-white/80 hover:border-klasse-gold/60
            hover:text-white transition-colors"
        >
          <Download size={12} /> Exportar
        </button>
        <button
          onClick={onMessage}
          className="flex items-center gap-1.5 rounded-xl border border-border
            px-3 py-1.5 text-xs font-semibold text-white/80 hover:border-klasse-gold/60
            hover:text-white transition-colors"
        >
          <MessageSquare size={12} /> Comunicado
        </button>
        <button
          onClick={onArchive}
          className="flex items-center gap-1.5 rounded-xl border border-border
            px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:border-amber-500
            hover:text-amber-400 transition-colors"
        >
          <Archive size={12} /> Arquivar
        </button>
      </div>

      <div className="h-4 w-px bg-muted-foreground/30 mx-1" />

      <button
        onClick={onClear}
        className="text-white/75 hover:text-white transition-colors"
        title="Limpar selecção"
      >
        <X size={16} />
      </button>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Painel de filtros
// ═════════════════════════════════════════════════════════════════════════════

const FILTROS_VAZIOS: Filtros = {
  situacao_financeira: "",
  turma_id:            "",
  status_matricula:    "",
  ano_letivo_id:       "",
  bolsa:               "",
  documento:           "",
  classe_id:           "",
  turno:               "",
};

function FiltrosPanel({ filtros, turmas, onChange, onClose, activeCount, academicOnly = false }: {
  filtros:     Filtros;
  turmas:      Turma[];
  onChange:    (f: Filtros) => void;
  onClose:     () => void;
  activeCount: number;
  academicOnly?: boolean;
}) {
  const [local, setLocal] = useState(filtros);
  const classes = Array.from(new Map(turmas.filter(t => t.classe_id).map(t => [t.classe_id!, t.classe_nome || "Classe"] as const)), ([id, nome]) => ({id, nome}));
  const turnoNormalizado = (value?: string | null) => {
    const t = (value ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (t === "m" || t.startsWith("manha")) return "manha";
    if (t === "t" || t.startsWith("tarde")) return "tarde";
    if (t === "n" || t.startsWith("noite")) return "noite";
    return "";
  };

  const apply = () => { onChange(local); onClose(); };
  const reset = () => { setLocal(FILTROS_VAZIOS); onChange(FILTROS_VAZIOS); onClose(); };

  return (
    <div role="region" aria-label="Filtros de alunos" className="fixed inset-x-4 top-20 z-20 max-h-[calc(100dvh-6rem)] overflow-y-auto sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 sm:max-w-[calc(100vw-2rem)] rounded-xl bg-card
      border border-border shadow-xl animate-in slide-in-from-top-2 duration-150">

      <div className="flex items-center justify-between px-5 py-4 border-b border-border">
        <p className="text-sm font-bold text-foreground">Filtros</p>
        <button aria-label="Fechar filtros" onClick={onClose} className="inline-flex min-h-11 min-w-11 items-center justify-center text-muted-foreground hover:text-muted-foreground">
          <X size={16} />
        </button>
      </div>

      <div className="px-5 py-4 space-y-4">

        {!academicOnly && <>
        {/* Situação financeira */}
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
            Situação financeira
          </label>
          <div className="space-y-1.5">
            {[
              { value: "",           label: "Todas" },
              { value: "em_dia",     label: "✅ Em dia" },
              { value: "em_atraso",  label: "🔴 Em atraso" },
              { value: "sem_registo",label: "— Sem registo" },
            ].map(opt => (
              <label key={opt.value} className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="radio"
                  name="situacao"
                  value={opt.value}
                  checked={local.situacao_financeira === opt.value}
                  onChange={() => setLocal(f => ({ ...f, situacao_financeira: opt.value as any }))}
                  className="accent-klasse-green"
                />
                <span className="text-sm text-foreground">{opt.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="filtro-documento" className="mb-2 block text-xs font-semibold text-muted-foreground">Documento de identificação</label>
          <select id="filtro-documento" value={local.documento} onChange={e => setLocal(f => ({...f, documento:e.target.value as Filtros["documento"]}))} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20">
            <option value="">Todos</option><option value="sem">Sem documento</option>
          </select>
        </div>
        <div>
          <label htmlFor="filtro-bolsa" className="mb-2 block text-xs font-semibold text-muted-foreground">Bolsa</label>
          <select id="filtro-bolsa" value={local.bolsa} onChange={e => setLocal(f => ({...f, bolsa:e.target.value as Filtros["bolsa"]}))} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20">
            <option value="">Todos</option><option value="sim">Bolseiros</option><option value="nao">Não bolseiros</option>
          </select>
        </div>
        </>}
        <div>
          <label htmlFor="filtro-classe" className="mb-2 block text-xs font-semibold text-muted-foreground">Classe</label>
          <select id="filtro-classe" value={local.classe_id} onChange={e => setLocal(f => ({...f, classe_id:e.target.value, turma_id:""}))} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20">
            <option value="">Todas as classes</option>{classes.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="filtro-turno" className="mb-2 block text-xs font-semibold text-muted-foreground">Turno</label>
          <select id="filtro-turno" value={local.turno} onChange={e => setLocal(f => ({...f, turno:e.target.value as Filtros["turno"], turma_id:""}))} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20">
            <option value="">Todos os turnos</option><option value="manha">Manhã</option><option value="tarde">Tarde</option><option value="noite">Noite</option>
          </select>
        </div>
        {/* Turma */}
        <div>
          <label htmlFor="filtro-turma" className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
            Turma
          </label>
          <select
            id="filtro-turma"
            value={local.turma_id}
            onChange={e => setLocal(f => ({ ...f, turma_id: e.target.value }))}
            className="w-full rounded-xl border border-border px-3 py-2 text-sm
              focus:outline-none focus:ring-2 focus:ring-klasse-gold/20"
          >
            <option value="">Todas as turmas</option>
            {turmas.filter(t => (!local.classe_id || t.classe_id === local.classe_id) && (!local.turno || turnoNormalizado(t.turno) === local.turno)).map(t => (
              <option key={t.id} value={t.id}>
                {t.turma_codigo || t.nome}
              </option>
            ))}
          </select>
        </div>

        {/* Status matrícula */}
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
            Estado de matrícula
          </label>
          <div className="space-y-1.5">
            {(academicOnly ? [
              { value: "", label: "Todos" },
              { value: "ativa", label: "Activa" },
              { value: "pendente", label: "Pendente" },
              { value: "transferido", label: "Transferida" },
              { value: "cancelado", label: "Cancelada" },
              { value: "concluido", label: "Concluída" },
            ] : [
              { value: "",              label: "Todos" },
              { value: "matriculado",   label: "Matriculado" },
              { value: "sem_matricula", label: "Sem matrícula" },
              { value: "pendente",      label: "Pendente" },
            ]).map(opt => (
              <label key={opt.value} className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="radio"
                  name="matricula"
                  value={opt.value}
                  checked={local.status_matricula === opt.value}
                  onChange={() => setLocal(f => ({ ...f, status_matricula: opt.value as any }))}
                  className="accent-klasse-green"
                />
                <span className="text-sm text-foreground">{opt.label}</span>
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 px-5 py-4 border-t border-border">
        <button
          onClick={reset}
          className="flex-1 rounded-xl border border-border py-2 text-sm
            font-semibold text-muted-foreground hover:bg-muted transition-colors"
        >
          Limpar
        </button>
        <button
          onClick={apply}
          className="flex-1 rounded-xl bg-klasse-green py-2 text-sm
            font-bold text-white hover:brightness-95 transition-colors"
        >
          Aplicar
        </button>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Dropdown de exportação
// ═════════════════════════════════════════════════════════════════════════════

function ExportDropdown({ onExport, onClose, hasFilters }: {
  onExport:   (tipo: "excel" | "pdf") => void;
  onClose:    () => void;
  hasFilters: boolean;
}) {
  useEffect(() => {
    const h = (e: MouseEvent) => onClose();
    setTimeout(() => window.addEventListener("click", h), 0);
    return () => window.removeEventListener("click", h);
  }, [onClose]);

  return (
    <div className="absolute right-0 top-full mt-2 z-20 w-64 rounded-xl bg-card
      border border-border shadow-xl animate-in slide-in-from-top-2 duration-150 overflow-hidden">

      <div className="px-4 py-3 border-b border-border">
        <p className="text-xs font-bold text-foreground">Exportar lista</p>
        {hasFilters && (
          <p className="text-[10px] text-muted-foreground mt-0.5">Aplica os filtros activos</p>
        )}
      </div>

      <button
        onClick={() => onExport("excel")}
        className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-muted transition-colors text-left"
      >
        <div className="p-2 rounded-lg bg-green-50">
          <FileSpreadsheet size={14} className="text-green-700" />
        </div>
        <div>
          <p className="text-sm font-semibold text-foreground">Excel (.xlsx)</p>
          <p className="text-[10px] text-muted-foreground">Com dados financeiros e turma</p>
        </div>
      </button>

      <button
        onClick={() => onExport("pdf")}
        className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-muted transition-colors text-left border-t border-border"
      >
        <div className="p-2 rounded-lg bg-rose-50">
          <FileText size={14} className="text-rose-700" />
        </div>
        <div>
          <p className="text-sm font-semibold text-foreground">PDF oficial</p>
          <p className="text-[10px] text-muted-foreground">Nome, número, turma, ano lectivo</p>
        </div>
      </button>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Skeleton de linha
// ═════════════════════════════════════════════════════════════════════════════

function RowSkeleton() {
  return (
    <tr className="animate-pulse">
      <td className="px-4 py-4"><div className="h-4 w-4 rounded bg-muted" /></td>
      {[50, 160, 100, 90, 80, 60].map((w, i) => (
        <td key={i} className="px-4 py-4">
          <div className="h-4 rounded-lg bg-muted" style={{ width: w }} />
        </td>
      ))}
    </tr>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Componente Client Principal
// ═════════════════════════════════════════════════════════════════════════════

export default function AlunosListClient({ 
  escolaId, 
  initialAlunos = [],
  initialTurmas = [],
  initialAno = null,
  initialCursor = null,
  academicOnly = false,
  academicUserScope,
  staffUserScope,
  academicState,
  fixedAcademicRoster,
  academicYears = [],
  academicFilterError = false,
  embedded = false,
}: { 
  escolaId: string;
  initialAlunos?: Aluno[];
  initialTurmas?: Turma[];
  initialAno?: number | null;
  initialCursor?: string | null;
  academicOnly?: boolean;
  academicUserScope?: string;
  staffUserScope?: string;
  academicState?: AcademicAlunoListState;
  /** Fixed class/academic-year context for the shared academic directory. */
  fixedAcademicRoster?: { turmaId: string; yearId: string };
  academicYears?: { id: string; ano: number }[];
  academicFilterError?: boolean;
  embedded?: boolean;
}) {
  const rosterTurmaId = academicOnly ? fixedAcademicRoster?.turmaId : undefined;
  const rosterYearId = academicOnly ? fixedAcademicRoster?.yearId : undefined;
  const [staffStudent,setStaffStudent]=useState<{id:string;label:string}|null>(null);
  const [academicStudent,setAcademicStudent]=useState<{id:string;label:string}|null>(null);
  const pathname = usePathname();
  const router = useRouter();
  const { escolaSlug } = useEscolaId();
  const { success, error } = useToast();
  const escolaParam = escolaSlug || escolaId;
  const isSecretariaContext = pathname?.includes("/secretaria/") ?? false;
  const isOperacoesContext = pathname?.includes("/operacoes/") ?? false;

  // ── Estado principal ────────────────────────────────────────────────────────
  const [tab,          setTab]          = useState<"ativos" | "arquivados">("ativos");
  const [q,            setQ]            = useState(academicState?.q ?? "");
  const debouncedQ                       = useDebounce(q, 300);
  const klasseSearch = isKlasseStudentSearch(q);
  const [resultKlasseSearch, setResultKlasseSearch] = useState(klasseSearch);
  const [alunos,       setAlunos]       = useState<Aluno[]>(initialAlunos);
  const [turmas,       setTurmas]       = useState<Turma[]>(initialTurmas);
  const [nextCursor,   setNextCursor]   = useState<string | null>(initialCursor);
  const [loading,      setLoading]      = useState(initialAlunos.length === 0);
  const changingSearchMode = klasseSearch !== resultKlasseSearch;

  function handleStudentQueryChange(next: string) {
    if (isKlasseStudentSearch(next) !== klasseSearch) {
      setSelected(new Set());
      setNextCursor(null);
      setNextOffset(null);
      setShowExport(false);
    }
    setQ(next);
  }
  const [loadingMore,  setLoadingMore]  = useState(false);
  const [creating,     startCreate]     = useTransition();
  const [showForm,     setShowForm]     = useState(false);
  const [invite,       setInvite]       = useState({ nome: "", email: "" });

  // ── Filtros ─────────────────────────────────────────────────────────────────
  const [filtros,      setFiltros]      = useState<Filtros>(() => ({ ...FILTROS_VAZIOS,
    ...(academicOnly && academicState ? { turma_id: academicState.turmaId, classe_id: academicState.classeId,
      turno: academicState.turno, status_matricula: academicState.statusMatricula as StatusMatricula,
      ano_letivo_id: academicState.yearId } : {}) }));
  const [showFiltros,  setShowFiltros]  = useState(false);
  const [orderBy,      setOrderBy]      = useState<"" | "nome_asc">(academicState?.orderBy ?? (rosterTurmaId ? "nome_asc" : ""));
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const academicHref = (studentId?: string, override: Partial<AcademicAlunoListState> = {}) => academicAlunoListHref(escolaId, {
    q, orderBy, turmaId: filtros.turma_id, classeId: filtros.classe_id, turno: filtros.turno,
    statusMatricula: filtros.status_matricula, yearId: filtros.ano_letivo_id, ...override,
    ...(rosterTurmaId && rosterYearId ? { turmaId: rosterTurmaId, yearId: rosterYearId, statusMatricula: "ativo" } : {}),
  }, studentId);

  // ── Exportação ──────────────────────────────────────────────────────────────
  const [showExport,   setShowExport]   = useState(false);
  const [exporting,    setExporting]    = useState(false);

  // ── Selecção múltipla ───────────────────────────────────────────────────────
  const [selected,     setSelected]     = useState<Set<string>>(new Set());

  // ── Drawer de pagamento ─────────────────────────────────────────────────────
  const [drawerAluno,  setDrawerAluno]  = useState<Aluno | null>(null);

  // ── Modal de confirmação ────────────────────────────────────────────────────
  const [modal, setModal] = useState<ModalConfig>({
    open: false, title: "", message: "", confirm: "", action: async () => {},
  });

  // ── Modal de prioridade com nota ────────────────────────────────────────────
  const [priorityModal, setPriorityModal] = useState<{ open: boolean, aluno: Aluno | null, note: string }>({
    open: false, aluno: null, note: ""
  });

  const handleSetPriority = async () => {
    if (academicOnly || !priorityModal.aluno) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/secretaria/prioridade`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity: 'alunos',
          entity_id: priorityModal.aluno.id,
          escolaId: escolaId,
          reason: priorityModal.note || 'Prioridade definida pelo Admin'
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao definir prioridade.");
      success("Prioridade solicitada", `A secretaria verá ${priorityModal.aluno.nome} com destaque.`);
      setPriorityModal({ open: false, aluno: null, note: "" });
    } catch (e: any) {
      error("Erro", e.message);
    } finally {
      setLoading(false);
    }
  };

  const filtrosActivos = useMemo(() =>
    Object.values(filtros).filter(Boolean).length, [filtros]);

  // ── Fetch ───────────────────────────────────────────────────────────────────

  const fetchAlunos = useCallback(async (opts?: { cursor?: string | null; offset?: number; append?: boolean }) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setListError(null);
    setLoadingMore(Boolean(opts?.append));
    setLoading(!opts?.append);
    try {
      const url = new URL(`/api/escolas/${escolaId}/admin/alunos`, window.location.origin);
      url.searchParams.set("status", tab === "ativos" ? "active" : "archived");
      if (debouncedQ.trim())               url.searchParams.set("q", debouncedQ.trim());
      if (!academicOnly && filtros.situacao_financeira) url.searchParams.set("situacao_financeira", filtros.situacao_financeira);
      if (filtros.turma_id)                url.searchParams.set("turma_id", filtros.turma_id);
      if (filtros.classe_id) url.searchParams.set("classe_id", filtros.classe_id);
      if (filtros.turno) url.searchParams.set("turno", filtros.turno);
      if (!academicOnly && filtros.bolsa) url.searchParams.set("bolsa", filtros.bolsa);
      if (!academicOnly && filtros.documento) url.searchParams.set("documento", filtros.documento);
      if (academicOnly && filtros.ano_letivo_id) url.searchParams.set("ano_letivo_id", filtros.ano_letivo_id);
      if (filtros.status_matricula)        url.searchParams.set("status_matricula", filtros.status_matricula);
      if (rosterTurmaId && rosterYearId) {
        url.searchParams.set("turma_id", rosterTurmaId);
        url.searchParams.set("ano_letivo_id", rosterYearId);
        url.searchParams.set("status_matricula", "ativo");
      }
      if (orderBy)                         url.searchParams.set("order_by", orderBy);
      url.searchParams.set("limit", "30");
      if (opts?.cursor)                    url.searchParams.set("cursor", opts.cursor);
      if (opts?.offset != null) url.searchParams.set("offset", String(opts.offset));

      const res  = await fetch(url.toString(), { cache: "no-store", signal: controller.signal });
      const json = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok || !json.ok || !Array.isArray(json.items)) throw new Error(json.error || "Erro ao listar alunos.");

      opts?.append
        ? setAlunos(prev => [...prev, ...(json.items ?? [])])
        : setAlunos(json.items ?? []);
      setNextCursor(json.next_cursor ?? null);
      setNextOffset(Number.isSafeInteger(json.page?.nextOffset) && json.page.nextOffset > (opts?.offset ?? 0) ? json.page.nextOffset : null);
    } catch (e: any) {
      if (controller.signal.aborted) return;
      setListError(e.message || "Não foi possível consultar os alunos.");
      error("Erro ao listar alunos", e.message);
      if (!opts?.append) setAlunos([]);
    } finally {
      if (!controller.signal.aborted) {
        setResultKlasseSearch(isKlasseStudentSearch(debouncedQ));
        setLoadingMore(false);
        setLoading(false);
      }
    }
  }, [academicOnly, debouncedQ, escolaId, filtros, orderBy, tab, rosterTurmaId, rosterYearId]);

  const initialRender = useRef(true);
  useEffect(() => {
    const hydrate = initialRender.current && initialAlunos.length > 0;
    initialRender.current = false;
    if (!hydrate) {
      setNextCursor(null);
      setNextOffset(null);
      setSelected(new Set());
      void fetchAlunos();
    }
    return () => requestRef.current?.abort();
  }, [fetchAlunos]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (academicOnly || initialTurmas.length > 0) return;
    fetch(`/api/escolas/${escolaId}/admin/turmas?limit=200${initialAno ? `&ano=${initialAno}` : ""}`)
      .then(r => r.json())
      .then(j => setTurmas(j.items ?? []))
      .catch(() => {});
  }, [academicOnly, escolaId, initialAno, initialTurmas.length]);

  // ── Selecção ────────────────────────────────────────────────────────────────

  const allSelected = alunos.length > 0 && alunos.every(a => selected.has(a.id));
  const someSelected = !allSelected && alunos.some(a => selected.has(a.id));

  const toggleAll = () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(alunos.map(a => a.id)));
    }
  };

  const toggleOne = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  // ── Acções sobre alunos ─────────────────────────────────────────────────────

  const openModal = (config: Omit<ModalConfig, "open" | "loading">) =>
    setModal({ ...config, open: true, loading: false });

  const runModal = async () => {
    setModal(m => ({ ...m, loading: true }));
    try {
      await modal.action();
      setModal(m => ({ ...m, open: false }));
      fetchAlunos();
    } catch (e: any) {
      error("Erro", e.message);
      setModal(m => ({ ...m, open: false }));
    }
  };

  const archiveOne = (aluno: Aluno) => openModal({
    title:   "Arquivar aluno",
    message: `"${aluno.nome}" ficará arquivado e não poderá aceder ao sistema. Podes restaurar mais tarde.`,
    confirm: "Arquivar",
    action:  async () => {
      const res  = await fetch(`/api/secretaria/alunos/${aluno.id}/delete`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Arquivado via Admin" }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao arquivar.");
      success("Aluno arquivado", `${aluno.nome} arquivado.`);
      setSelected(s => { const n = new Set(s); n.delete(aluno.id); return n; });
    },
  });

  const archiveSelected = () => openModal({
    title:   `Arquivar ${selected.size} alunos`,
    message: `Os ${selected.size} alunos seleccionados ficarão arquivados. Podes restaurá-los mais tarde.`,
    confirm: "Arquivar todos",
    action:  async () => {
      await Promise.all(
        [...selected].map(id =>
          fetch(`/api/secretaria/alunos/${id}/delete`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason: "Arquivado em lote" }),
          })
        )
      );
      success("Alunos arquivados", `${selected.size} alunos arquivados.`);
      setSelected(new Set());
    },
  });

  const restoreOne = (aluno: Aluno) => openModal({
    title:   "Restaurar aluno",
    message: `"${aluno.nome}" voltará a ter acesso ao sistema.`,
    confirm: "Restaurar",
    action:  async () => {
      const res  = await fetch(`/api/secretaria/alunos/${aluno.id}/restore`, { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao restaurar.");
      success("Aluno restaurado", `${aluno.nome} restaurado.`);
    },
  });

  const hardDelete = (aluno: Aluno) => openModal({
    title:   "Eliminar permanentemente",
    message: `Esta acção é irreversível. Todos os dados de "${aluno.nome}" serão apagados definitivamente.`,
    confirm: "Eliminar permanentemente",
    danger:  true,
    action:  async () => {
      const res  = await fetch(`/api/secretaria/alunos/${aluno.id}/hard-delete`, { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao eliminar.");
      success("Aluno eliminado", "Aluno eliminado.");
    },
  });

  // ── Exportação ──────────────────────────────────────────────────────────────

  const handleExport = async (tipo: "excel" | "pdf") => {
    if (q !== debouncedQ || changingSearchMode) return;
    setShowExport(false);
    setExporting(true);
    try {
      const url = new URL(`/api/escolas/${escolaId}/admin/alunos/exportar`, window.location.origin);
      url.searchParams.set("tipo", tipo);
      url.searchParams.set("all", "1");
      url.searchParams.set("status", tab === "ativos" ? "active" : "archived");
      if (debouncedQ.trim())           url.searchParams.set("q", debouncedQ.trim());
      if (filtros.situacao_financeira) url.searchParams.set("situacao_financeira", filtros.situacao_financeira);
      if (filtros.turma_id)            url.searchParams.set("turma_id", filtros.turma_id);
      if (filtros.classe_id) url.searchParams.set("classe_id", filtros.classe_id);
      if (filtros.turno) url.searchParams.set("turno", filtros.turno);
      if (filtros.bolsa) url.searchParams.set("bolsa", filtros.bolsa);
      if (filtros.documento) url.searchParams.set("documento", filtros.documento);
      if (filtros.status_matricula)    url.searchParams.set("status_matricula", filtros.status_matricula);

      await downloadAlunosExport(url.toString(), tipo, `alunos-${tab}-${Date.now()}.${tipo === "excel" ? "xlsx" : "pdf"}`);
      success("Exportação concluída", `Lista exportada em ${tipo === "excel" ? "Excel" : "PDF"}.`);
    } catch (e: any) {
      error("Erro na exportação", e.message);
    } finally {
      setExporting(false);
    }
  };

  const handleExportSelection = async () => {
    setExporting(true);
    try {
      await downloadAlunosExport(`/api/escolas/${escolaId}/admin/alunos/exportar`, "excel", `alunos-seleccionados-${Date.now()}.xlsx`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selected], tipo: "excel" }),
      });
      success("Exportação concluída", `${selected.size} alunos exportados.`);
    } catch (e: any) {
      error("Erro na exportação", e.message);
    } finally {
      setExporting(false);
    }
  };

  // ── Convidar aluno ──────────────────────────────────────────────────────────

  const submitInvite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!invite.nome.trim() || !invite.email.trim()) {
      error("Dados inválidos", "Preenche o nome e o e-mail.");
      return;
    }
    startCreate(async () => {
      try {
        const res  = await fetch(`/api/escolas/${escolaId}/usuarios/invite`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nome: invite.nome.trim(), email: invite.email.trim(), papel: "aluno" }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao criar aluno.");
        setInvite({ nome: "", email: "" });
        setShowForm(false);
        if (tab !== "ativos") setTab("ativos");
        success("Aluno adicionado", `${invite.nome} adicionado com sucesso.`);
        fetchAlunos();
      } catch (e: any) {
        error("Erro ao adicionar aluno", e.message);
      }
    });
  };

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <>
      {academicOnly && academicUserScope && academicStudent && <BalcaoWorkspace open academicOnly userScope={academicUserScope} escolaId={escolaId}
        aluno={academicStudent} academicYearId={rosterYearId||filtros.ano_letivo_id||undefined} onClose={()=>setAcademicStudent(null)} onSuccess={()=>{void fetchAlunos();}}/>}
      {!academicOnly && isSecretariaContext && staffUserScope && staffStudent && <BalcaoWorkspace open
        key={staffUserScope+":"+escolaId+":"+staffStudent.id} userScope={staffUserScope} escolaId={escolaId}
        aluno={staffStudent} actionId="profile" onClose={()=>setStaffStudent(null)} onSuccess={()=>{void fetchAlunos();}}/>}
      {!academicOnly && <ConfirmModal cfg={modal} onConfirm={runModal}
        onCancel={() => setModal(m => ({ ...m, open: false }))} />}

      {!academicOnly && priorityModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setPriorityModal({ open: false, aluno: null, note: "" })} />
          <div className="relative bg-card rounded-xl shadow-2xl border border-border w-full max-w-md p-6 animate-in zoom-in-95 duration-150">
            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 p-2.5 rounded-xl bg-rose-100">
                <Flame size={20} className="text-rose-600" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-bold text-foreground">Definir Prioridade</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Marcar <span className="font-bold text-foreground">{priorityModal.aluno?.nome}</span> como prioridade para a secretaria?
                </p>
              </div>
            </div>
            
            <div className="mt-5">
               <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
                 Nota / Instrução para a Secretaria
               </label>
               <textarea 
                value={priorityModal.note}
                onChange={e => setPriorityModal(p => ({ ...p, note: e.target.value }))}
                placeholder="Ex: Aluno precisa deste BI para o exame. Ou: Pai prometeu pagar amanhã."
                className="w-full bg-muted border border-border rounded-xl px-4 py-3 text-sm font-semibold text-foreground outline-none focus:ring-4 focus:ring-rose-500/10 focus:border-rose-500 transition-all min-h-[100px]"
               />
            </div>

            <div className="flex justify-end gap-3 mt-6">
              <button 
                onClick={() => setPriorityModal({ open: false, aluno: null, note: "" })}
                className="rounded-xl border border-border px-4 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted transition-colors"
              >
                Cancelar
              </button>
              <button 
                onClick={handleSetPriority}
                className="flex items-center gap-2 rounded-xl bg-rose-600 px-5 py-2 text-sm font-bold text-white hover:bg-rose-700 transition-colors"
              >
                Marcar Prioridade
              </button>
            </div>
          </div>
        </div>
      )}

      {!academicOnly && <PagamentoDrawer
        aluno={drawerAluno}
        onClose={() => setDrawerAluno(null)}
        onSuccess={msg => { success("Sucesso", msg); fetchAlunos(); }}
      />}

      {!academicOnly && <SelectionBar
        selected={selected}
        total={alunos.length}
        onClear={() => setSelected(new Set())}
        onArchive={archiveSelected}
        onMessage={() => error("Em breve", "Comunicados — em breve.")}
        onExportSelection={handleExportSelection}
      />}

      <div className={embedded ? "min-w-0 space-y-5" : "w-full max-w-6xl mx-auto px-6 py-8 space-y-5"}>

        {/* ── Header ─────────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-black text-foreground tracking-tight">
              {academicOnly ? "Alunos" : "Gestão de Alunos"}
            </h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {rosterTurmaId ? "Alunos matriculados nesta turma" : tab === "ativos" ? "Alunos activos na escola" : "Alunos arquivados"}
              {filtrosActivos > 0 && (
                <span className="ml-2 inline-flex items-center gap-1 rounded-full
                  bg-klasse-gold/10 px-2 py-0.5 text-[10px] font-bold text-klasse-gold-900 dark:text-klasse-gold-300">
                  {filtrosActivos} filtro{filtrosActivos !== 1 ? "s" : ""} activo{filtrosActivos !== 1 ? "s" : ""}
                </span>
              )}
            </p>
          </div>

          {!academicOnly && <div className="flex items-center gap-2 flex-shrink-0">
            <button
              onClick={() => { setTab(t => t === "ativos" ? "arquivados" : "ativos"); setQ(""); setFiltros(FILTROS_VAZIOS); }}
              className="flex items-center gap-2 rounded-xl border border-border bg-card
                px-4 py-2.5 text-sm font-semibold text-muted-foreground hover:border-ring
                hover:bg-muted transition-all shadow-sm"
            >
              {tab === "ativos" ? <><Archive size={14} /> Arquivados</> : <><Users size={14} /> Activos</>}
            </button>

            {tab === "ativos" && (
              <button
                onClick={() => setShowForm(f => !f)}
                className="flex items-center gap-2 rounded-xl bg-klasse-green px-4 py-2.5
                  text-sm font-bold text-white hover:brightness-95 transition-colors shadow-sm"
              >
                <UserPlus size={14} /> Adicionar aluno
              </button>
            )}
          </div>}
        </div>

        {/* ── Formulário colapsável ──────────────────────────────────────── */}
        {!academicOnly && showForm && tab === "ativos" && (
          <form onSubmit={submitInvite}
            className="rounded-xl border border-klasse-green/20 bg-klasse-green/5 p-5
              animate-in slide-in-from-top-2 duration-150">
            <div className="flex items-center justify-between mb-4">
              <p className="text-sm font-bold text-klasse-green dark:text-klasse-green-300">Novo aluno</p>
              <button type="button" onClick={() => setShowForm(false)} className="text-muted-foreground hover:text-muted-foreground">
                <X size={16} />
              </button>
            </div>
            <div className="flex items-end gap-3">
              <div className="flex-1">
                <label className="block text-xs font-bold text-muted-foreground mb-1.5">Nome completo</label>
                <input
                  autoFocus
                  className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm
                    focus:outline-none focus:ring-2 focus:ring-klasse-gold/20 focus:border-klasse-gold"
                  placeholder="Ex: João Baptista"
                  value={invite.nome}
                  onChange={e => setInvite(v => ({ ...v, nome: e.target.value }))}
                />
              </div>
              <div className="flex-1">
                <label className="block text-xs font-bold text-muted-foreground mb-1.5">E-mail</label>
                <input
                  type="email"
                  className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm
                    focus:outline-none focus:ring-2 focus:ring-klasse-gold/20 focus:border-klasse-gold"
                  placeholder="Ex: joao@escola.ao"
                  value={invite.email}
                  onChange={e => setInvite(v => ({ ...v, email: e.target.value }))}
                />
              </div>
              <button type="submit" disabled={creating}
                className="flex items-center gap-2 rounded-xl bg-klasse-green px-5 py-2.5
                  text-sm font-bold text-white hover:brightness-95 transition-colors
                  disabled:opacity-50 flex-shrink-0">
                {creating
                  ? <><Loader2 size={13} className="animate-spin" /> A criar…</>
                  : <><UserPlus size={13} /> Adicionar</>
                }
              </button>
            </div>
          </form>
        )}

        {/* ── Barra de pesquisa + filtros + exportar ─────────────────────── */}
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={e => { e.preventDefault(); if (q === debouncedQ) { setNextCursor(null); void fetchAlunos(); } }}
            className="flex min-w-0 basis-full items-center gap-2 sm:flex-1 sm:basis-auto">
            <div className="relative flex-1">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                aria-label="Pesquisar alunos"
                placeholder="Nome ou número do aluno…"
                className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-border bg-card
                  text-sm focus:outline-none focus:ring-2 focus:ring-klasse-gold/20
                  focus:border-klasse-gold shadow-sm"
                value={q}
                onChange={e => handleStudentQueryChange(e.target.value)}
              />
              {q && (
                <button type="button"
                  aria-label="Limpar pesquisa"
                  onClick={() => handleStudentQueryChange("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-muted-foreground">
                  <X size={14} />
                </button>
              )}
            </div>
            <button type="submit"
              className="rounded-xl border border-border bg-card px-4 py-2.5 text-sm
                font-semibold text-muted-foreground hover:bg-muted shadow-sm transition-colors">
              Pesquisar
            </button>
          </form>

          <select
            aria-label="Ordenar alunos"
            value={orderBy}
            onChange={e => { setOrderBy(e.target.value as "" | "nome_asc"); setNextCursor(null); }}
            className="rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-semibold text-muted-foreground shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-klasse-gold/20"
          >
            <option value="">Mais recentes</option>
            <option value="nome_asc">Nome A-Z</option>
          </select>

          {/* The roster scope cannot be cleared or changed from the class detail. */}
          {!rosterTurmaId && <div className="relative">
            <button
              onClick={() => setShowFiltros(f => !f)}
              className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm
                font-semibold shadow-sm transition-all
                ${filtrosActivos > 0
                  ? "border-klasse-green bg-klasse-green/5 text-klasse-green dark:text-klasse-green-300"
                  : "border-border bg-card text-muted-foreground hover:bg-muted"}`}
            >
              <SlidersHorizontal size={14} />
              Filtros
              {filtrosActivos > 0 && (
                <span className="flex h-4 w-4 items-center justify-center rounded-full
                  bg-klasse-green text-[9px] font-black text-white">
                  {filtrosActivos}
                </span>
              )}
            </button>
            {showFiltros && (
              <FiltrosPanel
                filtros={filtros}
                turmas={turmas}
                onChange={f => { setFiltros(f); setNextCursor(null); }}
                onClose={() => setShowFiltros(false)}
                activeCount={filtrosActivos}
                academicOnly={academicOnly}
              />
            )}
          </div>}

          {/* Exportar */}
          {!academicOnly && <div className="relative">
            <button
              onClick={() => setShowExport(e => !e)}
              disabled={exporting || q !== debouncedQ || changingSearchMode}
              className="flex items-center gap-2 rounded-xl border border-border bg-card
                px-4 py-2.5 text-sm font-semibold text-muted-foreground hover:bg-muted
                shadow-sm transition-colors disabled:opacity-50"
            >
              {exporting
                ? <Loader2 size={14} className="animate-spin" />
                : <Download size={14} />
              }
              Exportar
            </button>
            {showExport && (
              <ExportDropdown
                onExport={handleExport}
                onClose={() => setShowExport(false)}
                hasFilters={filtrosActivos > 0}
              />
            )}
          </div>}

          <button onClick={() => fetchAlunos()}
            className="rounded-xl border border-border bg-card p-2.5 text-muted-foreground
              hover:bg-muted shadow-sm transition-colors" title="Actualizar">
            <RefreshCw size={15} />
          </button>
        </div>

        {academicOnly && !rosterTurmaId && academicYears.length > 0 && <label className="block max-w-xs text-sm font-medium">Ano lectivo
          <select aria-label="Ano lectivo dos alunos" value={filtros.ano_letivo_id} onChange={e => router.push(academicHref(undefined, { yearId: e.target.value, turmaId: "", classeId: "" }))} className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm">
            <option value="">Ano lectivo activo</option>
            {academicYears.map(y => <option key={y.id} value={y.id}>{y.ano}/{y.ano + 1}</option>)}
          </select>
        </label>}
        {academicOnly && academicFilterError && <p role="status" className="text-sm text-muted-foreground">Algumas opções de filtro estão indisponíveis. Actualize a página para tentar novamente.</p>}
        {listError && <div role="alert" className="rounded-xl border border-border bg-card p-4 text-sm"><p>{listError}</p><button type="button" onClick={() => fetchAlunos()} className="mt-2 font-semibold text-klasse-green underline">Tentar novamente</button></div>}

        {/* ── Chips de filtros activos ───────────────────────────────────── */}
        {!rosterTurmaId && filtrosActivos > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-muted-foreground font-semibold">Filtros:</span>
            {filtros.situacao_financeira && (
              <button onClick={() => setFiltros(f => ({ ...f, situacao_financeira: "" }))}
                className="flex items-center gap-1.5 rounded-full border border-border
                  bg-card px-3 py-1 text-xs font-semibold text-muted-foreground hover:border-rose-300
                  hover:text-rose-600 transition-colors">
                {filtros.situacao_financeira === "em_dia" ? "Em dia"
                  : filtros.situacao_financeira === "em_atraso" ? "Em atraso"
                  : "Sem registo"}
                <X size={10} />
              </button>
            )}
            {filtros.documento && (
              <button onClick={() => setFiltros(f => ({...f, documento:""}))} className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-foreground">Sem documento <X size={11}/></button>
            )}
            {filtros.bolsa && (
              <button onClick={() => setFiltros(f => ({...f, bolsa:""}))} className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-foreground">{filtros.bolsa === "sim" ? "Bolseiros" : "Não bolseiros"} <X size={11}/></button>
            )}
            {filtros.classe_id && (
              <button onClick={() => setFiltros(f => ({...f, classe_id:"", turma_id:""}))} className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-foreground">{turmas.find(t => t.classe_id === filtros.classe_id)?.classe_nome || "Classe"} <X size={11}/></button>
            )}
            {filtros.turno && (
              <button onClick={() => setFiltros(f => ({...f, turno:"", turma_id:""}))} className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-foreground">{filtros.turno === "manha" ? "Manhã" : filtros.turno === "tarde" ? "Tarde" : "Noite"} <X size={11}/></button>
            )}
            {filtros.turma_id && (
              <button onClick={() => setFiltros(f => ({ ...f, turma_id: "" }))}
                className="flex items-center gap-1.5 rounded-full border border-border
                  bg-card px-3 py-1 text-xs font-semibold text-muted-foreground hover:border-rose-300
                  hover:text-rose-600 transition-colors">
                {turmas.find(t => t.id === filtros.turma_id)?.turma_codigo
                  || turmas.find(t => t.id === filtros.turma_id)?.nome
                  || "Turma"}
                <X size={10} />
              </button>
            )}
            {filtros.status_matricula && (
              <button onClick={() => setFiltros(f => ({ ...f, status_matricula: "" }))}
                className="flex items-center gap-1.5 rounded-full border border-border
                  bg-card px-3 py-1 text-xs font-semibold text-muted-foreground hover:border-rose-300
                  hover:text-rose-600 transition-colors">
                {filtros.status_matricula}
                <X size={10} />
              </button>
            )}
            <button onClick={() => setFiltros(FILTROS_VAZIOS)}
              className="text-xs text-muted-foreground hover:text-rose-500 font-semibold transition-colors">
              Limpar tudo
            </button>
          </div>
        )}

        {/* ── Tabela ───────────────────────────────────────────────────────── */}
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">

          {/* Cabeçalho */}
          <div className="flex items-center justify-between px-5 py-3 border-b border-border bg-muted/50">
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full
                ${tab === "ativos" ? "bg-klasse-green" : "bg-klasse-gold"}`} />
              <span className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                {tab === "ativos" ? "Alunos activos" : "Alunos arquivados"}
              </span>
              {!loading && !changingSearchMode && !listError && (
                <span className="text-xs text-muted-foreground">
                  — {alunos.length}{nextCursor || nextOffset !== null ? "+" : ""} registos
                </span>
              )}
            </div>
            {selected.size > 0 && (
              <button onClick={() => setSelected(new Set())}
                className="text-xs text-muted-foreground hover:text-muted-foreground flex items-center gap-1">
                <XCircle size={12} /> Limpar selecção
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className={academicOnly ? "block w-full text-sm sm:table" : "min-w-full text-sm"}>
              <thead className={academicOnly ? "sr-only sm:not-sr-only sm:table-header-group" : undefined}>
                <tr className="border-b border-border">
                  {/* Checkbox seleccionar tudo */}
                  {!academicOnly && <th className="px-4 py-3 w-10">
                    <button onClick={toggleAll}
                      className="text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 transition-colors">
                      {allSelected
                        ? <CheckSquare size={16} className="text-klasse-green dark:text-klasse-green-300" />
                        : someSelected
                        ? <Minus size={16} className="text-klasse-gold-900 dark:text-klasse-gold-300" />
                        : <Square size={16} />
                      }
                    </button>
                  </th>}
                  {(["Número do aluno", "Aluno", "Turma", ...(!academicOnly ? ["Situação Financeira"] : []), "Matrícula", "Acções"]).map((h, i) => (
                    <th key={h}
                      className={`px-4 py-3 text-left text-[10px] font-bold uppercase
                        tracking-widest text-muted-foreground ${i === 5 ? "text-center" : ""}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody className={academicOnly ? "block divide-y divide-border sm:table-row-group" : "divide-y divide-border"}>
                {loading || changingSearchMode ? (
                  Array.from({ length: 6 }).map((_, i) => academicOnly ? <tr key={i}><td colSpan={5} className="h-14 animate-pulse bg-muted/40"><span className="sr-only">A carregar alunos</span></td></tr> : <RowSkeleton key={i} />)
                ) : listError && alunos.length === 0 ? <tr><td colSpan={academicOnly ? 5 : 7} className="p-6 text-center text-muted-foreground">Consulta indisponível. Tente novamente acima.</td></tr> : alunos.length === 0 ? (
                  <tr>
                    <td colSpan={academicOnly ? 5 : 7} className="py-16 text-center">
                      <div className="flex flex-col items-center gap-2">
                        <Users size={28} className="text-muted-foreground/40" />
                        <p className="text-sm font-semibold text-muted-foreground">
                          Nenhum aluno encontrado.
                        </p>
                        {(q || filtrosActivos > 0) && (
                          <button
                            onClick={() => { setQ(""); setFiltros(FILTROS_VAZIOS); }}
                            className="mt-1 text-xs text-klasse-green dark:text-klasse-green-300 font-semibold hover:underline"
                          >
                            {rosterTurmaId ? "Limpar pesquisa" : "Limpar pesquisa e filtros"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  alunos.map(aluno => {
                    const isSelected = selected.has(aluno.id);
                    const searchNumber = aluno.numero_processo || (!klasseSearch && !academicOnly ? aluno.numero_processo_login : null);
                    return (
                      <tr key={aluno.id}
                        className={`group transition-colors
                          ${academicOnly ? "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 p-4 sm:table-row sm:p-0" : ""}
                          ${isSelected ? "bg-klasse-green/5" : "hover:bg-muted/80"}`}>

                        {/* Checkbox */}
                        {!academicOnly && <td className="px-4 py-3.5">
                          <button onClick={() => toggleOne(aluno.id)}
                            className="text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 transition-colors">
                            {isSelected
                              ? <CheckSquare size={16} className="text-klasse-green dark:text-klasse-green-300" />
                              : <Square size={16} />
                            }
                          </button>
                        </td>}

                        {/* Nº Processo */}
                        <td className={academicOnly ? "col-start-1 row-start-2 min-w-0 sm:table-cell sm:px-4 sm:py-3.5" : "px-4 py-3.5"}>
                          {academicOnly && <span className="mr-1 text-xs text-muted-foreground sm:hidden">Número</span>}
                          {searchNumber
                            ? <span className="font-mono text-sm font-semibold text-foreground">
                                {searchNumber}
                              </span>
                            : <span className="text-xs text-muted-foreground">—</span>
                          }
                        </td>

                        {/* Nome */}
                        <td className={academicOnly ? "col-start-1 row-start-1 min-w-0 sm:table-cell sm:px-4 sm:py-3.5" : "px-4 py-3.5"}>
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="h-8 w-8 rounded-lg bg-klasse-green/10 flex items-center
                              justify-center flex-shrink-0 text-xs font-black text-klasse-green dark:text-klasse-green-300">
                              {aluno.nome?.charAt(0).toUpperCase() ?? "?"}
                            </div>
                            <div className="min-w-0">
                              {!academicOnly && isSecretariaContext && staffUserScope && tab === "ativos" ? <button type="button" className="break-words text-left font-bold text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-klasse-gold" onClick={()=>setStaffStudent({id:aluno.id,label:aluno.nome??"Aluno"})}>{aluno.nome ?? "—"}</button> : <p className="break-words font-bold text-foreground">{aluno.nome ?? "—"}</p>}
                              {!academicOnly && (aluno.documento_identificacao ? (
                                <p className="text-xs text-muted-foreground">{aluno.documento_identificacao}</p>
                              ) : aluno.documento_identificacao === null ? (
                                <p className="flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                                  <AlertCircle size={12} aria-hidden="true" /> Sem documento
                                </p>
                              ) : (
                                <p className="text-xs text-muted-foreground">Documento indisponível</p>
                              ))}
                            </div>
                          </div>
                        </td>

                        {/* Turma */}
                        <td className={academicOnly ? "col-start-1 row-start-3 min-w-0 sm:table-cell sm:px-4 sm:py-3.5" : "px-4 py-3.5"}>
                          {academicOnly && <span className="mr-1 text-xs text-muted-foreground sm:hidden">Turma</span>}
                          {aluno.turma_codigo || aluno.turma_nome ? (
                            <span className="font-bold text-foreground">
                              {aluno.turma_codigo || aluno.turma_nome}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>

                        {/* Situação financeira */}
                        {!academicOnly && <td className="px-4 py-3.5">
                          <SituacaoFinanceiraChip
                            situacao={aluno.situacao_financeira}
                            meses={aluno.meses_atraso}
                            valor={aluno.valor_em_divida}
                          />
                        </td>}

                        {/* Matrícula */}
                        <td className={academicOnly ? "col-start-2 row-start-3 text-right sm:table-cell sm:px-4 sm:py-3.5 sm:text-left" : "px-4 py-3.5"}>
                          <MatriculaBadge status={aluno.status_matricula} academicOnly={academicOnly} />
                        </td>

                        {/* Acções */}
                        <td className={academicOnly ? "col-start-2 row-span-2 row-start-1 sm:table-cell sm:px-4 sm:py-3.5" : "px-4 py-3.5"}>
                          <div className={`flex items-center justify-center gap-1 transition-opacity
                            ${academicOnly ? "opacity-100" : "opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100"}`}>
                            {academicOnly ? <Link href={academicHref(aluno.id)} onClick={event=>{if(!academicUserScope||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();setAcademicStudent({id:aluno.id,label:aluno.nome??"Aluno"});}} aria-label={"Consultar ficha de " + (aluno.nome ?? "aluno")} className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 text-xs font-semibold text-klasse-green">Consultar <ChevronRight size={14} aria-hidden="true" /></Link> : tab === "ativos" ? (
                              <>
                                <Link href={buildPortalHref(escolaParam, isOperacoesContext ? `/operacoes/alunos/${aluno.id}` : isSecretariaContext ? `/secretaria/alunos/${aluno.id}` : `/admin/alunos/${aluno.id}`)}
                                  className="flex items-center gap-1 rounded-lg border border-border
                                    px-2 py-1.5 text-xs font-semibold text-muted-foreground
                                    hover:border-klasse-green hover:text-klasse-green dark:hover:text-klasse-green-300 transition-colors"
                                  onClick={event=>{if(!isSecretariaContext||!staffUserScope||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();setStaffStudent({id:aluno.id,label:aluno.nome??"Aluno"});}}
                                  aria-label={"Consultar ficha de " + (aluno.nome ?? "aluno")}
                                  title="Ver perfil">
                                  <ChevronRight size={12} />
                                </Link>
                                {aluno.situacao_financeira !== "sem_registo" && (
                                  <button
                                    onClick={() => setDrawerAluno(aluno)}
                                    className="flex items-center gap-1 rounded-lg border border-border
                                      px-2 py-1.5 text-xs font-semibold text-muted-foreground
                                      hover:border-klasse-gold hover:text-klasse-gold-900 dark:hover:text-klasse-gold-300 transition-colors"
                                    title="Registar pagamento"
                                  >
                                    <DollarSign size={12} />
                                  </button>
                                )}
                                <button onClick={() => setPriorityModal({ open: true, aluno, note: "" })}
                                  className="flex items-center gap-1 rounded-lg border border-border
                                    px-2 py-1.5 text-xs font-semibold text-muted-foreground
                                    hover:border-rose-400 hover:text-rose-600 transition-colors"
                                  title="Pedir Prioridade">
                                  <Flame size={12} />
                                </button>
                                <button onClick={() => archiveOne(aluno)}
                                  className="flex items-center gap-1 rounded-lg border border-border
                                    px-2 py-1.5 text-xs font-semibold text-muted-foreground
                                    hover:border-amber-300 hover:text-amber-600 transition-colors"
                                  title="Arquivar">
                                  <Archive size={12} />
                                </button>
                              </>
                            ) : (
                              <>
                                <button onClick={() => restoreOne(aluno)}
                                  className="flex items-center gap-1 rounded-lg border border-border
                                    px-2 py-1.5 text-xs font-semibold text-muted-foreground
                                    hover:border-klasse-green hover:text-klasse-green dark:hover:text-klasse-green-300 transition-colors">
                                  <RotateCcw size={12} />
                                </button>
                                <button onClick={() => hardDelete(aluno)}
                                  className="flex items-center gap-1 rounded-lg border border-border
                                    px-2 py-1.5 text-xs font-semibold text-muted-foreground
                                    hover:border-rose-300 hover:text-rose-600 transition-colors">
                                  <Trash2 size={12} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Load more */}
          {(nextCursor || nextOffset !== null) && !loading && !listError && (
            <div className="flex justify-center border-t border-border bg-muted/30 p-4">
              <button
                onClick={() => fetchAlunos(nextCursor ? { cursor: nextCursor, append: true } : { offset: nextOffset ?? 0, append: true })}
                disabled={loadingMore}
                className="flex items-center gap-2 rounded-xl border border-border px-5 py-2.5
                  text-sm font-semibold text-muted-foreground hover:bg-card disabled:opacity-50 transition-colors"
              >
                {loadingMore
                  ? <><Loader2 size={13} className="animate-spin" /> A carregar…</>
                  : <><ChevronDown size={13} /> Carregar mais</>
                }
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
