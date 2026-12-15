"use client";
import { useId, useRef, useState } from "react";
import { invalidateSetupStateCache } from "@/lib/setupStateClient";
import { useToast } from "@/components/feedback/FeedbackSystem";
export type BankingData = { banco: string; titular_conta: string; iban: string; numero_conta: string; kwik_chave: string };
export default function BankingDataForm({ escolaParam, data, onChange, onSaved, compact = false }: { escolaParam: string; data: BankingData; onChange: (data: BankingData) => void; onSaved?: () => void; compact?: boolean }) {
  const { error, success } = useToast();
  const [savingBanking, setSavingBanking] = useState(false);
  const saving = useRef(false);
  const fieldId = useId();
  const inputClass = "mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20";
  async function saveBankingData() {
    if(saving.current || (compact && !data.iban.trim())) return;
    saving.current=true;setSavingBanking(true);
    try {
      const fd = new FormData();
      if (compact) fd.set("resolver_iban_em_falta", "true");
      else {
      fd.set("banco", data.banco);
      fd.set("titular_conta", data.titular_conta);
      fd.set("numero_conta", data.numero_conta);
      fd.set("kwik_chave", data.kwik_chave);
      }
      fd.set("iban", data.iban);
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
      invalidateSetupStateCache(escolaParam);
      success("Dados bancários actualizados com sucesso.");
      onSaved?.();
    } catch {
      error("Erro ao guardar dados bancários.");
    } finally {
      saving.current=false;setSavingBanking(false);
    }
  }

  return (<div className={compact?"space-y-4":"rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm"}>
                {!compact&&<div><h3 className="text-sm font-semibold">Dados bancários</h3><p className="mt-1 text-xs text-muted-foreground">Usados em documentos e instruções de pagamento da escola.</p></div>}
                {compact&&<p className="text-sm text-muted-foreground">Indique a conta utilizada para receber pagamentos.</p>}

                {!compact && <><div>
                  <label className="text-sm font-medium text-foreground" htmlFor={`${fieldId}-banco`}>Banco</label>
                  <input id={`${fieldId}-banco`} name="banco" autoComplete="organization"
                    disabled={savingBanking} className={inputClass}
                    value={data.banco}
                    onChange={(e) =>
                      onChange({ ...data, banco: e.target.value })
                    }
                    placeholder="Ex.: BAI"
                  />
                </div>

                <div>
                  <label className="text-sm font-medium text-foreground" htmlFor={`${fieldId}-titular`}>Titular da conta</label>
                  <input id={`${fieldId}-titular`} name="titular_conta" autoComplete="name"
                    disabled={savingBanking} className={inputClass}
                    value={data.titular_conta}
                    onChange={(e) =>
                      onChange({ ...data, titular_conta: e.target.value })
                    }
                    placeholder="Nome do titular"
                  />
                </div>

                </>}
                <div>
                  <label className="text-sm font-medium text-foreground" htmlFor={`${fieldId}-iban`}>IBAN</label>
                  <input id={`${fieldId}-iban`} name="iban" autoComplete="off" autoCapitalize="characters" spellCheck={false}
                    disabled={savingBanking} className={`${inputClass} font-mono uppercase`}
                    value={data.iban}
                    onChange={(e) =>
                      onChange({ ...data, iban: e.target.value.toUpperCase() })
                    }
                    placeholder="AO06..."
                  />
                </div>

                {!compact && <details open={true} className="space-y-3"><summary className="flex min-h-11 cursor-pointer list-none items-center rounded-xl px-1 text-sm font-medium text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none [&::-webkit-details-marker]:hidden">Outros dados (opcional)</summary>
                <div>
                  <label className="text-sm font-medium text-foreground" htmlFor={`${fieldId}-kwik`}>Chave KWIK</label>
                  <input id={`${fieldId}-kwik`} name="kwik_chave" autoComplete="tel"
                    disabled={savingBanking} className={inputClass}
                    value={data.kwik_chave}
                    onChange={(e) =>
                      onChange({ ...data, kwik_chave: e.target.value })
                    }
                    placeholder="Telefone ou chave KWIK"
                  />
                </div>

                <div>
                  <label className="text-sm font-medium text-foreground" htmlFor={`${fieldId}-conta`}>Número da conta</label>
                  <input id={`${fieldId}-conta`} name="numero_conta" autoComplete="off"
                    disabled={savingBanking} className={inputClass}
                    value={data.numero_conta}
                    onChange={(e) =>
                      onChange({ ...data, numero_conta: e.target.value })
                    }
                    placeholder="Opcional"
                  />
                </div>
                </details>}
                <div className="flex justify-end"><button type="button" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2.5 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none disabled:opacity-50" disabled={savingBanking||(compact&&!data.iban.trim())} onClick={()=>void saveBankingData()}>{savingBanking?"A guardar…":"Guardar dados bancários"}</button></div>
              </div>);
}
