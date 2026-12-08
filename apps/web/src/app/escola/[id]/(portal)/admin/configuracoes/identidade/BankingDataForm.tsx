"use client";
import { useState } from "react";
import { useToast } from "@/components/feedback/FeedbackSystem";
export type BankingData = { banco: string; titular_conta: string; iban: string; numero_conta: string; kwik_chave: string };
export default function BankingDataForm({ escolaParam, data, onChange, onSaved }: { escolaParam: string; data: BankingData; onChange: (data: BankingData) => void; onSaved?: () => void }) {
  const { error, success } = useToast();
  const [savingBanking, setSavingBanking] = useState(false);
  const inputClass = "mt-1 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
  async function saveBankingData() {
    setSavingBanking(true);
    try {
      const fd = new FormData();
      fd.set("banco", data.banco);
      fd.set("titular_conta", data.titular_conta);
      fd.set("iban", data.iban);
      fd.set("numero_conta", data.numero_conta);
      fd.set("kwik_chave", data.kwik_chave);
      const res = await fetch(`/api/escola/${escolaParam}/admin/configuracoes/identidade`, {
        method: "PUT",
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        error(json?.error || "Falha ao guardar dados bancários.");
        return;
      }
      onChange({
          banco: json.data?.dados_pagamento?.banco ?? "",
          titular_conta: json.data?.dados_pagamento?.titular_conta ?? "",
          iban: json.data?.dados_pagamento?.iban ?? "",
          numero_conta: json.data?.dados_pagamento?.numero_conta ?? "",
          kwik_chave: json.data?.dados_pagamento?.kwik_chave ?? "",
      });
      success("Dados bancários actualizados com sucesso.");
      onSaved?.();
    } catch {
      error("Erro ao guardar dados bancários.");
    } finally {
      setSavingBanking(false);
    }
  }

  return (<div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm">
                <div className="flex items-center justify-between border-b border-border pb-4 mb-2">
                  <div>
                    <h3 className="text-xs font-black text-foreground uppercase tracking-widest">Dados Bancários</h3>
                    <p className="mt-1 text-xs text-muted-foreground">Usados em documentos e instruções de pagamento da escola.</p>
                  </div>
                  <button
                    type="button"
                    className="rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50"
                    disabled={savingBanking}
                    onClick={() => void saveBankingData()}
                  >
                    {savingBanking ? "A guardar..." : "Guardar"}
                  </button>
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Banco</label>
                  <input
                    disabled={savingBanking} className={inputClass}
                    value={data.banco}
                    onChange={(e) =>
                      onChange({ ...data, banco: e.target.value })
                    }
                    placeholder="Ex.: BAI"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Titular da conta</label>
                  <input
                    disabled={savingBanking} className={inputClass}
                    value={data.titular_conta}
                    onChange={(e) =>
                      onChange({ ...data, titular_conta: e.target.value })
                    }
                    placeholder="Nome do titular"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">IBAN</label>
                  <input
                    disabled={savingBanking} className={`${inputClass} font-mono uppercase`}
                    value={data.iban}
                    onChange={(e) =>
                      onChange({ ...data, iban: e.target.value.toUpperCase() })
                    }
                    placeholder="AO06..."
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Chave KWIK</label>
                  <input
                    disabled={savingBanking} className={inputClass}
                    value={data.kwik_chave}
                    onChange={(e) =>
                      onChange({ ...data, kwik_chave: e.target.value })
                    }
                    placeholder="Telefone ou chave KWIK"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Número da conta</label>
                  <input
                    disabled={savingBanking} className={inputClass}
                    value={data.numero_conta}
                    onChange={(e) =>
                      onChange({ ...data, numero_conta: e.target.value })
                    }
                    placeholder="Opcional"
                  />
                </div>
              </div>);
}
