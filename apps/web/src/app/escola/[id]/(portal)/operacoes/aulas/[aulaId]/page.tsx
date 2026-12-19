"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, BookOpen, CalendarDays, CheckCircle2, Download, FileText, Loader2, RefreshCw, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DashboardHeader } from "@/components/layout/DashboardHeader";

type Report = {
  aula: { id: string; data: string; inicio_previsto: string | null; fim_previsto: string | null; status: string; resumo: string | null; observacoes: string | null; conteudo: string | null };
  turma: { nome: string } | null;
  disciplina: { nome: string } | null;
  professor: { nome_completo: string } | null;
  attendance: { presentes: number; faltas: number; atrasos: number; total: number };
  attendanceRows: { matricula_id: string; status: string; aluno: { nome?: string | null; nome_completo?: string | null; numero_processo?: string | null } | null }[];
  plano: { status: string; tema: string | null; objetivos: string | null; competencias: string | null; conteudos: string | null; metodologia: string | null; recursos: string | null; atividades: string | null; avaliacao: string | null; tarefa_casa: string | null; anotacoes_alunos_avaliados: string | null } | null;
  atividades: { id: string; titulo: string; status: string | null; nota_maxima: number | null }[];
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("pt-PT", { dateStyle: "long" }).format(new Date(`${value}T12:00:00`));
}

function time(value: string | null) {
  return value ? value.slice(0, 5) : "--:--";
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return <div className={`rounded-xl border p-4 ${tone}`}><p className="text-2xl font-black">{value}</p><p className="mt-1 text-xs font-semibold opacity-75">{label}</p></div>;
}

