"use client";

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Check, Pencil } from "lucide-react";
import { PriceRuleFields } from "./PriceRuleFields";
import { saveFinanceiroPriceRule } from "@/lib/financeiroTabelasClient";
import { pendingPriceFields, pendingPriceGroups, pendingPriceMutation, pendingPriceValues, pendingPricePreview } from "@/lib/financeiro/pending-price-resolution";
import { classCourseLabel, pendingClassScope, type SetupPriceTarget, type SetupResolutionSnapshot } from "@/lib/setupStateContract";
import type { PriceRuleValues } from "@/lib/financeiro/price-rule-form";
import { AssistErrorState, AssistEvidence, AssistImpactPreview, AssistPopover } from "@/components/assist/AssistExperience";
import { assistErrorMessage, assistMoneyLabel } from "@/lib/assist-experience";

const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none";
const secondary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none";


export default function PendingPriceResolution({ escolaId, year, snapshot, reason, expectedCount, onSaved, onRefresh, closeGuardRef }: {
  escolaId: string;
  year?: number | null;
  snapshot?: SetupResolutionSnapshot;
  reason: SetupPriceTarget["reason"];
  expectedCount?: number | null;
  onSaved: () => void;
  onRefresh: () => void;
  closeGuardRef?: MutableRefObject<(() => boolean) | null>;
}) {
  const [edit, setEdit] = useState<{ key: string; values: PriceRuleValues; confirmFree: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  useEffect(() => {
    if (!closeGuardRef) return;
    const guard = () => saving.current || edit !== null;
    closeGuardRef.current = guard;
    return () => { if (closeGuardRef.current === guard) closeGuardRef.current = null; };
  }, [closeGuardRef, edit]);
  if (!snapshot || !snapshot.active || !snapshot.session_id || year == null || !Array.isArray(snapshot.prices)) {
    return <AssistErrorState message="Não consegui carregar os preços deste ano lectivo. Nada foi alterado." onRetry={onRefresh} retryLabel="Verificar outra vez"/>;
  }
  const groups = pendingPriceGroups(snapshot, reason);
  const count = groups.reduce((total,g)=>total+g.targets.length,0);
  if (typeof expectedCount !== "number" || expectedCount !== count) {
    return <AssistErrorState message="Não consegui confirmar quais classes e cursos ainda precisam de preço. Nada foi alterado." onRetry={onRefresh} retryLabel="Verificar outra vez"/>;
  }
  const open = (key: string,target: SetupPriceTarget,confirmFree = false) => {
    setError(""); setEdit({key, values: pendingPriceValues(target), confirmFree});
  };
  const save = async (target: SetupPriceTarget) => {
    if (!edit || saving.current) return;
    setError("");
    saving.current = true; setBusy(true);
    try {
      const mutation = pendingPriceMutation(target, snapshot, year, edit.values, edit.confirmFree);
      await saveFinanceiroPriceRule(escolaId, mutation.method, mutation.payload);
      setEdit(null);
      onSaved();
    } catch (e) {
      setError(assistErrorMessage(e, "Não foi possível guardar. Verifique os valores e tente novamente."));
    } finally { saving.current=false; setBusy(false); }
  };
  const scope = pendingClassScope(groups.flatMap(g=>g.targets),count);
  return <section className="space-y-3 text-sm">
    <p className="text-muted-foreground">{reason==="gratuidade"?"Estas propinas estão a 0 Kz. Confirme se a gratuitidade é mesmo intencional.":"Vamos completar o que falta, aqui mesmo."}{scope?` ${scope} · ${year}.`:` Ano lectivo ${year}.`}</p>
    {count===0 && <p role="status">Não há pendências deste tipo.</p>}
    {groups.map(({key,target,targets})=>{
      const shared = !!target.rule && (!target.rule.curso_id || !target.rule.classe_id);
      const ruleLabel = !target.rule ? null : !target.rule.curso_id && !target.rule.classe_id ? "Regra de toda a escola" : shared ? "Regra partilhada" : null;
      let preview: ReturnType<typeof pendingPricePreview> | null = null;
      if (edit?.key===key) {
        try { preview=pendingPricePreview(target,snapshot,year,edit.values,edit.confirmFree); }
        catch { /* Incomplete input: never display an estimated change. */ }
      }
      return <article key={key} className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="space-y-1">
          {ruleLabel && <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{ruleLabel}</p><AssistPopover label="O que significa?"><p className="text-muted-foreground">O mesmo valor serve para várias classes e cursos. Ao alterar aqui, a mudança aplica-se a todos os que usam esta regra — mostro o alcance antes de guardar.</p></AssistPopover></div>}
          {targets.map(t=><p key={String(t.curso_id)+":"+String(t.classe_id)} className={ruleLabel?"text-muted-foreground":"font-semibold"}>{classCourseLabel(t)}</p>)}
          <p className="text-muted-foreground">{reason==="gratuidade" ? "Propina de 0 Kz por confirmar" : [target.missing_amount && "Propina por definir",target.missing_due && "Vencimento por definir"].filter(Boolean).join(" · ")}</p>
          <AssistEvidence items={[
            {label:"Ano lectivo",value:String(year)},
            {label:"Propina",value:!target.rule?"Sem regra definida":assistMoneyLabel(target.rule.valor_mensalidade)+(target.rule.valor_mensalidade===0?(target.rule.propina_zero_confirmada?" · Gratuitidade confirmada":" · Gratuitidade por confirmar"):"")},
            {label:"Vencimento",value:target.rule?.dia_vencimento==null?"Não definido":"Dia "+target.rule.dia_vencimento},
            {label:"Regra",value:!target.rule?"Por criar":shared?(ruleLabel??"Partilhada"):"Própria da classe e curso"},
          ]}/>
        </div>
        {edit?.key === key ? <form className="space-y-3" onSubmit={e=>{e.preventDefault();void save(target);}}>
          {edit.confirmFree ? <p>Confirmar propina mensal de 0 Kz{shared?" para esta regra partilhada":""}?</p> : <PriceRuleFields values={edit.values} fields={pendingPriceFields(target)} disabled={busy} onChange={(name,value)=>setEdit(old=>old?{...old,values:{...old.values,[name]:value}}:old)}/>}
          {shared && <p className="text-sm text-muted-foreground">Esta regra também pode ser utilizada por classes sem pendências. A alteração não se limita à lista acima.</p>}
          {preview&&<AssistImpactPreview impact={{scope:preview.scope,changes:preview.changes,pendingLabels:preview.pendingLabels}}/>}
          {error && <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex flex-wrap gap-2 justify-end">
            <button type="button" className={secondary} disabled={busy} onClick={()=>setEdit(null)}>Cancelar</button>
            <button type="submit" className={primary} disabled={busy||!preview||!preview.changes.length}><Check size={16}/>{busy?"A guardar…":edit.confirmFree?"Confirmar gratuidade":"Guardar"}</button>
          </div>
        </form> : <div className="flex flex-wrap gap-2">
          {reason==="gratuidade" && <button type="button" disabled={busy||!!edit} className={primary} onClick={()=>open(key,target,true)}><Check size={16}/> Confirmar gratuidade</button>}
          <button type="button" disabled={busy||!!edit||(!target.rule&&!target.classe_id)} className={reason==="gratuidade"?secondary:primary} onClick={()=>open(key,target)}><Pencil size={16}/>{target.missing_amount||reason==="gratuidade"?"Definir propina":"Definir vencimento"}</button>
        </div>}
      </article>;
    })}
  </section>;
}
