"use client";

import { useEffect, useState } from "react";
import { Check, MessageCircle, Phone } from "lucide-react";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { formatKwanza } from "@/lib/formatters";
import { SITUACOES_COBRANCA, nomeSituacaoCobranca, type SituacaoCobranca } from "@/lib/financeiro/situacoes-cobranca";
import { normalizeSmsGuardianPhone } from "@/lib/klasse-connect/communication-view";

type Propina = { id: string; mesReferencia: number | null; anoReferencia: number | null; valor: number; dataVencimento: string | null; status: string };
type Evento = { id: string; event_type: string; payload: Record<string, unknown> | null; created_at: string };
type Lista<T> = T[] | "erro" | null;

type Props = {
  escolaId: string;
  anoLetivoId: string | null;
  aluno: { id: string; nome: string; responsavel: string | null; telefone: string | null; valorEmAtraso: number };
  situacao: SituacaoCobranca | null;
  soConsulta: boolean;
  onSituacao: (situacao: SituacaoCobranca) => void;
};

const accao = "inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50";

function textoEvento({ event_type, payload }: Evento) {
  const nota = payload?.nota ? ` ${String(payload.nota)}` : "";
  if (event_type === "contato") return `Encarregado contactado.${nota}`;
  if (event_type === "promessa") return `Prometeu pagar.${nota}`;
  if (event_type === "status_change") return `${nomeSituacaoCobranca(payload?.status_operacional)}.${nota}`;
  return nota.trim() || "Nota";
}

/** Propinas em atraso, situação e contactos de um aluno, sem sair de Cobranças. */
export function AcompanhamentoCobranca({ escolaId, anoLetivoId, aluno, situacao, soConsulta, onSituacao }: Props) {
  const { success, error } = useToast();
  const [propinas, setPropinas] = useState<Lista<Propina>>(null);
  const [eventos, setEventos] = useState<Lista<Evento>>(null);
  const [versao, setVersao] = useState(0);
  const [aGuardar, setAGuardar] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ alunoId: aluno.id, escola_id: escolaId });
    if (anoLetivoId) query.set("ano_letivo_id", anoLetivoId);
    setPropinas(null);
    fetch(`/api/financeiro/mensalidades?${query}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok || !Array.isArray(payload)) throw new Error("indisponível");
        setPropinas((payload as Propina[]).filter((item) => item.status === "atrasada").reverse());
      })
      .catch(() => { if (!controller.signal.aborted) setPropinas("erro"); });
    return () => controller.abort();
  }, [aluno.id, aluno.valorEmAtraso, anoLetivoId, escolaId]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/financeiro/radar/case-history?${new URLSearchParams({ aluno_id: aluno.id, escola_id: escolaId })}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok || !payload?.ok) throw new Error("indisponível");
        setEventos(payload.events ?? []);
      })
      .catch(() => { if (!controller.signal.aborted) setEventos("erro"); });
    return () => controller.abort();
  }, [aluno.id, escolaId, versao]);

  const guardar = async (dados: { action: "registrar_contato" } | { action: "set_status"; status_operacional: SituacaoCobranca }) => {
    setAGuardar(true);
    try {
      const response = await fetch("/api/financeiro/radar/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ aluno_id: aluno.id, escola_id: escolaId, ano_letivo_id: anoLetivoId, ...dados }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || "Tente novamente.");
      onSituacao(payload.case.status_operacional);
      setVersao((n) => n + 1);
      success(dados.action === "registrar_contato" ? "Contacto registado" : "Situação actualizada");
    } catch (cause) {
      error("Não foi possível guardar", (cause as Error).message);
    } finally {
      setAGuardar(false);
    }
  };

  const contacto = normalizeSmsGuardianPhone(aluno.telefone);
  const mensagem = `Olá ${aluno.responsavel || "encarregado(a) de educação"}! Consta um saldo em atraso de ${formatKwanza(aluno.valorEmAtraso)} nas propinas de ${aluno.nome}. Se já pagou, agradecemos que contacte a escola para conferência.`;
  const bloqueado = soConsulta || aGuardar || !anoLetivoId;

  return (
    <div className="grid gap-6 border-t border-border pt-4 text-sm lg:grid-cols-2">
      <section aria-label={`Propinas em atraso de ${aluno.nome}`}>
        <h3 className="font-semibold text-foreground">Propinas em atraso</h3>
        {propinas === null ? <p role="status" className="mt-2 text-muted-foreground">A carregar…</p>
          : propinas === "erro" ? <p role="alert" className="mt-2 text-muted-foreground">Não foi possível carregar as propinas.</p>
          : propinas.length === 0 ? <p className="mt-2 text-muted-foreground">Nenhuma.</p>
          : <ul className="mt-2 divide-y divide-border">
            {propinas.map((item) => (
              <li key={item.id} className="flex justify-between gap-4 py-2">
                <span className="text-foreground">{String(item.mesReferencia ?? "").padStart(2, "0")}/{item.anoReferencia}</span>
                <span className="text-muted-foreground">Venceu em {item.dataVencimento ? new Date(item.dataVencimento).toLocaleDateString("pt-AO", { timeZone: "UTC" }) : "—"}</span>
              </li>
            ))}
          </ul>}
      </section>

      <section aria-label={`Contactos com o encarregado de ${aluno.nome}`} className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label={`Situação de ${aluno.nome}`} className={accao} value={situacao ?? ""} disabled={bloqueado}
            onChange={(event) => void guardar({ action: "set_status", status_operacional: event.target.value as SituacaoCobranca })}>
            {situacao === null && <option value="" disabled>Situação</option>}
            {SITUACOES_COBRANCA.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <button type="button" disabled={bloqueado} onClick={() => void guardar({ action: "registrar_contato" })} className={accao}><Check aria-hidden="true" className="h-4 w-4" /> Já contactei</button>
          {contacto && <a href={`tel:${contacto}`} className={accao}><Phone aria-hidden="true" className="h-4 w-4" /> Ligar</a>}
          {contacto && !soConsulta && <a href={`https://wa.me/${contacto.replace(/\D/g, "")}?text=${encodeURIComponent(mensagem)}`} target="_blank" rel="noopener noreferrer" className={accao}><MessageCircle aria-hidden="true" className="h-4 w-4" /> Abrir WhatsApp</a>}
        </div>
        {eventos === null ? <p role="status" className="text-muted-foreground">A carregar…</p>
          : eventos === "erro" ? <p role="alert" className="text-muted-foreground">Não foi possível carregar os contactos.</p>
          : eventos.length === 0 ? <p className="text-muted-foreground">Ainda sem contactos.</p>
          : <ul className="max-h-48 divide-y divide-border overflow-y-auto">
            {eventos.map((evento) => (
              <li key={evento.id} className="flex justify-between gap-4 py-2">
                <span className="text-foreground">{textoEvento(evento)}</span>
                <time className="shrink-0 text-xs text-muted-foreground">{new Date(evento.created_at).toLocaleString("pt-AO", { dateStyle: "short", timeStyle: "short" })}</time>
              </li>
            ))}
          </ul>}
      </section>
    </div>
  );
}