export default function RelatorioAulaPage() {
  const params = useParams<{ id: string; aulaId: string }>();
  const escolaId = params?.id ?? "";
  const aulaId = params?.aulaId ?? "";
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [pdfState, setPdfState] = useState<"idle" | "loading" | "error">("idle");

  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async (silent = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    if (!silent) setLoading(true);
    try {
      const response = await fetch(`/api/secretaria/aulas/${aulaId}/relatorio`, { cache: "no-store", signal: controller.signal });
      const payload = await response.json() as { ok?: boolean; report?: Report; error?: string };
      if (!response.ok || !payload.ok || !payload.report) throw new Error(payload.error ?? "Não foi possível carregar o relatório.");
      setReport(payload.report);
      setError(null);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar o relatório.");
    } finally {
      inFlightRef.current = false;
      if (abortRef.current === controller) abortRef.current = null;
      if (!silent) setLoading(false);
    }
  }, [aulaId]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void load(true);
    };
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const exportPdf = async () => {
    setPdfState("loading");
    try {
      const response = await fetch(`/api/secretaria/aulas/${aulaId}/relatorio/pdf`, { cache: "no-store" });
      if (!response.ok) throw new Error("Não foi possível gerar o PDF.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `relatorio-aula-${aulaId}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setPdfState("idle");
    } catch {
      setPdfState("error");
    }
  };

  if (loading) return <div className={PORTAL_PAGE_INSET}><div className="flex items-center gap-2 rounded-xl border border-border bg-card p-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> A carregar o relatório...</div></div>;
  if (error || !report) return <div className={`${PORTAL_PAGE_INSET} space-y-5`}><Link href={`/escola/${escolaId}/operacoes/dashboard`} className="inline-flex items-center gap-2 text-sm font-bold text-primary"><ArrowLeft className="h-4 w-4" /> Voltar para Operações</Link><div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-700"><p>{error ?? "Relatório não encontrado."}</p><button type="button" onClick={() => void load()} className="mt-3 rounded-lg bg-rose-700 px-3 py-2 text-xs font-bold text-white hover:bg-rose-800">Tentar novamente</button></div></div>;

  const { aula, attendance, attendanceRows, turma, disciplina, professor, plano, atividades } = report;
  return <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
    <DashboardHeader title="Relatório da aula" description="Resumo operacional e pedagógico recebido pela escola." breadcrumbs={[{ label: "Início", href: `/escola/${escolaId}` }, { label: "Direção", href: `/escola/${escolaId}/operacoes/dashboard` }, { label: "Relatório da aula" }]} />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Link href={`/escola/${escolaId}/operacoes/dashboard`} className="inline-flex items-center gap-2 text-sm font-bold text-primary"><ArrowLeft className="h-4 w-4" /> Voltar para Operações</Link>
      <div className="flex flex-wrap items-center gap-2"><button type="button" onClick={() => void refresh()} disabled={refreshing} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2.5 text-sm font-bold text-foreground transition hover:bg-muted disabled:opacity-60"><RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} /> Atualizar</button><button type="button" onClick={() => void exportPdf()} disabled={pdfState === "loading"} className="inline-flex items-center gap-2 rounded-xl bg-foreground px-4 py-2.5 text-sm font-bold text-background transition hover:bg-foreground/85 disabled:opacity-60"><Download className="h-4 w-4" /> {pdfState === "loading" ? "A gerar PDF..." : "Exportar PDF"}</button></div>
    </div>
    <section className="rounded-xl border border-border bg-card p-5 shadow-sm md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-bold text-klasse-blue-700">{turma?.nome ?? "Turma não identificada"}</p><h1 className="mt-1 text-2xl font-black text-foreground">{disciplina?.nome ?? "Disciplina não identificada"}</h1><p className="mt-2 text-sm text-muted-foreground">{formatDate(aula.data)} · {time(aula.inicio_previsto)}–{time(aula.fim_previsto)} · {professor?.nome_completo ?? "Professor não identificado"}</p></div><span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> {aula.status}</span></div>
      <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Presentes" value={attendance.presentes} tone="border-emerald-100 bg-emerald-50 text-emerald-800" /><Stat label="Faltas" value={attendance.faltas} tone="border-rose-100 bg-rose-50 text-rose-800" /><Stat label="Atrasos" value={attendance.atrasos} tone="border-amber-100 bg-amber-50 text-amber-800" /><Stat label="Registos" value={attendance.total} tone="border-border bg-muted text-foreground" /></div>
    </section>
    <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
      <div className="space-y-6"><section className="space-y-6 rounded-xl border border-border bg-card p-5 shadow-sm md:p-6"><div className="flex items-center gap-2"><FileText className="h-5 w-5 text-klasse-blue-700" /><h2 className="text-lg font-black text-foreground">Registo do professor</h2></div>{[["Conteúdo", aula.conteudo], ["Resumo", aula.resumo], ["Observações", aula.observacoes]].map(([label, value]) => <div key={label}><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</p><p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-foreground">{value || "Não informado."}</p></div>)}</section><section className="rounded-xl border border-border bg-card p-5 shadow-sm md:p-6"><div className="flex items-center gap-2"><Users className="h-5 w-5 text-klasse-blue-700" /><h2 className="text-lg font-black text-foreground">Frequência nominal</h2></div>{attendanceRows.length ? <div className="mt-4 divide-y divide-border">{attendanceRows.map((row) => <div key={row.matricula_id} className="flex items-center justify-between gap-3 py-3"><div><p className="text-sm font-bold text-foreground">{row.aluno?.nome_completo || row.aluno?.nome || "Aluno não identificado"}</p>{row.aluno?.numero_processo && <p className="text-xs text-muted-foreground">{row.aluno.numero_processo}</p>}</div><span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${row.status === "presente" ? "bg-emerald-50 text-emerald-700" : row.status === "atraso" ? "bg-amber-50 text-amber-700" : "bg-rose-50 text-rose-700"}`}>{row.status}</span></div>)}</div> : <p className="mt-4 text-sm text-muted-foreground">A chamada ainda não foi lançada. Quando o professor concluir, os alunos aparecerão aqui.</p>}</section></div>
      <div className="space-y-6"><section className="rounded-xl border border-border bg-card p-5 shadow-sm md:p-6"><div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2"><BookOpen className="h-5 w-5 text-klasse-blue-700" /><h2 className="text-lg font-black text-foreground">Plano de aula</h2></div>{plano && <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-bold text-muted-foreground">{plano.status}</span>}</div>{plano ? <div className="mt-4 space-y-3 text-sm text-foreground"><p><span className="font-bold">Tema:</span> {plano.tema || "Não informado."}</p>{[["Sumário", plano.objetivos], ["Objetivo", plano.competencias], ["Conteúdo e palavras-chave", plano.conteudos], ["Objetivo (metodologia)", plano.metodologia], ["Procedimento", plano.recursos], ["Meio de ensino", plano.atividades], ["Motivação", plano.avaliacao], ["Conteúdo e palavras-chave (tarefa para casa)", plano.tarefa_casa], ["Anotações de alunos avaliados", plano.anotacoes_alunos_avaliados]].map(([label, value]) => <p key={label}><span className="font-bold">{label}:</span> {value || "Não informado."}</p>)}</div> : <p className="mt-4 text-sm text-muted-foreground">Nenhum plano associado a esta aula.</p>}</section><section className="rounded-xl border border-border bg-card p-5 shadow-sm md:p-6"><div className="flex items-center gap-2"><Users className="h-5 w-5 text-klasse-blue-700" /><h2 className="text-lg font-black text-foreground">Atividades</h2></div>{atividades.length ? <div className="mt-4 space-y-2">{atividades.map((item) => <div key={item.id} className="rounded-xl bg-muted p-3"><p className="text-sm font-bold text-foreground">{item.titulo}</p><p className="mt-1 text-xs text-muted-foreground">{item.status || "Sem estado"}{item.nota_maxima ? ` · ${item.nota_maxima} pontos` : ""}</p></div>)}</div> : <p className="mt-4 text-sm text-muted-foreground">Nenhuma atividade associada.</p>}</section></div>
    </div>
    {pdfState === "error" && <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">Não foi possível gerar o PDF. Verifique a ligação e tente novamente.</div>}
    <div className="flex items-center gap-2 text-xs text-muted-foreground"><CalendarDays className="h-4 w-4" /> Relatório vinculado à ocorrência específica da aula.</div>
  </div>;
}
