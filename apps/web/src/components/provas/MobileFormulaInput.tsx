"use client";
import { useId,useRef,useState } from "react";
import { flushSync } from "react-dom";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { mathMarkup } from "@/lib/provas/math";
import { parseMath,modelMathTree,type MathNode } from "@/lib/provas/formulaAst";
import RecursiveFormulaEditor from "./RecursiveFormulaEditor";
import { formulaValueSlots,updateFormulaValues } from "@/lib/provas/formulaRecovery";
import { formulaCategories,formulaModels,completeExpression,readFormulaCatalogPreference,rememberFormulaCatalogPreference,type FormulaCategory,type FormulaModelId } from "@/lib/provas/formulaModels";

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
 const advancedTrigger=useRef<HTMLButtonElement>(null);
 function selectImportedValue(index:number){
  if(disabled)return;
  // Mount the input during the user gesture, before requesting the native keyboard.
  if(active===index){
   importedValueInput.current?.focus({preventScroll:true});return;
  }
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
   {active!==null&&<label className="grid gap-1 text-sm">Valor {active+1}<input id={valueId} ref={importedValueInput} aria-label={"Valor "+(active+1)} aria-invalid={!valid} aria-describedby={!valid?invalidId:undefined} type="text" inputMode="decimal" maxLength={16} autoComplete="off" autoCapitalize="off" spellCheck={false} value={values[active]} disabled={disabled} onChange={e=>setValues(v=>v.map((old,i)=>i===active?e.target.value:old))} onKeyDown={e=>{if(e.key!=="Tab"||e.shiftKey||e.altKey||e.ctrlKey||e.metaKey||!valid||!advancedTrigger.current)return;advancedTrigger.current.focus();if(document.activeElement===advancedTrigger.current)e.preventDefault();}} className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base focus:ring-4 focus:ring-klasse-gold/20"/></label>}
   <Button ref={advancedTrigger} type="button" variant="ghost" disabled={disabled||!valid} onClick={()=>{setRaw(candidate??initial);setMode("raw");}}>Edição avançada (LaTeX)</Button>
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
 const [recursive,setRecursive]=useState<MathNode[]|null>(()=>initial?parseMath(initial):null);
 const [catalogOpen,setCatalogOpen]=useState(false);
 const [preferences,setPreferences]=useState(readFormulaCatalogPreference);
 const category=preferences.category;
 const [error,setError]=useState("");
 const insertLabel=initial?"Actualizar fórmula":"Inserir fórmula";
 function choose(id:FormulaModelId){
  if(disabled)return;
  const tree=modelMathTree(id);
  if(!tree){setError("Não foi possível abrir este modelo. Escolha outro modelo ou crie uma expressão livre.");return;}
  setPreferences(rememberFormulaCatalogPreference(category,id));setRecursive(tree);setError("");
 }
 if(recursive!==null)return <RecursiveFormulaEditor backToCatalog={!initial} initial={recursive} onInsert={onInsert} onBack={()=>{if(initial)onCancel();else {setPreferences(readFormulaCatalogPreference());setRecursive(null);}}} disabled={disabled} label={insertLabel}/>;
 if(initial)return <ImportedFormulaEditor initial={initial} disabled={disabled} onInsert={onInsert} onCancel={onCancel} onVisual={setRecursive}/>;
 return <section aria-label="Editor matemático" className="min-w-0 space-y-3">
  <h3 className="sr-only">Expressão matemática</h3>
  <Button type="button" tone="gold" className="w-full" disabled={disabled} onClick={()=>{setRecursive([]);setError("");}}><Plus/> Criar expressão livre</Button>
  <Button type="button" variant="outline" className="w-full" aria-expanded={catalogOpen} disabled={disabled} onClick={()=>setCatalogOpen(v=>!v)}>Modelos matemáticos</Button>
  {catalogOpen&&<div className="space-y-2">
  <label className="grid gap-1 text-xs font-medium">Categoria<select aria-label="Categoria de modelos" value={category} disabled={disabled} onChange={e=>{setPreferences(rememberFormulaCatalogPreference(e.target.value as FormulaCategory));setError("");}} className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base focus:outline-none focus:ring-4 focus:ring-klasse-gold/20">{formulaCategories.map(v=><option key={v}>{v}</option>)}</select></label>
  {preferences.recent.length>0&&<div className="space-y-1"><p className="text-xs font-medium text-muted-foreground">Recentes</p><div role="group" aria-label="Modelos recentes" className="flex gap-1 overflow-x-auto">{preferences.recent.map(id=>{const m=formulaModels.find(item=>item.id===id)!;return <Button key={id} type="button" variant="outline" className="min-h-11 shrink-0" disabled={disabled} aria-label={"Modelo recente: "+m.label} onClick={()=>choose(id)}>{m.label}</Button>;})}</div></div>}
  <div className="grid grid-cols-2 gap-2" aria-label="Modelos matemáticos">{formulaModels.filter(m=>m.category===category).map(m=><button key={m.id} type="button" aria-label={m.label} disabled={disabled} className="flex min-h-20 min-w-0 flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-border bg-card p-2 text-center hover:border-primary/30 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20" onClick={()=>choose(m.id)}><span className="max-w-full overflow-x-auto text-xl"><Formula value={m.sample}/></span><span className="text-xs font-medium">{m.label}</span></button>)}</div>
  </div>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <Button type="button" variant="outline" className="w-full" onClick={onCancel}>Cancelar</Button>
 </section>;
}
