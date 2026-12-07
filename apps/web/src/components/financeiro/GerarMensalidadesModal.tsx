"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Calendar, CheckCircle, AlertCircle } from "lucide-react";
import { formatTurmaDisplayName } from "@/utils/formatters";

type Status = "idle" | "success" | "error";
type TurmaOption = { id: string; nome: string };
type SessionOption = { id: string; nome: string; ano_letivo?: number | null; status?: string | null };

export function GerarMensalidadesModal({ escolaId }: { escolaId: string }) {
  const router = useRouter();
  const requestKey=useRef<{scope:string;key:string}|null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [msg, setMsg] = useState("");
  const [turmas, setTurmas] = useState<TurmaOption[]>([]);
  const [turmaId, setTurmaId] = useState<string>("todas");
  const [sessions, setSessions] = useState<SessionOption[]>([]);
  const [selectedSession, setSelectedSession] = useState<string>("");

  const today = new Date();
  const defaultMes = today.getMonth() + 2;
  const [ano, setAno] = useState(
    defaultMes > 12 ? today.getFullYear() + 1 : today.getFullYear()
  );
  const [mes, setMes] = useState(defaultMes > 12 ? 1 : defaultMes);

  async function loadSessions() {
    try {
      const res = await fetch("/api/secretaria/school-sessions?escolaId="+encodeURIComponent(escolaId));
      const json = await res.json();
      if (!res.ok || !json?.ok) return;
      const items: SessionOption[] = Array.isArray(json.data) ? json.data : [];
      setSessions(items);
      const ativa = items.find((s) => (s.status || "").toLowerCase() === "ativa") || items[0];
      if (ativa) {
        setSelectedSession(ativa.id);
        if (typeof ativa.ano_letivo === "number" && Number.isFinite(ativa.ano_letivo)) {
          setAno(ativa.ano_letivo as number);
        }
      }
    } catch {
      setSessions([]);
    }
  }

  async function loadTurmas(sessionId?: string) {
    if (!sessionId) {
      setTurmas([]);
      return;
    }
    try {
      const res = await fetch(
        `/api/secretaria/turmas-simples?session_id=${encodeURIComponent(sessionId)}&escolaId=${encodeURIComponent(escolaId)}`,
          { cache: "no-store" }
      );
      const json = await res.json();
      if (!res.ok || !json?.ok) return;
      const items = (json.items || []).map((t: { id: string; nome?: string | null }) => ({
        id: String(t.id),
        nome: String(t.nome ?? "Turma"),
      }));
      setTurmas(items);
    } catch {
      setTurmas([]);
    }
  }

  useEffect(() => {
    if (isOpen) {
      loadSessions();
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && selectedSession) {
      const session = sessions.find((s) => s.id === selectedSession);
      if (session && typeof session.ano_letivo === "number" && Number.isFinite(session.ano_letivo)) {
        setAno(session.ano_letivo as number);
      }
      loadTurmas(selectedSession);
    }
  }, [selectedSession, isOpen, sessions]);

  async function handleGerar() {
    if (!selectedSession) {
      setStatus("error");
      setMsg("Selecione um ano letivo antes de gerar.");
      return;
    }
    setLoading(true);
    setStatus("idle");
    setMsg("");

    try {
      const scope = JSON.stringify([escolaId,selectedSession,ano,mes,turmaId]);
      if(requestKey.current?.scope!==scope)requestKey.current={scope,key:crypto.randomUUID()};
      const res = await fetch("/api/financeiro/mensalidades/gerar", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": requestKey.current.key },
        body: JSON.stringify({ escolaId, sessionId:selectedSession, ano_letivo:ano, mes_referencia:mes, ...(turmaId==="todas"?{}:{turma_id:turmaId}) }),
      });

      const data = await res.json();
      if (!res.ok || !data?.ok) throw new Error(data?.error || "Erro ao gerar mensalidades");
      if(data.code==="MONTH_OUTSIDE_ACADEMIC_YEAR")throw new Error(data.message || "Competência fora da janela de cobrança.");
      requestKey.current=null;

      setStatus("success");
      setMsg(`Sucesso! ${data?.stats?.geradas ?? 0} mensalidades geradas/atualizadas.`);
      router.refresh();
      setTimeout(() => {
        setIsOpen(false);
        setStatus("idle");
      }, 2000);
    } catch (err: unknown) {
      setStatus("error");
      setMsg(err instanceof Error ? err.message : "Falha ao gerar mensalidades");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!isOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !loading) setIsOpen(false);
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [isOpen, loading]);

  if (!isOpen) {
    return (
      <button
        onClick={() => setIsOpen(true)}
        className="bg-amber-400 text-amber-950 hover:brightness-95 focus:ring-4 focus:ring-amber-400/20 px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2 transition-all shadow-sm"
      >
        <Calendar className="w-4 h-4" />
        Gerar Cobranças
      </button>
    );
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="gerar-mensalidades-title" className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 backdrop-blur-sm p-4">
      <div className="relative max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-xl sm:p-6">
        <h2 id="gerar-mensalidades-title" className="text-lg font-bold text-foreground mb-1">Gerar Mensalidades em Lote</h2>
        <p className="text-sm text-muted-foreground mb-4">
          O sistema buscará alunos ativos e gerará a cobrança automaticamente (processo idempotente).
        </p>

        <div className="mb-4">
          <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase">Ano letivo</label>
          <select
            autoFocus
            value={selectedSession}
            onChange={(e) => {setSelectedSession(e.target.value);setTurmaId("todas");}}
            className="w-full border-border border rounded-xl p-2 text-sm bg-card focus:ring-4 focus:ring-amber-400/20 focus:border-amber-400"
          >
            <option value="">Selecione uma sessão/ano</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nome || `Sessão ${s.id}`} {s.ano_letivo ? `(${s.ano_letivo})` : ""}
              </option>
            ))}
          </select>
          {!selectedSession && (
            <p className="mt-1 text-xs text-amber-700 bg-amber-50 border border-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900 rounded-lg p-2">
              Escolha o ano letivo para filtrar as turmas e gerar cobranças corretamente.
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4 mb-6">
          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase">Ano</label>
            <input
              type="number"
              value={ano}
              readOnly
              className="w-full border-border border rounded-xl p-2 text-sm focus:ring-4 focus:ring-amber-400/20 focus:border-amber-400"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase">
              Mês referência
            </label>
            <select
              value={mes}
              onChange={(e) => setMes(Number(e.target.value))}
              className="w-full border-border border rounded-xl p-2 text-sm bg-card focus:ring-4 focus:ring-amber-400/20 focus:border-amber-400"
            >
              {[...Array(12)].map((_, i) => (
                <option key={i} value={i + 1}>
                  {new Date(0, i).toLocaleString("pt-PT", { month: "long" })}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mb-6">
          <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase">
            Turma (opcional)
          </label>
          <select
            value={turmaId}
            onChange={(e) => setTurmaId(e.target.value)}
            onFocus={() => {
              if (turmas.length === 0) loadTurmas(selectedSession);
            }}
            className="w-full border-border border rounded-xl p-2 text-sm bg-card focus:ring-4 focus:ring-amber-400/20 focus:border-amber-400"
          >
            <option value="todas">Todas as turmas</option>
            {turmas.map((turma) => (
              <option key={turma.id} value={turma.id}>
                {formatTurmaDisplayName(turma)}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-muted-foreground">
            Selecione uma turma para gerar apenas para esse grupo.
          </p>
        </div>

        {status === "success" && (
          <div className="mb-4 p-3 bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300 rounded-xl text-sm flex items-center gap-2">
            <CheckCircle className="w-4 h-4" /> {msg}
          </div>
        )}
        {status === "error" && (
          <div className="mb-4 p-3 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 rounded-xl text-sm flex items-center gap-2">
            <AlertCircle className="w-4 h-4" /> {msg}
          </div>
        )}

        <div className="flex justify-end gap-3 border-t pt-4">
          <button
            onClick={() => setIsOpen(false)}
            disabled={loading}
            className="px-4 py-2 text-sm font-medium text-foreground hover:bg-muted rounded-xl"
          >
            Cancelar
          </button>
          <button
            onClick={handleGerar}
            disabled={loading || status === "success"}
            className="bg-amber-400 hover:brightness-95 text-amber-950 px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Confirmar geração"}
          </button>
        </div>
      </div>
    </div>
  );
}
