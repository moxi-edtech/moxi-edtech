"use client";

import React, { useMemo } from "react";
import { X, Check, Loader2 } from "lucide-react";
import { competenceLabel, angolaDate } from "@/lib/financeiro/payment-priority";
import { AppyPayReferenceButton } from "@/components/financeiro/AppyPayReferenceButton";
import { ExtratoActions } from "@/components/financeiro/ExtratoActions";
import { ModalPagamentoRapido } from "@/components/secretaria/ModalPagamentoRapido";
import { useParams } from "next/navigation";

interface ModalExtratoAlunoProps {
  aluno: {
    id: string;
    nome: string;
    turma: string;
  };
  mensalidades: Array<{
    id: string;
    mesReferencia: number;
    anoReferencia: number;
    valor: number;
    status: "pendente" | "paga" | "atrasada" | "cancelada" | "isenta";
    dataVencimento: Date | string | null;
    diasAtraso?: number;
  }>;
  competenciasLegadas?: string[];
  anoLetivoId?: string;
  loading?: boolean;
  loadError?: string;
  onLegacyConfirmed?: () => void;
  onClose: () => void;
  onPaymentConfirmed?: (mensalidadeId: string) => void;
}

const statusLabel = (status: ModalExtratoAlunoProps["mensalidades"][number]["status"]) => {
  if (status === "paga") return "Pago";
  if (status === "atrasada") return "Atrasada";
  if (status === "cancelada") return "Cancelada";
  if (status === "isenta") return "Isenta";
  return "Pendente";
};

const statusTone = (status: ModalExtratoAlunoProps["mensalidades"][number]["status"]) => {
  if (status === "paga") return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (status === "atrasada") return "bg-rose-50 text-rose-700 border-rose-200";
  if (status === "cancelada" || status === "isenta") return "bg-muted text-muted-foreground border-border";
  return "bg-amber-50 text-amber-700 border-amber-200";
};

const formatVencimento = (mensalidade: ModalExtratoAlunoProps["mensalidades"][number]) => {
  const raw = mensalidade.dataVencimento;
  if (!raw) return "—";

  const date = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("pt-AO");
};

const formatMoney = (valor: number) =>
  valor.toLocaleString("pt-AO", { style: "currency", currency: "AOA" });

