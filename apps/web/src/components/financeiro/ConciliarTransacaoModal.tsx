"use client";

import { useEffect, useState } from "react";
import { OmniSearchInput, type OmniSearchAluno } from "@/components/secretaria/OmniSearchInput";
import { ModalShell } from "@/components/ui/ModalShell";
import { useDebounce } from "@/hooks/useDebounce";
import { motivoBloqueio, type PropinaAberta } from "@/lib/financeiro/conciliacao-propinas";

export type TransacaoAConciliar = { id: string; descricao: string; referencia: string; valor: number; data: string };

type AlunoResultado = OmniSearchAluno & { turma?: string | null };

const formatKz = (v: number) => `${v.toLocaleString("pt-AO", { maximumFractionDigits: 2 })} Kz`;

async function lerJson(url: string, signal: AbortSignal) {
  const response = await fetch(url, { cache: "no-store", signal });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok !== true) {
    throw new Error(
      response.status === 403 ? "Sem permissão para esta operação." : payload?.error || "Não foi possível carregar os dados.",
    );
  }
  return payload;
}

/** Montar com `key={transacao.id}`: o estado pertence a uma única transacção. */
export function ConciliarTransacaoModal({
  transacao,
  onClose,
  onConciliada,
}: {
  transacao: TransacaoAConciliar;
  onClose: () => void;
  onConciliada: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AlunoResultado[]>([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(true);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [aluno, setAluno] = useState<AlunoResultado | null>(null);
  const [propinas, setPropinas] = useState<PropinaAberta[] | null>(null);
  const [propinaId, setPropinaId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const search = useDebounce(query.trim(), 300);

  useEffect(() => {
    const controller = new AbortController();
    setResults([]);
    if (search.length < 2) {
      setSearching(false);
      return () => controller.abort();
    }
    setSearching(true);
    setErro(null);
    lerJson(`/api/secretaria/balcao/alunos/search?${new URLSearchParams({ query: search })}`, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        setResults((payload.alunos as AlunoResultado[]).map((a) => ({ ...a, turma_atual: a.turma })));
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted) setErro(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSearching(false);
      });
    return () => controller.abort();
  }, [search]);

  const alunoId = aluno?.id;
  useEffect(() => {
    if (!alunoId) return;
    const controller = new AbortController();
    setPropinas(null);
    setPropinaId(null);
    lerJson(`/api/financeiro/conciliacao/propinas?${new URLSearchParams({ alunoId })}`, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        const lista = payload.propinas as PropinaAberta[];
        setPropinas(lista);
        if (lista.length > 0 && !motivoBloqueio(lista, 0, transacao.valor)) setPropinaId(lista[0].id);
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted) setErro(e.message);
      });
    return () => controller.abort();
  }, [alunoId, transacao.valor]);

  const confirmar = async () => {
    if (!aluno || !propinaId || saving) return;
    setSaving(true);
    setErro(null);
    try {
      const response = await fetch("/api/financeiro/conciliacao/confirmar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transacaoId: transacao.id, alunoId: aluno.id, mensalidadeId: propinaId }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.ok === true) {
        onConciliada();
        return;
      }
      setErro(typeof result.error === "string" && response.status !== 403 ? result.error : response.status === 403 ? "Sem permissão para conciliar." : "Não foi possível conciliar.");
    } catch {
      setErro("Sem resposta do servidor. Actualize a lista antes de tentar de novo.");
    }
    setSaving(false);
  };

  return (
    <ModalShell
      open
      title={`Conciliar ${formatKz(transacao.valor)}`}
      description={[transacao.data, transacao.descricao, transacao.referencia].filter(Boolean).join(" · ")}
      onClose={onClose}
      closeDisabled={saving}
      surfaceClassName="sm:max-w-xl"
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            onClick={confirmar}
            disabled={!propinaId || saving}
            className="min-h-11 rounded-xl bg-amber px-5 text-sm font-semibold text-amber-950 hover:brightness-95 focus:outline-none focus:ring-4 focus:ring-amber/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "A conciliar..." : "Conciliar"}
          </button>
        </div>
      }
    >
      <div className="min-h-72 space-y-4">
        {aluno ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted px-4 py-3">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-foreground">{aluno.nome || "Aluno"}</div>
              <div className="text-xs text-muted-foreground">
                {[aluno.numero_processo && `Proc: ${aluno.numero_processo}`, aluno.turma].filter(Boolean).join(" · ")}
              </div>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setAluno(null);
                setPropinas(null);
                setPropinaId(null);
                setErro(null);
              }}
              className="min-h-11 shrink-0 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-background"
            >
              Trocar aluno
            </button>
          </div>
        ) : (
          <OmniSearchInput
            query={query}
            setQuery={setQuery}
            results={results}
            loading={searching || search !== query.trim() || search.length < 2}
            onSelect={(a) => {
              setErro(null);
              setAluno(a);
            }}
            open={open}
            setOpen={setOpen}
            activeIndex={activeIndex}
            setActiveIndex={setActiveIndex}
            placeholder="Nome, processo ou BI do aluno"
            size="md"
            autoFocus
          />
        )}

        {aluno && propinas === null && !erro ? <p className="text-sm text-muted-foreground">A carregar propinas...</p> : null}
        {propinas?.length === 0 ? <p className="text-sm text-muted-foreground">Este aluno não tem propinas em aberto.</p> : null}
        {propinas && propinas.length > 0 ? (
          <fieldset className="space-y-2" disabled={saving}>
            <legend className="mb-2 text-xs font-semibold text-muted-foreground">Propinas em aberto</legend>
            {propinas.map((p, i) => {
              const motivo = motivoBloqueio(propinas, i, transacao.valor);
              return (
                <label
                  key={p.id}
                  className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${propinaId === p.id ? "border-amber bg-amber/10" : "border-border"} ${motivo ? "opacity-60" : "cursor-pointer"}`}
                >
                  <input
                    type="radio"
                    name="propina"
                    checked={propinaId === p.id}
                    disabled={!!motivo}
                    onChange={() => setPropinaId(p.id)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-foreground">
                      {p.mes && p.ano ? `${String(p.mes).padStart(2, "0")}/${p.ano}` : "Sem mês"}
                    </span>
                    {motivo ? <span className="block text-xs text-muted-foreground">{motivo}</span> : null}
                  </span>
                  <span className="text-sm font-semibold text-foreground">{formatKz(p.saldo)}</span>
                </label>
              );
            })}
          </fieldset>
        ) : null}
        {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p> : null}
      </div>
    </ModalShell>
  );
}
