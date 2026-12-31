"use client";

import { useEffect, useState } from "react";
import { ModalShell } from "@/components/ui/ModalShell";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { formatarValor } from "@/lib/financeiro/movimentos-extracto";
import { formatDate } from "@/lib/formatters";

type Repetido = {
  chave_movimento: string;
  data: string;
  descricao: string | null;
  referencia: string | null;
  valor: number;
  banco: string | null;
  conta: string | null;
  ficheiro: string | null;
};

const URL_REPETIDOS = "/api/financeiro/conciliacao/repetidos";

export function MovimentosRepetidosModal({ onClose, onRecuperado }: { onClose: () => void; onRecuperado: () => void }) {
  const { success, error } = useToast();
  const [q, setQ] = useState("");
  const [inicio, setInicio] = useState(0);
  const [tentativa, setTentativa] = useState(0);
  const [items, setItems] = useState<Repetido[]>([]);
  const [total, setTotal] = useState(0);
  const [estado, setEstado] = useState<"a_carregar" | "pronto" | "falhou">("a_carregar");
  const [aGuardar, setAGuardar] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setEstado("a_carregar");
    const espera = setTimeout(async () => {
      try {
        const res = await fetch(`${URL_REPETIDOS}?${new URLSearchParams({ q, inicio: String(inicio) })}`, { cache: "no-store", signal: controller.signal });
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error();
        setItems((prev) => (inicio === 0 ? json.items : [...prev, ...json.items]));
        setTotal(json.total);
        setEstado("pronto");
      } catch {
        if (!controller.signal.aborted) setEstado("falhou");
      }
    }, q ? 300 : 0);
    return () => {
      clearTimeout(espera);
      controller.abort();
    };
  }, [q, inicio, tentativa]);

  const recuperar = async (chave: string) => {
    setAGuardar(chave);
    try {
      const res = await fetch(URL_REPETIDOS, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chave }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error);
      success("Movimento importado.");
      onRecuperado();
      // A lista encurtou: recomeçar evita saltar linhas na página seguinte.
      setInicio(0);
      setTentativa((n) => n + 1);
    } catch (e) {
      error((e instanceof Error && e.message) || "Não foi possível guardar. Tente de novo.");
    } finally {
      setAGuardar(null);
    }
  };

  const botao = "min-h-11 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50";

  return (
    <ModalShell
      open
      title="Movimentos repetidos"
      description="Marcados como já importados. Se algum é novo, importe-o aqui."
      onClose={onClose}
      closeDisabled={aGuardar !== null}
      surfaceClassName="sm:max-w-xl"
    >
      <div className="space-y-3">
        <input
          type="search"
          aria-label="Procurar"
          placeholder="Descrição ou valor"
          value={q}
          maxLength={80}
          onChange={(e) => {
            setInicio(0);
            setQ(e.target.value);
          }}
          className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
        />
        {estado === "falhou" ? (
          <div role="alert" className="space-y-3 py-6 text-center text-sm text-foreground">
            <p>Não foi possível carregar os movimentos.</p>
            <button type="button" onClick={() => setTentativa((n) => n + 1)} className={botao}>Tentar novamente</button>
          </div>
        ) : estado === "a_carregar" && inicio === 0 && items.length === 0 ? (
          <p role="status" className="py-6 text-center text-sm text-muted-foreground">A carregar…</p>
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{q ? "Nada encontrado." : "Nenhum movimento marcado como repetido."}</p>
        ) : (
          <ul className="space-y-2">
            {items.map((m) => (
              <li key={m.chave_movimento} className="flex flex-wrap items-center gap-3 rounded-xl border border-border px-4 py-3">
                <span className="min-w-0 flex-1 basis-40">
                  <span className="block break-words text-sm font-medium text-foreground">{m.descricao || "Sem descrição"}</span>
                  <span className="block break-words text-xs text-muted-foreground">
                    {[formatDate(m.data), m.banco, m.conta, m.referencia, m.ficheiro].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-semibold text-foreground">{formatarValor(m.valor)}</span>
                <button type="button" disabled={aGuardar !== null} onClick={() => recuperar(m.chave_movimento)} className={botao}>
                  {aGuardar === m.chave_movimento ? "A importar…" : "É novo"}
                </button>
              </li>
            ))}
          </ul>
        )}
        {estado !== "falhou" && items.length > 0 && items.length < total ? (
          <button type="button" disabled={estado === "a_carregar"} onClick={() => setInicio(items.length)} className={`${botao} w-full`}>
            Mostrar mais ({total - items.length})
          </button>
        ) : null}
      </div>
    </ModalShell>
  );
}