const ModalExtratoAluno: React.FC<ModalExtratoAlunoProps> = ({ aluno, mensalidades, competenciasLegadas = [], anoLetivoId, loading, loadError, onLegacyConfirmed, onClose, onPaymentConfirmed }) => {
  const params = useParams();
  const escolaId = params?.id as string;
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [paymentOpen, setPaymentOpen] = React.useState(false);
  const [legacyMonth, setLegacyMonth] = React.useState("");
  const [legacyAmount, setLegacyAmount] = React.useState("");
  const [legacyDue, setLegacyDue] = React.useState(angolaDate());
  const [legacyReason, setLegacyReason] = React.useState("");
  const [legacyConfirmed, setLegacyConfirmed] = React.useState(false);
  const [legacySaving, setLegacySaving] = React.useState(false);
  const [legacyError, setLegacyError] = React.useState("");
  const confirmLegacyDebt = async () => {
    if (legacySaving || !anoLetivoId || !competenciasLegadas.includes(legacyMonth) || !legacyConfirmed) return;
    const amount = Number(legacyAmount.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0 || legacyReason.trim().length < 10 || !legacyDue) {
      setLegacyError("Informe o valor em dívida, o vencimento e o motivo."); return;
    }
    setLegacySaving(true); setLegacyError("");
    try {
      const response = await fetch("/api/financeiro/mensalidades", {
        method: "POST", headers: {"Content-Type":"application/json"},
        body: JSON.stringify({escola_id: escolaId, ano_letivo_id: anoLetivoId, aluno_id: aluno.id, competencia: legacyMonth + "-01", valor: amount, vencimento: legacyDue, justificativa: legacyReason, confirmacao: true}),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Não foi possível confirmar a dívida.");
      setLegacyMonth(""); setLegacyAmount(""); setLegacyReason(""); setLegacyConfirmed(false);
      onLegacyConfirmed?.();
    } catch (error) {
      setLegacyError(error instanceof Error ? error.message : "Não foi possível confirmar a dívida.");
    } finally { setLegacySaving(false); }
  };

  const ordenadas = useMemo(() => {
    return [...mensalidades].sort((a, b) => {
      if (a.anoReferencia !== b.anoReferencia) return b.anoReferencia - a.anoReferencia;
      return b.mesReferencia - a.mesReferencia;
    });
  }, [mensalidades]);

  const pendentes = useMemo(
    () => ordenadas.filter((item) => item.status === "pendente" || item.status === "atrasada"),
    [ordenadas]
  );
  const selectedMensalidades = useMemo(
    () => pendentes.filter((item) => selectedIds.includes(item.id)),
    [pendentes, selectedIds]
  );
  const totalSelecionado = useMemo(
    () => selectedMensalidades.reduce((sum, item) => sum + item.valor, 0),
    [selectedMensalidades]
  );

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => (
      prev.includes(id) ? prev.filter((currentId) => currentId !== id) : [...prev, id]
    ));
  };

  const openSinglePayment = (mensalidadeId: string) => {
    setSelectedIds([mensalidadeId]);
    setPaymentOpen(true);
  };

  return (
    <>
      <div className="fixed inset-0 bg-klasse-dark/70 flex items-center justify-center p-4 z-50">
        <div className="bg-card rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden shadow-2xl">
        <div className="border-b border-border px-6 py-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-foreground">Extrato do Aluno</h2>
            <p className="text-muted-foreground">{aluno.nome} • {aluno.turma}</p>
          </div>
          <div className="flex items-center gap-3">
            {anoLetivoId && selectedMensalidades.length > 0 ? (
              <button
                type="button"
                onClick={() => setPaymentOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-white shadow-sm shadow-amber-500/10 transition-all hover:bg-amber-600"
              >
                Receber selecionadas • {formatMoney(totalSelecionado)}
              </button>
            ) : null}
            <ExtratoActions alunoId={aluno.id} />
            <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
              <X className="h-6 w-6" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto max-h-[75vh] space-y-4">
          {loading && <p role="status" className="text-sm text-muted-foreground">A consultar extrato…</p>}
          {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
          <div className="bg-muted border border-border rounded-xl overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-card text-muted-foreground border-b border-border">
                <tr>
                  <th className="px-4 py-3 font-medium w-10"></th>
                  <th className="px-4 py-3 font-medium">Referência</th>
                  <th className="px-4 py-3 font-medium">Vencimento</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Valor</th>
                  <th className="px-4 py-3 font-medium text-right">Ação</th>
                </tr>
              </thead>
              <tbody>
                {ordenadas.map((mensalidade, index) => (
                  <tr
                    key={mensalidade.id || `${mensalidade.anoReferencia}-${mensalidade.mesReferencia}-${index}`}
                    className="border-b last:border-b-0 border-border bg-card"
                  >
                    <td className="px-4 py-3">
                      {anoLetivoId && (mensalidade.status === "pendente" || mensalidade.status === "atrasada") ? (
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(mensalidade.id)}
                          onChange={() => toggleSelected(mensalidade.id)}
                          className="h-4 w-4 rounded border-border text-amber-500 focus:ring-amber-500"
                        />
                      ) : null}
                    </td>
                    <td className="px-4 py-3 font-medium text-foreground">
                      {String(mensalidade.mesReferencia).padStart(2, "0")}/{mensalidade.anoReferencia}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {formatVencimento(mensalidade)}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${statusTone(mensalidade.status)}`}>
                        {statusLabel(mensalidade.status)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-foreground">
                      {formatMoney(mensalidade.valor)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {anoLetivoId && (mensalidade.status === "pendente" || mensalidade.status === "atrasada") && (
                        <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => openSinglePayment(mensalidade.id)}
                          className="inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold shadow-sm shadow-amber-500/10 transition-all focus:ring-4 focus:ring-amber-500/20 outline-none"
                        >
                          Receber
                        </button>
                        <AppyPayReferenceButton onPaid={onPaymentConfirmed} escolaId={escolaId} mensalidadeId={mensalidade.id} alunoNome={aluno.nome} descricao={`Propina ${String(mensalidade.mesReferencia).padStart(2, "0")}/${mensalidade.anoReferencia}`} />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {ordenadas.length === 0 && !loading && !loadError && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      Nenhuma mensalidade encontrada.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {!loading && !loadError && competenciasLegadas.length > 0 && (
            <section className="rounded-xl border border-border bg-card p-4 space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Registos anteriores ao KLASSE</h3>
              <p className="text-xs text-muted-foreground">Sem cobrança automática. Confirme apenas dívidas reais da escola.</p>
              <div className="divide-y divide-border">
                {competenciasLegadas.map(month => (
                  <div key={month} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span>{competenceLabel(month)}</span>
                    <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">Registo legado</span>
                    {anoLetivoId && <button type="button" disabled={legacySaving} onClick={() => {setLegacyMonth(month);setLegacyConfirmed(false);setLegacyError("");}} className="rounded-xl border border-border px-3 py-2 text-xs font-semibold">Confirmar dívida</button>}
                  </div>
                ))}
              </div>
              {anoLetivoId && competenciasLegadas.includes(legacyMonth) && (
                <form onSubmit={e=>{e.preventDefault();void confirmLegacyDebt();}} className="rounded-xl border border-border p-3 space-y-3">
                  <h4 className="text-sm font-semibold">Dívida de {competenceLabel(legacyMonth)}</h4>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-sm">Valor em dívida (Kz)<input className="mt-1 block w-full rounded-xl border border-border bg-card p-2" inputMode="decimal" value={legacyAmount} onChange={e=>setLegacyAmount(e.target.value)} required disabled={legacySaving}/></label>
                    <label className="text-sm">Vencimento acordado<input className="mt-1 block w-full rounded-xl border border-border bg-card p-2" type="date" min={angolaDate()} value={legacyDue} onChange={e=>setLegacyDue(e.target.value)} required disabled={legacySaving}/></label>
                  </div>
                  <label className="block text-sm">Motivo e referência do registo da escola<textarea className="mt-1 block w-full rounded-xl border border-border bg-card p-2" value={legacyReason} onChange={e=>setLegacyReason(e.target.value)} minLength={10} maxLength={1000} required disabled={legacySaving}/></label>
                  <label className="flex gap-2 text-sm"><input type="checkbox" checked={legacyConfirmed} onChange={e=>setLegacyConfirmed(e.target.checked)} disabled={legacySaving}/>Confirmo que este valor ainda está em dívida.</label>
                  {legacyError && <p role="alert" className="text-sm text-destructive">{legacyError}</p>}
                  <div className="flex justify-end gap-2">
                    <button type="button" disabled={legacySaving} onClick={()=>setLegacyMonth("")} className="rounded-xl border border-border px-3 py-2 text-sm">Cancelar</button>
                    <button type="submit" disabled={!legacyConfirmed || legacySaving} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">{legacySaving?<Loader2 className="h-4 w-4 animate-spin"/>:<Check className="h-4 w-4"/>} Confirmar dívida</button>
                  </div>
                </form>
              )}
            </section>
          )}
        </div>
      </div>
      </div>

      <ModalPagamentoRapido
        escolaId={escolaId}
        anoLetivoId={anoLetivoId}
        aluno={{
          id: aluno.id,
          nome: aluno.nome,
          turma: aluno.turma,
        }}
        mensalidade={selectedMensalidades[0]
          ? {
              id: selectedMensalidades[0].id,
              mes: selectedMensalidades[0].mesReferencia,
              ano: selectedMensalidades[0].anoReferencia,
              valor: selectedMensalidades[0].valor,
              vencimento: selectedMensalidades[0].dataVencimento ? String(selectedMensalidades[0].dataVencimento) : undefined,
              status: selectedMensalidades[0].status,
            }
          : null}
        mensalidades={pendentes.map((item) => ({
          id: item.id,
          mes: item.mesReferencia,
          ano: item.anoReferencia,
          valor: item.valor,
          vencimento: item.dataVencimento ? String(item.dataVencimento) : undefined,
          status: item.status,
        }))}
        initialSelectedIds={selectedIds}
        open={paymentOpen && Boolean(anoLetivoId)}
        onClose={() => setPaymentOpen(false)}
        onSuccess={() => {
          setPaymentOpen(false);
          setSelectedIds([]);
        }}
      />
    </>
  );
};

export default ModalExtratoAluno;
