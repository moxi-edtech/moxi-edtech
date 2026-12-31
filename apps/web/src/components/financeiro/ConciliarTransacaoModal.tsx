"use client";

import { useEffect, useState } from "react";
import { OmniSearchInput, type OmniSearchAluno } from "@/components/secretaria/OmniSearchInput";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";
import { usePesquisaAlunos } from "@/hooks/usePesquisaAlunos";
import type { PropinaAberta } from "@/lib/financeiro/conciliacao-propinas";
import { formatarValor, mesDaPropina, propinaAConciliar, type MovimentoExtractoLinha } from "@/lib/financeiro/movimentos-extracto";
import { formatDate } from "@/lib/formatters";

type Leitura = { alunoId: string; propinas: PropinaAberta[] | null };

/** Montar com `key={movimento.id}`: o estado pertence a um único movimento. */
export function ConciliarTransacaoModal({
  movimento,
  onClose,
  onConciliada,
}: {
  movimento: MovimentoExtractoLinha;
  onClose: () => void;
  onConciliada: () => void;
}) {
  const valor = Number(movimento.valor);
  const pesquisa = usePesquisaAlunos();
  const [aberta, setAberta] = useState(true);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [aluno, setAluno] = useState<OmniSearchAluno | null>(null);
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const alunoId = aluno?.id;
  useEffect(() => {
    setLeitura(null);
    if (!alunoId) return;
    const controller = new AbortController();
    void fetch(`/api/financeiro/conciliacao/propinas?${new URLSearchParams({ alunoId })}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok !== true || !Array.isArray(payload.propinas)) throw new Error("propinas");
        if (!controller.signal.aborted) setLeitura({ alunoId, propinas: payload.propinas });
      })
      .catch(() => { if (!controller.signal.aborted) setLeitura({ alunoId, propinas: null }); });
    return () => controller.abort();
  }, [alunoId, tentativa]);

  const lida = leitura && leitura.alunoId === alunoId ? leitura : null;
  const proposta = lida?.propinas ? propinaAConciliar(lida.propinas, valor) : null;
  const propinaId = proposta?.propina && !proposta.impedimento ? proposta.propina.id : null;

  const confirmar = async () => {
    if (!alunoId || !propinaId || aGuardar) return;
    setAGuardar(true);
    setErro(null);
    try {
      const response = await fetch("/api/financeiro/conciliacao/confirmar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transacaoId: movimento.id, alunoId, mensalidadeId: propinaId }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.ok === true) return onConciliada();
      setErro(response.status === 403 ? "Sem permissão para conciliar." : response.status < 500 && typeof result.error === "string" ? result.error : "Não foi possível conciliar. Feche e confirme a lista antes de tentar de novo.");
    } catch {
      setErro("Sem resposta do servidor. Feche e confirme a lista antes de tentar de novo.");
    }
    setAGuardar(false);
  };

  return (
    <ModalShell
      open
      title={`Conciliar ${formatarValor(valor)}`}
      description={[formatDate(movimento.data), movimento.descricao, movimento.referencia].filter(Boolean).join(" · ")}
      onClose={onClose}
      closeDisabled={aGuardar}
      surfaceClassName="sm:max-w-xl"
      footer={
        <div className="flex justify-end">
          <Button type="button" onClick={confirmar} disabled={!propinaId || aGuardar}>{aGuardar ? "A conciliar…" : "Conciliar"}</Button>
        </div>
      }
    >
      <div className="min-h-72 space-y-4">
        {aluno ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{aluno.nome || "Aluno"}</p>
              <p className="text-xs text-muted-foreground">{[aluno.numero_processo && `Proc. ${aluno.numero_processo}`, aluno.turma_atual].filter(Boolean).join(" · ")}</p>
            </div>
            <Button type="button" variant="outline" disabled={aGuardar} onClick={() => { setAluno(null); setErro(null); setAberta(true); }}>Trocar aluno</Button>
          </div>
        ) : (
          <OmniSearchInput
            query={pesquisa.query}
            setQuery={pesquisa.setQuery}
            results={pesquisa.results}
            loading={pesquisa.loading}
            error={pesquisa.error}
            onRetry={pesquisa.repetir}
            onSelect={setAluno}
            open={aberta}
            setOpen={setAberta}
            activeIndex={activeIndex}
            setActiveIndex={setActiveIndex}
            placeholder="Nome, processo ou BI do aluno"
            size="md"
            autoFocus
          />
        )}

        {aluno && !lida ? <p role="status" className="text-sm text-muted-foreground">A carregar propinas…</p> : null}
        {lida && !lida.propinas ? (
          <div role="alert" className="flex items-center justify-between gap-3 text-sm text-destructive">
            Não foi possível carregar as propinas.
            <Button type="button" variant="outline" onClick={() => setTentativa((n) => n + 1)}>Tentar novamente</Button>
          </div>
        ) : null}
        {proposta?.propina ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-foreground">Propina de {mesDaPropina(proposta.propina)}</p>
              <p className="text-xs text-muted-foreground">{proposta.restantes > 0 ? `A mais antiga de ${proposta.restantes + 1} em aberto` : "A única em aberto"}</p>
            </div>
            <span className="text-sm font-semibold tabular-nums text-foreground">{formatarValor(proposta.propina.saldo)}</span>
          </div>
        ) : null}
        {proposta?.impedimento ? <p className="text-sm text-muted-foreground">{proposta.impedimento}</p> : null}
        {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p> : null}
      </div>
    </ModalShell>
  );
}
