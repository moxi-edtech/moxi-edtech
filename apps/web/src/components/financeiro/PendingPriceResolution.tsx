"use client";

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Check, Pencil } from "lucide-react";
import { PriceRuleFields } from "./PriceRuleFields";
import { saveFinanceiroPriceRule } from "@/lib/financeiroTabelasClient";
import { pendingPriceFields, pendingPriceGroups, pendingPriceMutation, pendingPriceValues, pendingPricePreview } from "@/lib/financeiro/pending-price-resolution";
import { classCourseLabel, pendingClassScope, type SetupPriceTarget, type SetupResolutionSnapshot } from "@/lib/setupStateContract";
import type { PriceRuleValues } from "@/lib/financeiro/price-rule-form";

const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50";
const secondary = "inline-flex items-center justify-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium disabled:opacity-50";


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
    return <div className="space-y-3"><p role="alert">Não consegui carregar a configuração deste ano lectivo.</p><button type="button" className={secondary} onClick={onRefresh}>Actualizar estado</button></div>;
  }
  const groups = pendingPriceGroups(snapshot, reason);
  const count = groups.reduce((total,g)=>total+g.targets.length,0);
  if (typeof expectedCount !== "number" || expectedCount !== count) {
    return <div className="space-y-3"><p role="alert">Não consegui confirmar a lista de preços por configurar.</p><button type="button" className={secondary} onClick={onRefresh}>Actualizar estado</button></div>;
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
      setError(e instanceof Error ? e.message : "Não foi possível guardar.");
    } finally { saving.current=false; setBusy(false); }
  };
  const scope = pendingClassScope(groups.flatMap(g=>g.targets),count);
  return <section className="space-y-3 text-sm">
    <p className="font-medium">{reason==="gratuidade"?"Gratuidade por confirmar":"Preços por configurar"}{scope?` · ${scope}`:""} · {year}</p>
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
          {ruleLabel && <p className="font-semibold">{ruleLabel}</p>}
          {targets.map(t=><p key={String(t.curso_id)+":"+String(t.classe_id)} className={ruleLabel?"text-muted-foreground":"font-semibold"}>{classCourseLabel(t)}</p>)}
          <p className="text-muted-foreground">{reason==="gratuidade" ? "Propina de 0 Kz por confirmar" : [target.missing_amount && "Propina por definir",target.missing_due && "Vencimento por definir"].filter(Boolean).join(" · ")}</p>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Ver detalhes</summary>
            <dl className="mt-2 space-y-1 text-sm">
              <div><dt className="text-muted-foreground">Ano lectivo</dt><dd>{year}</dd></div>
              <div><dt className="text-muted-foreground">Propina</dt><dd>{!target.rule?"Sem regra definida":target.rule.valor_mensalidade==null?"Não definida":new Intl.NumberFormat("pt-AO").format(target.rule.valor_mensalidade)+" Kz"}{target.rule?.valor_mensalidade===0?(target.rule.propina_zero_confirmada?" · Gratuitidade confirmada":" · Gratuitidade por confirmar"):""}</dd></div>
              <div><dt className="text-muted-foreground">Vencimento</dt><dd>{target.rule?.dia_vencimento==null?"Não definido":"Dia "+target.rule.dia_vencimento}</dd></div>
              <div><dt className="text-muted-foreground">Regra</dt><dd>{!target.rule?"Por criar":shared?ruleLabel:"Própria da classe e curso"}</dd></div>
            </dl>
          </details>
        </div>
        {edit?.key === key ? <form className="space-y-3" onSubmit={e=>{e.preventDefault();void save(target);}}>
          {edit.confirmFree ? <p>Confirmar propina mensal de 0 Kz{shared?" para esta regra partilhada":""}?</p> : <PriceRuleFields values={edit.values} fields={pendingPriceFields(target)} disabled={busy} onChange={(name,value)=>setEdit(old=>old?{...old,values:{...old.values,[name]:value}}:old)}/>}
          {shared && <p className="text-sm text-muted-foreground">Esta regra também pode ser utilizada por classes sem pendências. A alteração não se limita à lista acima.</p>}
          {preview&&<div className="space-y-2 border-t border-border pt-3">
            <p className="text-sm font-medium">{preview.scope}</p>
            {preview.changes.map(change=><div key={change.label} className="text-sm flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><span>{change.label}</span><span className="text-muted-foreground">{change.before} → <span className="font-medium text-foreground">{change.after}</span></span></div>)}
            {preview.pendingLabels.length>0&&<details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Classes com pendências nesta regra</summary><ul className="mt-2 space-y-1">{preview.pendingLabels.map(label=><li key={label}>{label}</li>)}</ul></details>}
          </div>}
          {error && <p role="alert" className="text-red-600">{error}</p>}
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
