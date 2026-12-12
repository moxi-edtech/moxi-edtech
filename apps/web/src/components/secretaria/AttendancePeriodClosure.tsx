"use client";
import { gradePeriodState } from "@/lib/academico/grade-period-context";
import { useEffect, useRef, useState } from "react";
import ConfirmDialog from "@/components/shared/OperationConfirmDialog";
export type AttendancePeriod = {
  id: string;
  tipo: string;
  numero: number | null;
  data_inicio: string;
  data_fim: string;
  trava_notas_em?: string | null;
};
export default function AttendancePeriodClosure({
  schoolId,
  turmaId,
  periodos,
  periodoId,
  onPeriodChange,
  canClose = true,
  onClosed,
}: {
  schoolId: string;
  turmaId: string;
  periodos: AttendancePeriod[];
  periodoId: string;
  onPeriodChange: (id: string) => void;
  canClose?: boolean;
  onClosed?: (closed: boolean) => void;
}) {
  const [closed, setClosed] = useState<boolean | null>(null),
    [error, setError] = useState(""),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0);
  const lock = useRef(false),
    notify = useRef(onClosed);
  notify.current = onClosed;
  const endpoint =
    "/api/escola/" +
    encodeURIComponent(schoolId) +
    "/admin/frequencias/fechar-periodo";
  useEffect(() => {
    setClosed(null);
    setError("");
    if (!periodoId) return;
    const controller = new AbortController();
    void fetch(
      endpoint +
        "?" +
        new URLSearchParams({
          turma_id: turmaId,
          periodo_letivo_id: periodoId,
        }),
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok || !j.ok)
          throw Error(j.error || "Estado do período indisponível.");
        if (!controller.signal.aborted) {
          setClosed(Boolean(j.closed));
          notify.current?.(Boolean(j.closed));
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "Estado indisponível.");
      });
    return () => controller.abort();
  }, [endpoint, turmaId, periodoId, retry]);
  async function close() {
    if (lock.current || !canClose || closed !== false || !periodoId) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turma_id: turmaId,
          periodo_letivo_id: periodoId,
        }),
      });
      const j = await r.json();
      if (!r.ok || !j.ok)
        throw Error(j.error || "Não foi possível fechar o período.");
      setClosed(true);
      notify.current?.(true);
      setConfirm(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "O fecho não foi confirmado.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-foreground">
            Fechamento de Frequência
          </h3>
          <p className="text-xs text-muted-foreground">
            Seleccione o período e confirme o fechamento.
          </p>
        </div>
        <span
          role="status"
          className="rounded-full border border-border px-3 py-1.5 text-xs font-bold"
        >
          {closed === true
            ? "Fechado"
            : closed === false
              ? "Aberto"
              : periodoId
                ? "Por confirmar"
                : "Seleccione o período"}
        </span>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <select
          aria-label="Período de frequência"
          value={periodoId}
          disabled={busy || !periodos.length}
          onChange={(e) => onPeriodChange(e.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-sm"
        >
          <option value="">Seleccione o período</option>
          {periodos.map((p) => (
            <option key={p.id} value={p.id}>
              {p.tipo} {p.numero} ({p.data_inicio} → {p.data_fim})
            </option>
          ))}
        </select>
        {canClose && (
          <button
            type="button"
            disabled={busy || closed !== false}
            onClick={() => setConfirm(true)}
            className="min-h-11 rounded-xl bg-klasse-gold px-5 py-2.5 text-sm font-bold text-klasse-gold-900 disabled:opacity-40"
          >
            Fechar período
          </button>
        )}
      </div>
      {periodos.length > 0 && (
        <div
          className="mt-3 flex flex-wrap gap-2"
          aria-label="Estado dos trimestres no calendário oficial"
        >
          {periodos.map((p) => (
            <span
              key={p.id}
              className="rounded-full border border-border px-3 py-1.5 text-xs"
            >
              {p.numero}.º trimestre ·{" "}
              {
                {
                  current: "Em curso",
                  future: "Ainda não começou",
                  past: "Concluído",
                  locked: "Trancado",
                  unconfigured: "Calendário incompleto",
                }[
                  gradePeriodState({
                    ...p,
                    trava_notas_em: p.trava_notas_em ?? null,
                  })
                ]
              }
            </span>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}{" "}
          <button
            type="button"
            disabled={busy}
            onClick={() => setRetry((v) => v + 1)}
            className="underline"
          >
            Consultar novamente
          </button>
        </p>
      )}
      <ConfirmDialog
        open={confirm}
        error={error}
        message="Fechar o período seleccionado? Esta acção não poderá ser desfeita."
        loading={busy}
        confirmLabel="Confirmar"
        confirmLoadingLabel="A fechar…"
        onConfirm={close}
        onCancel={() => {
          if (!busy) setConfirm(false);
        }}
      />
    </section>
  );
}
export function AttendanceWorkspace({
  schoolId,
  turmaId,
  canClose = false,
}: {
  schoolId: string;
  turmaId: string;
  canClose?: boolean;
}) {
  const [periodos, setPeriodos] = useState<AttendancePeriod[]>([]),
    [periodo, setPeriodo] = useState(""),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setError("");
    void fetch("/api/escola/" + schoolId + "/admin/periodos-letivos", {
      cache: "no-store",
      signal: c.signal,
    })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok || j.ok !== true)
          throw Error(j.error || "Períodos indisponíveis.");
        if (!c.signal.aborted) setPeriodos(j.periodos ?? []);
      })
      .catch((e) => {
        if (!c.signal.aborted)
          setError(e instanceof Error ? e.message : "Períodos indisponíveis.");
      });
    return () => c.abort();
  }, [schoolId, retry]);
  return (
    <div className="space-y-3">
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            onClick={() => setRetry((v) => v + 1)}
            className="underline"
          >
            Tentar novamente
          </button>
        </p>
      )}
      <AttendancePeriodClosure
        schoolId={schoolId}
        turmaId={turmaId}
        periodos={periodos}
        periodoId={periodo}
        onPeriodChange={setPeriodo}
        canClose={canClose}
      />
    </div>
  );
}
