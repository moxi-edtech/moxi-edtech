"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject } from "react";
import { CalendarClock, Check, Pencil } from "lucide-react";
import { PriceRuleFields } from "./PriceRuleFields";
import { getSetupStateAuthEpoch, getSetupStateRevision, getSetupStateAuthScope, subscribeSetupStateAuthEpoch, subscribeSetupStateRevision } from "@/lib/setupStateClient";
import type { PriceRuleImpact } from "@/lib/financeiro/price-rule-impact";
import { saveFinanceiroPriceRule, fetchFinanceiroRuleImpact, fetchFinanceiroNewRuleImpact, fetchTuitionDuePolicy, fetchCompleteFinanceiroPriceRows } from "@/lib/financeiroTabelasClient";
import { pendingClassPriceTarget, pendingPriceFields, pendingPriceGroups, pendingPriceMutation, pendingPriceValues, pendingPricePreview } from "@/lib/financeiro/pending-price-resolution";
import { classCourseLabel, pendingClassScope, type SetupPriceTarget, type SetupResolutionSnapshot } from "@/lib/setupStateContract";
import { validDueDay, uniformDueDay } from "@/lib/financeiro/tuition-due-policy";
import type { PriceRuleValues } from "@/lib/financeiro/price-rule-form";
import { AssistErrorState, AssistEvidence, AssistImpactPreview, AssistPopover } from "@/components/assist/AssistExperience";
import { assistErrorMessage, assistMoneyLabel } from "@/lib/assist-experience";

