"use client";
import { useId,useRef,useState } from "react";
import { flushSync } from "react-dom";
import { ArrowLeft,Plus,Pencil,Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { mathMarkup } from "@/lib/provas/math";
import { parseMath,modelMathTree,type MathNode } from "@/lib/provas/formulaAst";
import RecursiveFormulaEditor from "./RecursiveFormulaEditor";
import { recoverEditableExpression,formulaValueSlots,updateFormulaValues } from "@/lib/provas/formulaRecovery";
import { composeExpression,formulaCategories,formulaModels,formulaOperators,partExpression,modelExpression,completeExpression,modelStarter,MAX_FORMULA_PARTS,type FormulaCategory,type FormulaModelId,type FormulaOperator,type FormulaPart } from "@/lib/provas/formulaModels";

/** Lossless fallback for valid imported LaTeX outside the structural grammar.
 * Never replace the original just because the user opened the editor. */
function ImportedFormulaEditor({initial,onInsert,onCancel,onVisual,disabled}:{initial:string;onInsert:(value:string)=>void;onCancel:()=>void;onVisual:(nodes:MathNode[])=>void;disabled:boolean}){
 const rawId=useId();
 const valueId=useId();
 const invalidId=useId();
 const [raw,setRaw]=useState(initial);
 const [mode,setMode]=useState<"values"|"raw">("values");
 const [values,setValues]=useState(()=>formulaValueSlots(initial).map(slot=>slot.value));
 const [active,setActive]=useState<number|null>(null);
 const importedValueInput=useRef<HTMLInputElement>(null);
 function selectImportedValue(index:number){
  if(disabled)return;
  // Mount the input during the user gesture, before requesting the native keyboard.
  flushSync(()=>setActive(index));
  importedValueInput.current?.focus();
  importedValueInput.current?.select();
 }
 const slots=formulaValueSlots(initial);
 const candidate=mode==="raw"?raw:slots.length?updateFormulaValues(initial,values):initial;
 const valid=candidate!==null&&completeExpression(candidate);
 const visual=valid&&candidate!==null?parseMath(candidate):null;
 return <section aria-label="Editor matemático" className="min-w-0 space-y-3">
  <h3 className="text-base font-semibold text-klasse-green dark:text-foreground">Editar fórmula importada</h3>
  <div aria-label="Pré-visualização da expressão" className="flex min-h-24 items-center justify-center overflow-x-auto rounded-xl border border-border bg-card p-3 text-2xl"><Formula value={valid?candidate:initial}/></div>
  {!valid&&<p id={invalidId} role="status" className="text-xs text-destructive">Alteração inválida. A pré-visualização mostra a fórmula original.</p>}
  {mode==="values"?<>
   <p className="text-xs text-muted-foreground">{slots.length?"Toque num valor para editar sem alterar a estrutura original.":"Esta estrutura não permite edição visual segura. A fórmula original será preservada."}</p>
   <div role="group" aria-label="Valores da fórmula importada" className="flex flex-wrap gap-2">{slots.map((slot,i)=><button key={slot.start} type="button" data-formula-entry-action={i===0?"true":undefined} aria-label={"Valor "+(i+1)+": "+values[i]} aria-pressed={active===i} aria-controls={active===i?valueId:undefined} disabled={disabled} onPointerDown={event=>{if(document.activeElement===importedValueInput.current)event.preventDefault();}} onClick={()=>selectImportedValue(i)} className={"min-h-11 min-w-11 rounded-xl border px-2 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 "+(active===i?"border-klasse-gold bg-klasse-gold/10":"border-border")}>{values[i]||"□"}</button>)}</div>
   {active!==null&&<label className="grid gap-1 text-sm">Valor {active+1}<input id={valueId} ref={importedValueInput} aria-label={"Valor "+(active+1)} aria-invalid={!valid} aria-describedby={!valid?invalidId:undefined} type="text" inputMode="decimal" maxLength={16} autoComplete="off" autoCapitalize="off" spellCheck={false} value={values[active]} disabled={disabled} onChange={e=>setValues(v=>v.map((old,i)=>i===active?e.target.value:old))} className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base focus:ring-4 focus:ring-klasse-gold/20"/></label>}
   <Button type="button" variant="ghost" disabled={disabled||!valid} onClick={()=>{setRaw(candidate??initial);setMode("raw");}}>Edição avançada (LaTeX)</Button>
  </>:<div className="grid gap-1 text-sm"><label htmlFor={rawId}>Expressão em LaTeX</label><textarea id={rawId} className="min-h-24 w-full rounded-xl border border-border bg-background p-3 font-mono text-base" autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={300} disabled={disabled} value={raw} onChange={e=>setRaw(e.target.value)}/></div>}
  {visual&&<Button type="button" variant="outline" disabled={disabled} onClick={()=>onVisual(visual)}>Editar por blocos</Button>}
  <div className="grid grid-cols-2 gap-2"><Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button><Button type="button" tone="gold" disabled={disabled||!valid} onClick={()=>{if(!disabled&&valid&&candidate!==null)onInsert(candidate);}}>Actualizar fórmula</Button></div>
 </section>;
}
function Formula({value}:{value:string|null}){
 const html=value?mathMarkup(value):null;
 return html?<span className="inline-block max-w-full overflow-x-auto align-middle" dangerouslySetInnerHTML={{__html:html}}/>:<span className="text-sm text-muted-foreground">Preencha os campos.</span>;
}
export default function MobileFormulaInput({initial,onInsert,onCancel,disabled=false}:{initial:string;onInsert:(latex:string)=>void;onCancel:()=>void;disabled?:boolean}){
 const [recovered]=useState(()=>recoverEditableExpression(initial));
 const [parts,setParts]=useState<FormulaPart[]>(recovered.parts);
 const [recursive,setRecursive]=useState<MathNode[]|null>(()=>initial?parseMath(initial):null);
 const [recursiveOrigin,setRecursiveOrigin]=useState<"existing"|"model"|"legacy">("existing");
 const [ending,setEnding]=useState(recovered.ending);
 const [groupStart,setGroupStart]=useState<number|null>(null);
 const [operatorOpen,setOperatorOpen]=useState<number|null>(null);
 const nextId=useRef(12);
 const [category,setCategory]=useState<FormulaCategory>("Aritmética");
 const [picking,setPicking]=useState(!initial);
 const [editing,setEditing]=useState<number|null>(null);
 const [chosen,setChosen]=useState<FormulaModelId|null>(null);
 const [values,setValues]=useState<string[]>([]);
 const [parameterSource,setParameterSource]=useState<string|null>(null);
 const [parameterValues,setParameterValues]=useState<string[]>([]);
 const parameterSlots=parameterSource===null?[]:formulaValueSlots(parameterSource);
 const parameterDraft=parameterSource===null?null:updateFormulaValues(parameterSource,parameterValues);
 const model=formulaModels.find(m=>m.id===chosen);
 const draft=chosen?modelExpression(chosen,values):null;
 const current=composeExpression(parts,ending);
 const [error,setError]=useState("");
 function choose(id:FormulaModelId){
  const m=formulaModels.find(v=>v.id===id);if(!m)return;
  if(editing===null&&!parts.length){const tree=modelMathTree(id);if(tree){setRecursiveOrigin("model");setRecursive(tree);setError("");return;}}
  if(id==="soma_fracoes"&&editing===null){
   if(parts.length+2>MAX_FORMULA_PARTS){setError("Limite de 12 termos.");return;}
   const seed=modelStarter(id,m.fields.map(f=>f.example)).map(p=>({...p,id:nextId.current++}));
   setParts(p=>[...p,...seed]);leavePicker();return;
  }
  setChosen(id);setValues(m.fields.map(f=>f.example));setError("");
 }
 function edit(part:FormulaPart){
  if("existing" in part){setEditing(part.id);setChosen(null);setPicking(true);setParameterSource(part.existing);setParameterValues(formulaValueSlots(part.existing).map(s=>s.value));return;}
  setParameterSource(null);
  setEditing(part.id);setChosen(part.model);setValues([...part.values]);setPicking(true);
 }
 function leavePicker(){setPicking(false);setChosen(null);setEditing(null);setParameterSource(null);setError("");}
 function saveValues(insertNow=false){
  if(disabled||parameterDraft===null||editing===null)return;
  const next=parts.map(p=>p.id===editing?{id:p.id,operator:p.operator,opens:p.opens,closes:p.closes,existing:parameterDraft}:p);
  if(insertNow){const result=composeExpression(next,ending);if(!result){setError("A expressão está incompleta ou excede o limite.");return;}onInsert(result);return;}
  setParts(next);leavePicker();
 }
 function savePart(insertNow=false){
  if(disabled||!chosen||!draft||!completeExpression(draft)||(editing===null&&parts.length>=MAX_FORMULA_PARTS))return;
  const previous=parts.find(p=>p.id===editing);
  const item:FormulaPart={id:previous?.id??nextId.current++,operator:previous?.operator??"+",opens:previous?.opens,closes:previous?.closes,model:chosen,values:[...values]};
  const next=editing===null?[...parts,item]:parts.map(p=>p.id===editing?item:p);
  if(insertNow){
   const result=composeExpression(next,ending);
   if(!result){setError("A expressão está incompleta ou excede o limite de 300 caracteres.");return;}
   onInsert(result);return;
  }
  setParts(next);leavePicker();
 }
 function remove(id:number){const item=parts.find(v=>v.id===id);if(!item)return;const next=parts.filter(v=>v.id!==id);if((item.opens||item.closes)&&next.length&&!composeExpression(next,ending)){setError("Retire os parênteses antes de remover este termo.");return;}setParts(next);setGroupStart(null);setOperatorOpen(null);setError("");}
 function updateTerm(id:number,index:number,value:string){setParts(p=>p.map(v=>v.id===id&&"model" in v?{...v,values:v.values.map((x,j)=>j===index?value:x)}:v));setError("");}
 function addTerm(model:FormulaModelId){if(disabled||parts.length>=MAX_FORMULA_PARTS)return;const m=formulaModels.find(x=>x.id===model);if(!m)return;setParts(p=>[...p,{id:nextId.current++,operator:"+",model,values:m.fields.map(f=>f.example)}]);setError("");}
 function groupAt(index:number){if(groupStart===null){setGroupStart(index);return;}const from=Math.min(groupStart,index),to=Math.max(groupStart,index);const next=parts.map((p,i)=>({...p,opens:(p.opens??0)+(i===from?1:0),closes:(p.closes??0)+(i===to?1:0)}));if(composeExpression(next,ending))setParts(next);else setError("Não foi possível agrupar estes termos.");setGroupStart(null);}
 function submit(){if(disabled)return;if(!current){setError("A expressão está incompleta ou excede o limite de 300 caracteres.");return;}onInsert(current);}
 const insertLabel=initial?"Actualizar fórmula":"Inserir fórmula";
 function openRecursive(source:string|null){if(disabled)return;const tree=source===null?null:parseMath(source);if(!tree){setError("Esta expressão contém uma estrutura ainda não reconhecida. Pode manter a fórmula original ou editar os valores disponíveis.");return;}setRecursiveOrigin("legacy");setRecursive(tree);setError("");}
 function customizeDraft(){if(!chosen||!draft)return;const previous=parts.find(p=>p.id===editing);const item:FormulaPart={id:previous?.id??nextId.current,operator:previous?.operator??"+",opens:previous?.opens,closes:previous?.closes,model:chosen,values:[...values]};const next=editing===null?[...parts,item]:parts.map(p=>p.id===editing?item:p);openRecursive(composeExpression(next,ending));}
 if(initial&&!recursive&&!parseMath(initial))return <ImportedFormulaEditor initial={initial} disabled={disabled} onInsert={onInsert} onCancel={onCancel} onVisual={tree=>{setRecursiveOrigin("existing");setRecursive(tree);}}/>;
 if(recursive)return <RecursiveFormulaEditor initial={recursive} onInsert={onInsert} onBack={()=>{if(recursiveOrigin==="existing")onCancel();else setRecursive(null);}} disabled={disabled} label={insertLabel}/>;
 return <section aria-label="Editor matemático" className="min-w-0 space-y-3">
  <div><h3 className="text-base font-semibold text-klasse-green dark:text-foreground">Expressão matemática</h3><p className="text-xs text-muted-foreground">Escolha um modelo ou combine termos e operadores.</p></div>
  {!initial&&!parts.length&&!chosen&&parameterSource===null&&<Button type="button" tone="gold" className="w-full" disabled={disabled} onClick={()=>{setRecursiveOrigin("model");setRecursive([]);setError("");}}><Plus/> Criar expressão livre</Button>}
  {picking?(parameterSource!==null?<div className="space-y-3">
   <p className="text-sm font-medium">Editar valores da fórmula</p>
   <div aria-label="Pré-visualização dos valores" className="flex min-h-24 items-center justify-center overflow-x-auto rounded-xl border border-border bg-card p-3 text-2xl"><Formula value={parameterSlots.length?parameterDraft:parameterSource}/></div>
   {parameterSlots.length>0?<><p className="text-xs text-muted-foreground">Altere os números pela ordem em que aparecem. A estrutura, variáveis e operadores são preservados.</p><div className="grid grid-cols-2 gap-2">{parameterSlots.map((slot,i)=><label key={slot.start} className="grid min-w-0 gap-1 text-xs font-medium">Valor {i+1}<input type="text" inputMode="decimal" maxLength={16} autoComplete="off" disabled={disabled} className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-base focus:outline-none focus:ring-4 focus:ring-klasse-gold/20" value={parameterValues[i]??""} onChange={e=>setParameterValues(v=>v.map((x,j)=>i===j?e.target.value:x))}/></label>)}</div><Button type="button" variant="outline" className="w-full" disabled={disabled||!parameterDraft} onClick={()=>saveValues()}>Guardar valores</Button></>:<p className="text-xs text-muted-foreground">Esta estrutura não permite editar os valores com segurança no telemóvel. A expressão original permanece intacta.</p>}
   <Button type="button" variant="outline" className="w-full" disabled={disabled||!current} onClick={()=>openRecursive(current)}><Pencil/> Personalizar estrutura</Button>
   <Button type="button" variant="ghost" className="w-full" disabled={disabled} onClick={()=>{setParameterSource(null);setChosen(null);}}>Substituir por modelo</Button>
  </div>:model?<div className="space-y-3">
   <div className="flex items-center justify-between gap-2"><p className="text-sm font-medium">{model.label}</p><Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={()=>setChosen(null)}>Trocar modelo</Button></div>
   <div aria-label="Pré-visualização do modelo" className="flex min-h-24 items-center justify-center overflow-x-auto rounded-xl border border-border bg-card p-3 text-2xl"><Formula value={draft}/></div>{parts.length>0&&<div className="rounded-xl bg-muted/30 p-2 text-center text-sm"><span className="text-xs text-muted-foreground">Expressão actual </span><Formula value={current}/></div>}
   <div className="grid grid-cols-2 gap-2">{model.fields.map((f,i)=><div key={f.label} className="grid min-w-0 gap-1 text-xs font-medium"><label htmlFor={"provas-mobile-value-"+i}>{f.label}</label><div className="flex min-w-0 items-center gap-1">
    <input id={"provas-mobile-value-"+i} type="text" inputMode={f.kind==="variable"?"text":"decimal"} autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} maxLength={16} disabled={disabled} className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-background px-2 text-base tabular-nums focus:outline-none focus:ring-4 focus:ring-klasse-gold/20 focus:border-klasse-gold" value={values[i]??""} onChange={e=>{setValues(v=>v.map((x,j)=>i===j?e.target.value:x));setError("");}}/>
    {f.kind==="number"&&<button type="button" aria-label={"Alterar sinal de "+f.label} disabled={disabled} className="min-h-11 min-w-11 shrink-0 rounded-xl border border-border text-base focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20" onClick={()=>setValues(v=>v.map((x,j)=>i===j?(x.startsWith("-")?x.slice(1):"-"+x):x))}>±</button>}
   </div></div>)}</div>
   <Button type="button" variant="outline" className="w-full" disabled={disabled||!draft||!completeExpression(draft)||(editing===null&&parts.length>=MAX_FORMULA_PARTS)} onClick={()=>savePart()}><Plus/> {editing===null?"Adicionar à expressão":"Guardar componente"}</Button>
   <Button type="button" variant="ghost" className="w-full" disabled={disabled||!draft||!completeExpression(draft)} onClick={customizeDraft}><Pencil/> Personalizar estrutura</Button>
  </div>:<div className="space-y-3">
   <label className="grid gap-1 text-xs font-medium">Categoria<select aria-label="Categoria de modelos" value={category} disabled={disabled} onChange={e=>setCategory(e.target.value as FormulaCategory)} className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base focus:outline-none focus:ring-4 focus:ring-klasse-gold/20">{formulaCategories.map(v=><option key={v}>{v}</option>)}</select></label>
   <div className="grid grid-cols-2 gap-2" aria-label="Modelos matemáticos">{formulaModels.filter(m=>m.category===category).map(m=><button key={m.id} type="button" aria-label={m.label} disabled={disabled} className="flex min-h-20 min-w-0 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card p-2 text-center hover:border-primary/30 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20" onClick={()=>choose(m.id)}><span className="text-xl"><Formula value={m.sample}/></span><span className="text-xs font-medium">{m.label}</span></button>)}</div>
  </div>):<div className="space-y-3">
   <div aria-label="Pré-visualização da expressão" className="flex min-h-24 items-center justify-center overflow-x-auto rounded-xl border border-border bg-card p-3 text-2xl"><Formula value={current}/></div>
   <ol aria-label="Componentes da expressão" className="space-y-2">
    {parts.map((part,index)=><li key={part.id} className="space-y-2">
     {index>0&&<div className="space-y-1"><div className="flex justify-center"><button type="button" aria-label={"Alterar operador do componente "+(index+1)} aria-expanded={operatorOpen===part.id} disabled={disabled} onClick={()=>setOperatorOpen(v=>v===part.id?null:part.id)} className="min-h-11 min-w-14 rounded-xl border border-border bg-background px-3 text-lg font-semibold focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20">{formulaOperators.find(o=>o.id===part.operator)?.label}</button></div>{operatorOpen===part.id&&<div role="group" aria-label={"Operador do componente "+(index+1)} className="flex flex-wrap items-center justify-center gap-1 rounded-xl border border-border p-2">{formulaOperators.map(op=><button key={op.id} type="button" aria-label={"Operador "+op.label+" do componente "+(index+1)} aria-pressed={part.operator===op.id} disabled={disabled} onClick={()=>{setParts(p=>p.map(v=>v.id===part.id?{...v,operator:op.id}:v));setOperatorOpen(null);setError("");}} className={"min-h-11 min-w-11 rounded-xl border text-base "+(part.operator===op.id?"border-primary/25 bg-accent text-accent-foreground font-semibold":"border-border")}>{op.label}</button>)}</div>}</div>}
     <div className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-card p-2"><div className="min-w-0 flex-1"><p className="text-xs text-muted-foreground">{"existing" in part?"Expressão existente":formulaModels.find(m=>m.id===part.model)?.label}</p><div className="text-lg">{(part.opens??0)>0&&"(".repeat(part.opens??0)}<Formula value={partExpression(part)}/>{(part.closes??0)>0&&")".repeat(part.closes??0)}</div></div>
      <Button type="button" size="sm" variant="ghost" aria-label={"Editar componente "+(index+1)} disabled={disabled} onClick={()=>edit(part)}><Pencil/><span className="sr-only">Editar</span></Button>
      <Button type="button" size="sm" variant="ghost" className="text-destructive" aria-label={"Remover componente "+(index+1)} disabled={disabled} onClick={()=>remove(part.id)}><Trash2/><span className="sr-only">Remover</span></Button>
     </div>{!("existing" in part)&&(part.model==="numero"||part.model==="fracao")&&<div className={"grid gap-2 "+(part.model==="fracao"?"grid-cols-2":"grid-cols-1")}>{part.values.map((value,i)=>{const label=part.model==="numero"?"Valor":i===0?"Numerador":"Denominador";return <div key={i} className="min-w-0 space-y-1"><label className="block text-xs text-muted-foreground" htmlFor={"termo-"+part.id+"-"+i}>{label}</label><div className="flex min-w-0 gap-1"><input id={"termo-"+part.id+"-"+i} aria-label={label+" do termo "+(index+1)} type="text" inputMode="decimal" autoComplete="off" maxLength={16} value={value} disabled={disabled} onChange={e=>updateTerm(part.id,i,e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-2 text-base tabular-nums focus:outline-none focus:ring-4 focus:ring-klasse-gold/20"/><button type="button" aria-label={"Alterar sinal de "+label.toLowerCase()+" do termo "+(index+1)} disabled={disabled} className="min-h-11 min-w-11 rounded-xl border border-border" onClick={()=>updateTerm(part.id,i,value.startsWith("-")?value.slice(1):"-"+value)}>±</button></div></div>;})}</div>}{groupStart!==null&&<Button type="button" size="sm" variant="outline" className="w-full" onClick={()=>groupAt(index)}>{groupStart===index?"Agrupar só este termo":"Terminar grupo neste termo"}</Button>}
    </li>)}
   </ol>
   <div className="grid grid-cols-2 gap-2">
    <Button type="button" variant="outline" disabled={disabled||parts.length>=MAX_FORMULA_PARTS} onClick={()=>addTerm("numero")}><Plus/> Número</Button>
    <Button type="button" variant="outline" disabled={disabled||parts.length>=MAX_FORMULA_PARTS} onClick={()=>addTerm("fracao")}><Plus/> Fracção</Button>
   </div>
   <Button type="button" variant="outline" className="w-full" disabled={disabled||parts.length>=MAX_FORMULA_PARTS} onClick={()=>{setPicking(true);setChosen(null);setEditing(null);}}><Plus/> Adicionar componente</Button>
   <div className="flex flex-wrap gap-2">
    <Button type="button" variant={ending?"secondary":"outline"} aria-pressed={ending} disabled={disabled||!parts.length} onClick={()=>{setEnding(v=>!v);setError("");}}>{ending?"Remover = final":"Terminar com ="}</Button>
    <Button type="button" variant="outline" disabled={disabled||parts.length<2} onClick={()=>{setGroupStart(v=>v===null?0:null);setError("");}}>{groupStart===null?"Agrupar termos":"Cancelar grupo"}</Button>
    {parts.some(p=>p.opens||p.closes)&&<Button type="button" variant="ghost" disabled={disabled} onClick={()=>{setParts(p=>p.map(v=>({...v,opens:0,closes:0})));setGroupStart(null);}}>Remover parênteses</Button>}
   </div>
   {groupStart!==null&&<div className="rounded-xl border border-border p-2 text-xs">Início do grupo <select aria-label="Primeiro termo do grupo" value={groupStart} onChange={e=>setGroupStart(Number(e.target.value))} className="min-h-11 rounded-xl border border-border bg-background px-2 text-base">{parts.map((p,i)=><option key={p.id} value={i}>{i+1}</option>)}</select> · Escolha o último termo.</div>}
   <Button type="button" variant="outline" className="w-full" disabled={disabled||!current} onClick={()=>openRecursive(current)}><Pencil/> Personalizar estrutura</Button>
   {parts.some(p=>"existing" in p)&&<p className="text-xs text-muted-foreground">A fórmula original é preservada. Pode editar os valores reconhecidos ou substituir a estrutura por um modelo.</p>}
  </div>}
  <div className="sticky bottom-0 z-10 space-y-2 border-t border-border bg-card pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 group-data-[keyboard-open=true]/modal:static">
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   <div className="grid grid-cols-2 gap-2">
    <Button type="button" variant="outline" disabled={disabled} onClick={()=>{if(picking&&(parts.length||chosen)){if(parameterSource!==null)leavePicker();else if(chosen)setChosen(null);else leavePicker();}else onCancel();}}>{picking&&(parts.length||chosen)?<><ArrowLeft/> Voltar</>:"Cancelar"}</Button>
    <Button type="button" tone="gold" disabled={disabled||(picking?(parameterSource!==null?!parameterDraft:!draft||!completeExpression(draft)):!current)} onClick={()=>picking?(parameterSource!==null?saveValues(true):savePart(true)):submit()}>{insertLabel}</Button>
   </div>
   {picking&&(parts.length>0||chosen)&&<Button type="button" variant="ghost" className="w-full" disabled={disabled} onClick={onCancel}>Cancelar</Button>}
  </div>
 </section>;
}