const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none";
const field="min-h-11 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
type DueRow={id:string;ano_letivo:number;updated_at:string|null;dia_vencimento:number|null};
type DueEdit={scope:string;epoch:number;revision:number;status:"loading"|"unavailable"|"ready";day:string;expectedDay:number|null;rows:DueRow[];mode:"common"|"specific"};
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
  const epoch=useSyncExternalStore(subscribeSetupStateAuthEpoch,getSetupStateAuthEpoch,()=>0);
  const revision=useSyncExternalStore(subscribeSetupStateRevision,getSetupStateRevision,()=>0);
  const [edit, setEdit] = useState<{ key: string; target:SetupPriceTarget; values: PriceRuleValues; confirmFree: boolean; specific:boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const [impact,setImpact]=useState<{key:string;scopeKey:string;epoch:number;revision:number;status:"loading"|"unavailable"|"ready";value?:PriceRuleImpact;commonDay?:number|null}|null>(null);
  const impactRequest=useRef(0);
  const dueRequest=useRef(0);
  const [dueEdit,setDueEdit]=useState<DueEdit|null>(null);
  useEffect(()=>()=>{impactRequest.current++;dueRequest.current++;},[]);
  useEffect(() => {
    if (!closeGuardRef) return;
    const guard = () => saving.current || edit !== null || dueEdit!==null;
    closeGuardRef.current = guard;
    return () => { if (closeGuardRef.current === guard) closeGuardRef.current = null; };
  }, [closeGuardRef, edit,dueEdit]);
  if (!snapshot || !snapshot.active || !snapshot.session_id || year == null || !Array.isArray(snapshot.prices)) {
    return <AssistErrorState message="Não consegui carregar os preços deste ano lectivo. Nada foi alterado." onRetry={onRefresh} retryLabel="Verificar outra vez"/>;
  }
  const groups = pendingPriceGroups(snapshot, reason);
  const count = groups.reduce((total,g)=>total+g.targets.length,0);
  if (typeof expectedCount !== "number" || expectedCount !== count) {
    return <AssistErrorState message="Não consegui confirmar quais classes e cursos ainda precisam de preço. Nada foi alterado." onRetry={onRefresh} retryLabel="Verificar outra vez"/>;
  }
  const impactScopeKey=(target:SetupPriceTarget)=>JSON.stringify([escolaId,snapshot.session_id,year,target.curso_id,target.classe_id,target.rule?.id??null,target.rule?.updated_at??null]);
  const impactReady=(key:string,target:SetupPriceTarget)=>impact?.key===key&&impact.scopeKey===impactScopeKey(target)&&impact.epoch===getSetupStateAuthEpoch()&&impact.revision===getSetupStateRevision()&&impact.status==="ready";
  const loadImpact=(key:string,target:SetupPriceTarget)=>{
    const token=++impactRequest.current;
    const epoch=getSetupStateAuthEpoch(),revision=getSetupStateRevision(),scopeKey=impactScopeKey(target);
    if(!snapshot.session_id||year==null){setImpact(null);return;}
    const state={key,scopeKey,epoch,revision};
    setImpact({...state,status:"loading"});
    const scope={escolaId,sessionId:snapshot.session_id,year};
    const request=target.rule
      ?fetchFinanceiroRuleImpact({...scope,ruleId:target.rule.id},target.rule.updated_at)
      :fetchFinanceiroNewRuleImpact({...scope,cursoId:target.curso_id??null,classeId:target.classe_id??null});
    void Promise.all([request,fetchTuitionDuePolicy(escolaId,snapshot.session_id,year)]).then(([value,policy])=>{
      if(token===impactRequest.current&&epoch===getSetupStateAuthEpoch()&&revision===getSetupStateRevision()){
        if(!value||!policy||!policy.active){setImpact({...state,status:"unavailable"});return;}
        setImpact({...state,status:"ready",value,commonDay:policy.commonDay});
        if(policy.commonDay!==null)setEdit(old=>old?.key===key?{...old,values:{...old.values,dia:String(policy.commonDay)}}:old);
      }
    }).catch(()=>{if(token===impactRequest.current&&epoch===getSetupStateAuthEpoch())setImpact({...state,status:"unavailable"});});
  };
  const open = (key: string,target: SetupPriceTarget,confirmFree = false,specific=false) => {
    if(saving.current||dueEdit)return;
    const selected=specific?pendingClassPriceTarget(target):target;
    setError(""); setEdit({key,target:selected,values:pendingPriceValues(target),confirmFree,specific});
    loadImpact(key,selected);
  };
  const dueScope=JSON.stringify([escolaId,snapshot.session_id,year]);
  const dueCurrent=dueEdit?.scope===dueScope&&dueEdit.epoch===epoch&&dueEdit.revision===revision;
  const dueReady=dueCurrent&&dueEdit?.status==="ready";
  const openCommonDue=()=>{
    if(saving.current||edit||!snapshot.session_id||getSetupStateAuthScope()===null)return;
    const token=++dueRequest.current,epoch=getSetupStateAuthEpoch(),revision=getSetupStateRevision();
    const initial:DueEdit={scope:dueScope,epoch,revision,status:"loading",day:"",expectedDay:null,rows:[],mode:"common"};
    setError("");setDueEdit(initial);
    void Promise.all([fetchTuitionDuePolicy(escolaId,snapshot.session_id,year),fetchCompleteFinanceiroPriceRows<DueRow>(escolaId,year)]).then(([policy,rows])=>{
      if(token!==dueRequest.current||epoch!==getSetupStateAuthEpoch()||revision!==getSetupStateRevision())return;
      if(!policy?.active||rows.some(r=>r.updated_at!==null&&(typeof r.updated_at!=="string"||!Number.isFinite(Date.parse(r.updated_at))))){
        setDueEdit({...initial,status:"unavailable"});return;
      }
      const day=policy.commonDay??uniformDueDay(rows);
      setDueEdit({...initial,status:"ready",day:validDueDay(day)?String(day):"",expectedDay:policy.commonDay,rows});
    }).catch(()=>{if(token===dueRequest.current&&epoch===getSetupStateAuthEpoch())setDueEdit({...initial,status:"unavailable"});});
  };
  const saveCommonDue=async()=>{
    if(!dueEdit||!dueReady||saving.current||edit||dueEdit.epoch!==getSetupStateAuthEpoch()||dueEdit.revision!==getSetupStateRevision())return;
    const day=dueEdit.mode==="specific"?null:Number(dueEdit.day);
    if(day!==null&&!validDueDay(day)||day===dueEdit.expectedDay)return;
    saving.current=true;setBusy(true);setError("");
    try{
      const result=await saveFinanceiroPriceRule(escolaId,"PATCH",{collection_policy:true,session_id:snapshot.session_id,ano_letivo:year,common_day:day,expected_day:dueEdit.expectedDay,
        expected_rules:dueEdit.rows.map(({id,updated_at})=>({id,updated_at}))},dueEdit.epoch);
      if(result.common_day!==day)throw new Error("Não consegui confirmar o vencimento. Verifique novamente.");
      dueRequest.current++;setDueEdit(null);onSaved();
    }catch(e){setError(assistErrorMessage(e,"Não foi possível guardar o vencimento."));}
    finally{saving.current=false;setBusy(false);}
  };
  const save = async (target: SetupPriceTarget) => {
    if (!edit || saving.current || dueEdit || target!==edit.target || !impactReady(edit.key,target)) return;
    setError("");
    saving.current = true; setBusy(true);
    try {
      const mutation = pendingPriceMutation(target, snapshot, year, edit.values, edit.confirmFree);
      await saveFinanceiroPriceRule(escolaId, mutation.method, mutation.payload,impact!.epoch);
      impactRequest.current++;setImpact(null);setEdit(null);
      onSaved();
    } catch (e) {
      setError(assistErrorMessage(e, "Não foi possível guardar. Verifique os valores e tente novamente."));
    } finally { saving.current=false; setBusy(false); }
  };
  const scope = pendingClassScope(groups.flatMap(g=>g.targets),count);
  return <section className="space-y-3 text-sm">
    <p className="text-muted-foreground">{reason==="gratuidade"?"Estas propinas estão a 0 Kz. Confirme se a gratuitidade é mesmo intencional.":"Vamos completar o que falta, aqui mesmo."}{scope?` ${scope} · ${year}.`:` Ano lectivo ${year}.`}</p>
    {count===0 && <p role="status">Não há pendências deste tipo.</p>}
    {count>0&&<section aria-label="Vencimento das propinas" className="space-y-3 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Vencimento das propinas</h3>
        {!dueEdit&&<button type="button" className={secondary} disabled={busy||!!edit} onClick={openCommonDue}><CalendarClock size={16}/> Definir vencimento comum</button>}</div>
      {dueEdit&&<div className="space-y-3">
        {dueCurrent&&dueEdit.status==="loading"?<p role="status">A consultar os vencimentos…</p>:!dueReady?<AssistErrorState message="Não consegui confirmar o preçário completo." onRetry={openCommonDue} retryLabel="Verificar novamente"/>:
          <form className="space-y-3" onSubmit={e=>{e.preventDefault();void saveCommonDue();}}>
            <fieldset disabled={busy} className="space-y-2">
              <legend className="sr-only">Modo de vencimento</legend>
              <label className="flex min-h-11 items-center gap-2"><input type="radio" name="assist-due-mode" checked={dueEdit.mode==="common"} onChange={()=>setDueEdit(old=>old?{...old,mode:"common"}:old)}/> Mesmo vencimento para todas as classes</label>
              <label className="flex min-h-11 items-center gap-2"><input type="radio" name="assist-due-mode" checked={dueEdit.mode==="specific"} onChange={()=>setDueEdit(old=>old?{...old,mode:"specific"}:old)}/> Vencimento por classe ou curso</label>
              {dueEdit.mode==="common"&&<label className="block space-y-1">Dia de vencimento<select className={field} value={dueEdit.day} onChange={e=>setDueEdit(old=>old?{...old,day:e.target.value}:old)}><option value="">Seleccionar dia</option>{Array.from({length:28},(_,i)=><option key={i+1} value={i+1}>Dia {i+1}</option>)}</select></label>}
            </fieldset>
            <p className="text-muted-foreground">{dueEdit.mode==="common"?`Aplica-se ao ano lectivo ${year}, a ${dueEdit.rows.length} regras de preço existentes e às novas. Não altera os valores nem as propinas já emitidas.`:"Os vencimentos actuais mantêm-se; poderá definir outros por classe ou curso."}</p>
            <button type="submit" className={primary} disabled={busy||(dueEdit.mode==="common"?(!validDueDay(Number(dueEdit.day))||Number(dueEdit.day)===dueEdit.expectedDay):dueEdit.expectedDay===null)}><Check size={16}/> Guardar vencimento</button>
          </form>}
        {error&&<p role="alert" className="text-red-600 dark:text-red-400">{error}</p>}
        <button type="button" className={secondary} disabled={busy} onClick={()=>{dueRequest.current++;setDueEdit(null);setError("");}}>Cancelar</button>
      </div>}
    </section>}
    {groups.map(({key,target,targets})=>{
      const shared = !!target.rule && (!target.rule.curso_id || !target.rule.classe_id);
      const ruleLabel = !target.rule ? null : !target.rule.curso_id && !target.rule.classe_id ? "Regra de toda a escola" : shared ? "Regra partilhada" : null;
      const editing=edit?.key===key?edit:null;
      const selectedTarget=editing?.target??target;
      let preview: ReturnType<typeof pendingPricePreview> | null = null;
      if (edit?.key===key) {
        try { preview=pendingPricePreview(selectedTarget,snapshot,year,edit.values,edit.confirmFree); }
        catch { /* Incomplete input: never display an estimated change. */ }
      }
      return <article key={key} className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="space-y-1">
          {ruleLabel && <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{ruleLabel}</p><AssistPopover label="O que significa?"><p className="text-muted-foreground">O mesmo valor serve para várias classes e cursos. Ao alterar aqui, a mudança aplica-se a todos os que usam esta regra.</p></AssistPopover></div>}
          {shared&&targets.length>1?<details className="text-sm"><summary className="cursor-pointer min-h-11 flex items-center font-medium">Ver classes e cursos ({targets.length})</summary><div className="space-y-1">{targets.map(t=><p key={String(t.curso_id)+":"+String(t.classe_id)} className="text-muted-foreground">{classCourseLabel(t)}</p>)}</div></details>:targets.map(t=><p key={String(t.curso_id)+":"+String(t.classe_id)} className={ruleLabel?"text-muted-foreground":"font-semibold"}>{classCourseLabel(t)}</p>)}
          <p className="text-muted-foreground">{reason==="gratuidade" ? "Propina de 0 Kz por confirmar" : [target.missing_amount && "Propina por definir",target.missing_due && "Vencimento por definir"].filter(Boolean).join(" · ")}</p>
          <AssistEvidence items={[
            {label:"Ano lectivo",value:String(year)},
            {label:"Propina",value:!target.rule?"Sem regra definida":assistMoneyLabel(target.rule.valor_mensalidade)+(target.rule.valor_mensalidade===0?(target.rule.propina_zero_confirmada?" · Gratuitidade confirmada":" · Gratuitidade por confirmar"):"")},
            {label:"Vencimento",value:target.rule?.dia_vencimento==null?"Não definido":"Dia "+target.rule.dia_vencimento},
            {label:"Regra",value:!target.rule?"Por criar":shared?(ruleLabel??"Partilhada"):"Própria da classe e curso"},
          ]}/>
        </div>
        {edit?.key === key ? <form className="space-y-3" onSubmit={e=>{e.preventDefault();void save(selectedTarget);}}>
          {edit.specific&&<p className="font-semibold">{classCourseLabel(selectedTarget)} · Regra própria</p>}
          {edit.confirmFree ? <p>Confirmar propina mensal de 0 Kz{shared?" para esta regra partilhada":""}?</p> : <PriceRuleFields values={edit.values} fields={pendingPriceFields(selectedTarget).filter(field=>field!=="dia"||impact?.commonDay==null)} disabled={busy} onChange={(name,value)=>setEdit(old=>old?{...old,values:{...old.values,[name]:value}}:old)}/>}
          {impactReady(key,selectedTarget)&&impact?.commonDay!=null&&!edit.confirmFree&&<p className="text-sm text-muted-foreground">Vencimento comum: dia {impact.commonDay}.</p>}
          {shared&&!edit.specific && <p className="text-sm text-muted-foreground">Esta regra também pode ser utilizada por classes sem pendências. A alteração não se limita à lista acima.</p>}
          {edit.specific&&<p className="text-sm text-muted-foreground">As outras classes mantêm os valores actuais. Confirme também os valores herdados de matrícula, rematrícula e multa.</p>}
          {preview&&<AssistImpactPreview impact={{scope:preview.scope,changes:preview.changes,pendingLabels:preview.pendingLabels}}/>}
          {impact?.key===key&&impact.epoch===epoch&&impact.revision===revision&&impact.status==="loading"&&<p role="status" className="text-sm text-muted-foreground">A verificar as classes abrangidas…</p>}
          {impact?.key===key&&(impact.status==="unavailable"||impact.epoch!==epoch||impact.revision!==revision||impact.status==="ready"&&!impactReady(key,selectedTarget))&&<AssistErrorState message="Não consegui confirmar o alcance desta regra." onRetry={()=>loadImpact(key,selectedTarget)} retryLabel="Verificar novamente"/>}
          {impactReady(key,selectedTarget)&&impact?.value&&<p className="text-sm text-muted-foreground">{selectedTarget.rule?"Esta regra é utilizada em":"A nova regra abrangerá"} {impact.value.coveredClasses} {impact.value.coveredClasses===1?"classe":"classes"}, com {impact.value.activeEnrollments} {impact.value.activeEnrollments===1?"matrícula activa":"matrículas activas"}. São os dados no momento da consulta.</p>}
          {error && <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex flex-wrap gap-2 justify-end">
            <button type="button" className={secondary} disabled={busy} onClick={()=>{impactRequest.current++;setImpact(null);setEdit(null);}}>Cancelar</button>
            <button type="submit" className={primary} disabled={busy||!preview||!preview.changes.length||!impactReady(key,selectedTarget)}><Check size={16}/>{busy?"A guardar…":edit.confirmFree?"Confirmar gratuidade":"Guardar"}</button>
          </div>
        </form> : <div className="space-y-3">
          {shared&&targets.some(t=>t.classe_id)&&<label className="block space-y-1 font-medium">Definir por classe
            <select className={field} value="" disabled={busy||!!edit||!!dueEdit} onChange={e=>{const choice=targets.find(t=>JSON.stringify([t.curso_id,t.classe_id])===e.target.value);if(choice)open(key,choice,false,true);}}>
              <option value="">Seleccionar classe e curso</option>{targets.filter(t=>t.classe_id).map(t=><option key={JSON.stringify([t.curso_id,t.classe_id])} value={JSON.stringify([t.curso_id,t.classe_id])}>{classCourseLabel(t)}</option>)}
            </select></label>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy||!!edit||!!dueEdit||(!target.rule&&!target.classe_id)} className={shared?secondary:primary} onClick={()=>open(key,target)}><Pencil size={16}/>{shared?"Alterar regra comum":target.missing_amount||reason==="gratuidade"?"Definir propina":"Definir vencimento"}</button>
            {reason==="gratuidade" && <button type="button" disabled={busy||!!edit||!!dueEdit} className={secondary} onClick={()=>open(key,target,true)}><Check size={16}/> {shared?"Confirmar gratuidade da regra comum":"Confirmar gratuidade"}</button>}
          </div>
        </div>}
      </article>;
    })}
  </section>;
}
