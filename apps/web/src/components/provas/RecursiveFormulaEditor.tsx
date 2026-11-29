"use client";
import { memo,useLayoutEffect,useMemo,useRef,useState,type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ArrowLeft,Plus,Trash2,MoveLeft,MoveRight,Undo2,Redo2,SlidersHorizontal,Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { mathMarkup } from "@/lib/provas/math";
import { AST_LIMITS,appendMathModel,adjacentMathCell,attachMathScript,mathInsertionIndex,editableMathToken,editableGreekVariables,normalizeEditableMathValue,mathEditableDisplay,editableValueNode,groupMathRange,ungroupMathRange,mathAt,mathNodeLabel,mathSlots,mathSymbols,mathTreeValid,modelMathTree,removeMathElement,replaceMathAt,serializeMath,tokenNode,validMathExpression,validMathToken,type MathNode,type MathPath } from "@/lib/provas/formulaAst";
import { formulaModels,formulaCategories,readFormulaCatalogPreference,rememberFormulaCatalogPreference,type FormulaCategory,type FormulaModelId } from "@/lib/provas/formulaModels";

const fieldStyle="min-h-11 w-full min-w-0 rounded-xl border border-border bg-background px-2 text-base focus:outline-none focus:ring-4 focus:ring-klasse-gold/20";
const MathPreview=memo(function MathPreview({source}:{source:string}){
 const html=source?mathMarkup(source):null;
 return html?<span className="inline-block max-w-full overflow-x-auto align-middle" dangerouslySetInnerHTML={{__html:html}}/>:<span className="text-xs text-muted-foreground">Complete a expressão.</span>;
});
const structures:readonly {name:string;sample:string;nodes:()=>MathNode[]}[]=[
 {name:"Sistema de equações",sample:"\\begin{cases}x+y=3\\\\x-y=1\\end{cases}",nodes:()=>[{kind:"grid",env:"cases",rows:[[[tokenNode("x"),tokenNode("+"),tokenNode("y"),tokenNode("="),tokenNode("3")]],[[tokenNode("x"),tokenNode("-"),tokenNode("y"),tokenNode("="),tokenNode("1")]]]}]},
 {name:"Matriz",sample:"\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}",nodes:()=>[{kind:"grid",env:"pmatrix",rows:[[[tokenNode("1")],[tokenNode("2")]],[[tokenNode("3")],[tokenNode("4")]]]}]},
 {name:"Determinante",sample:"\\begin{vmatrix}1&2\\\\3&4\\end{vmatrix}",nodes:()=>[{kind:"grid",env:"vmatrix",rows:[[[tokenNode("1")],[tokenNode("2")]],[[tokenNode("3")],[tokenNode("4")]]]}]},
 {name:"Fracção",sample:"\\frac{1}{2}",nodes:()=>[{kind:"fraction",command:"\\frac",numerator:[tokenNode("1")],denominator:[tokenNode("2")]}]},
 {name:"Raiz",sample:"\\sqrt{x}",nodes:()=>[{kind:"root",body:[tokenNode("x")]}]},
 {name:"Raiz de índice n",sample:"\\sqrt[3]{x}",nodes:()=>[{kind:"root",index:[tokenNode("3")],body:[tokenNode("x")]}]},
 {name:"Potência",sample:"x^{2}",nodes:()=>[tokenNode("x"),{kind:"script",symbol:"^",braced:true,body:[tokenNode("2")]}]},
 {name:"Expoente",sample:"x^{2}",nodes:()=>[{kind:"script",symbol:"^",braced:true,body:[tokenNode("2")]}]},
 {name:"Índice",sample:"x_{1}",nodes:()=>[{kind:"script",symbol:"_",braced:true,body:[tokenNode("1")]}]},
 {name:"Parênteses",sample:"(x+1)",nodes:()=>[{kind:"group",open:"(",body:[tokenNode("x"),tokenNode("+"),tokenNode("1")]}]},
 {name:"Colchetes",sample:"[x+1]",nodes:()=>[{kind:"group",open:"[",body:[tokenNode("x"),tokenNode("+"),tokenNode("1")]}]},
];
const quickSymbols=["+","-","\\times","\\div","=","\\pm"];
const allSymbols:readonly (readonly [string,string])[]=[...mathSymbols,["α","\\alpha"],["β","\\beta"],["θ","\\theta"],["λ","\\lambda"],["ω","\\omega"],["γ","\\gamma"],["δ","\\delta"],["φ","\\phi"],["∪","\\cup"],["∩","\\cap"],["∈","\\in"],["∉","\\notin"],["⊂","\\subset"],["⊆","\\subseteq"],["⊃","\\supset"],["⊇","\\supseteq"],["≈","\\approx"],["≡","\\equiv"],["∏","\\prod"],["exp","\\exp"],["Δ","\\Delta"],["Ω","\\Omega"],["Γ","\\Gamma"],["Σ","\\Sigma"],["Espaço","\\,"]] as const;
type Picker="numbers"|"symbols"|"structures"|"models";
export default function RecursiveFormulaEditor({initial,onInsert,onBack,disabled,label,backToCatalog=true}:{initial:MathNode[];onInsert:(value:string)=>void;onBack:()=>void;disabled:boolean;label:string;backToCatalog?:boolean}){
 const [tree,setTree]=useState(initial);
 const [path,setPath]=useState<MathPath>([]);
 const [selection,setSelection]=useState<number|null>(null);
 const [picker,setPicker]=useState<Picker|null>(null);
 const [position,setPosition]=useState<"before"|"after"|"end"|"replace">("end");
 const [atom,setAtom]=useState("1");
 const [preferences,setPreferences]=useState(readFormulaCatalogPreference);
 const category=preferences.category;
 const [continuous,setContinuous]=useState(false);
 const [quickStructures,setQuickStructures]=useState(false);
 const [showGreek,setShowGreek]=useState(false);
 const [modelSeparator,setModelSeparator]=useState<"+"|"-"|"\\times"|"\\div">("+");
 const expressionRef=useRef<HTMLDivElement>(null);
 const canvasRef=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{expressionRef.current?.scrollIntoView({block:"nearest",inline:"nearest"});},[]);
 const [error,setError]=useState("");
 const [draftError,setDraftError]=useState("");
 const [advanced,setAdvanced]=useState(false);
 const [more,setMore]=useState(false);
 const [allPalette,setAllPalette]=useState(false);
 const [pending,setPending]=useState<{index:number;remove:number}|null>(null);
 const [insertionOptions,setInsertionOptions]=useState(false);
 const [grouping,setGrouping]=useState<{path:MathPath;first:number}|null>(null);
 const [groupMode,setGroupMode]=useState(false);
 const [live,setLive]=useState(false);
 const valueInput=useRef<HTMLInputElement>(null);
 const catalogTrigger=useRef<HTMLButtonElement>(null);
 const catalogHeading=useRef<HTMLHeadingElement>(null);
 const previousPicker=useRef<Picker|null>(null);
 useLayoutEffect(()=>{
  const previous=previousPicker.current;previousPicker.current=picker;
  if(picker==="models"&&previous!=="models")catalogHeading.current?.focus({preventScroll:true});
  if(previous==="models"&&picker===null)catalogTrigger.current?.focus({preventScroll:true});
 },[picker]);
 const [keyboard,setKeyboard]=useState<"decimal"|"text">("decimal");
 const [past,setPast]=useState<MathNode[][]>([]);
 const [future,setFuture]=useState<MathNode[][]>([]);
 const liveInvalid=(live||pending!==null)&&(!validMathToken(normalizeEditableMathValue(atom))||Boolean(draftError));
 useLayoutEffect(()=>{
  const viewport=expressionRef.current;
  if(!viewport)return;
  const address=JSON.stringify([path,selection]);
  const target=viewport.querySelector<HTMLElement>("[data-math-edit-target]")??(selection===null?null:Array.from(viewport.querySelectorAll<HTMLElement>("[data-math-address]")).find(el=>el.dataset.mathAddress===address));
  if(!target)return;
  const area=viewport.getBoundingClientRect(),item=target.getBoundingClientRect();
  const left=area.left+viewport.clientLeft,right=left+viewport.clientWidth;
  if(item.left<left||item.width>viewport.clientWidth)viewport.scrollLeft+=item.left-left;
  else if(item.right>right)viewport.scrollLeft+=item.right-right;
 },[tree,path,selection,pending,atom,live]);
 function resetSelection(){setContinuous(false);setQuickStructures(false);setShowGreek(false);setDraftError("");setPending(null);setMore(false);setAllPalette(false);setInsertionOptions(false);setGroupMode(false);setGrouping(null);setPath([]);setSelection(null);setPicker(null);setLive(false);setError("");}
 function undo(){if(disabled||!past.length)return;setFuture(f=>[tree,...f].slice(0,50));setTree(past[past.length-1]);setPast(p=>p.slice(0,-1));resetSelection();}
 function redo(){if(disabled||!future.length)return;setPast(p=>[...p,tree].slice(-50));setTree(future[0]);setFuture(f=>f.slice(1));resetSelection();}
 const list=mathAt(tree,path)??[];
 const selected=selection===null?null:list[selection]??null;
 const source=useMemo(()=>serializeMath(tree),[tree]);
 const valid=useMemo(()=>validMathExpression(tree),[tree]);
 const crumbLabels=path.map((step,i)=>{const n=mathAt(tree,path.slice(0,i))?.[step.index];return n?mathSlots(n).find(s=>s.key===step.slot)?.label??"Expressão":"Expressão";});
 function change(next:MathNode[],focus:number|null,keepLive=false){
  if(disabled)return false;
  const updated=replaceMathAt(tree,path,next);
  if(!updated||!mathTreeValid(updated,true)){
   const message="Não foi possível efectuar a alteração neste local. A expressão anterior foi preservada.";
   if(keepLive)setDraftError(message);else {setError(message);if(!live)setPicker(null);}
   return false;
  }
  if(serializeMath(updated)!==serializeMath(tree)){setPast(p=>[...p,tree].slice(-50));setFuture([]);setTree(updated);}
  setDraftError("");setPending(null);setMore(false);setAllPalette(false);setInsertionOptions(false);setGroupMode(false);setGrouping(null);setSelection(focus);if(!keepLive){setPicker(null);setLive(false);setQuickStructures(false);setShowGreek(false);}setError("");return true;
 }
 function add(nodes:MathNode[]){
  if(disabled||!nodes.length)return;
  const index=mathInsertionIndex(list,selection,position);
  const remove=position==="replace"&&selection!==null?1:0;
  const next=[...list];const insert=picker==="numbers"&&nodes.length===1&&nodes[0].kind==="token"?[editableValueNode(nodes[0].value,list.slice(0,index),list.slice(index+remove),remove?list[index]:undefined)]:nodes;next.splice(index,remove,...insert);change(next,index);
 }
 function insertModel(id:FormulaModelId,keepCatalog=continuous&&picker==="models"){
  if(disabled||liveInvalid||groupMode)return;
  if(position!=="end"){
   const nodes=modelMathTree(id);if(nodes)add(nodes);else {setPicker(null);setError("Não foi possível inserir este modelo.");}
   return;
  }
  const result=appendMathModel(list,id,modelSeparator);
  if(!result){setContinuous(false);setPicker(null);setError("Não foi possível acrescentar este modelo neste local. A expressão original foi preservada.");return;}
  let inserted=false;
  flushSync(()=>{
   inserted=change(result.nodes,result.index);
   if(inserted){setAdvanced(false);setPreferences(rememberFormulaCatalogPreference(category,id));setModelSeparator("+");if(keepCatalog)setPicker("models");else setContinuous(false);}else setContinuous(false);
  });
  if(inserted&&!keepCatalog)expressionRef.current?.scrollIntoView({block:"nearest",inline:"nearest"});
 }
 function removeSelected(){
  if(disabled||selection===null||groupMode)return;
  const result=removeMathElement(tree,path,selection);
  if(!result){setError("Não é possível remover este elemento sem juntar ou alterar os valores vizinhos.");return;}
  setPast(p=>[...p,tree].slice(-50));setFuture([]);setTree(result.nodes);
  resetSelection();setAdvanced(false);setPath(result.path);
 }
 function beginNumber(at:MathPath,index:number,remove=0){
  if(disabled||liveInvalid||draftError&&live)return;
  flushSync(()=>{
   setShowGreek(false);setQuickStructures(false);setPath(at);setSelection(null);setMore(false);setAllPalette(false);setInsertionOptions(false);setAdvanced(false);
   setDraftError("");setPending({index,remove});setLive(true);setPicker("numbers");setPosition("replace");setKeyboard("decimal");setAtom("");setError("");
  });
  valueInput.current?.focus();
 }
 function openPicker(kind:Picker,at:typeof position){
  if(disabled||liveInvalid||draftError&&live)return;
  if(kind==="numbers"){beginNumber(path,mathInsertionIndex(list,selection,at),at==="replace"&&selection!==null?1:0);return;}
  if(kind==="models"){valueInput.current?.blur();setContinuous(false);setModelSeparator("+");}
  setShowGreek(false);setQuickStructures(false);setMore(false);setAllPalette(false);setInsertionOptions(false);setLive(false);setPosition(at);setPicker(kind);setError("");
 }
 function focusValue(at:MathPath,index:number,value:string){
  setShowGreek(false);setDraftError("");setError("");setPending(null);setPath(at);setSelection(index);setPosition("replace");setPicker("numbers");setLive(true);setAdvanced(false);setAtom(mathEditableDisplay(value));setKeyboard(/^[A-Za-z]$/.test(value)||value.startsWith("\\")?"text":"decimal");
 }
 function quickInsert(nodes:MathNode[],focusSlot?:MathPath[number]["slot"]){
  if(disabled||liveInvalid||draftError&&live||groupMode)return;
  const index=list.length;
  const base=nodes[0];
  const child=focusSlot&&base?mathSlots(base).find(slot=>slot.key===focusSlot)?.nodes[0]:base;
  let focused=false;
  flushSync(()=>{
   if(!change([...list,...nodes],index))return;
   setAdvanced(false);
   if(child?.kind==="token"&&editableMathToken(child.value)){
    focusValue(focusSlot?[...path,{index,slot:focusSlot}]:path,focusSlot?0:index,child.value);
    focused=true;
   }
  });
  if(focused){valueInput.current?.focus();valueInput.current?.select();}
 }
 function navigate(depth:number){setShowGreek(false);setQuickStructures(false);setContinuous(false);setDraftError("");setPath(p=>p.slice(0,depth));setSelection(null);setPicker(null);setLive(false);setError("");}
 function selectElement(at:MathPath,index:number){
  if(disabled||liveInvalid||draftError&&live)return;
  const siblings=mathAt(tree,at);const node=siblings?.[index];if(!node||!siblings)return;
  if(!groupMode&&live&&pending===null&&selection===index&&JSON.stringify(path)===JSON.stringify(at)&&node.kind==="token"&&editableMathToken(node.value)){
   valueInput.current?.focus({preventScroll:true});return;
  }
  if(groupMode){
   if(!grouping||JSON.stringify(grouping.path)!==JSON.stringify(at)){setGrouping({path:at,first:index});setError("");return;}
   const next=groupMathRange(siblings,grouping.first,index),updated=next&&replaceMathAt(tree,at,next);
   if(!updated||!mathTreeValid(updated,true)||!validMathExpression(updated)){setError("Seleccione um intervalo completo, incluindo a base e os expoentes.");return;}
   setPast(p=>[...p,tree].slice(-50));setFuture([]);setTree(updated);setPath(at);setSelection(Math.min(grouping.first,index));setGroupMode(false);setGrouping(null);setAdvanced(true);setError("");return;
  }
  const numeric=node.kind==="token"&&editableMathToken(node.value);
  const select=()=>{
   setShowGreek(false);setQuickStructures(false);setContinuous(false);setDraftError("");setMore(false);setAllPalette(false);setInsertionOptions(false);setPath(at);setSelection(index);setPosition("replace");setError("");
   setLive(numeric);setPicker(numeric?"numbers":node.kind==="token"?"symbols":null);
   setAdvanced(node.kind!=="token");
   if(numeric&&node.kind==="token"){setAtom(mathEditableDisplay(node.value));setKeyboard(/^[A-Za-z]$/.test(node.value)||node.value.startsWith("\\")?"text":"decimal");}
  };
  if(numeric){flushSync(select);valueInput.current?.focus();valueInput.current?.select();}else select();
 }
 function addScript(symbol:"^"|"_"){
  if(disabled||selection===null||liveInvalid||draftError&&live)return;
  const result=attachMathScript(list,selection,symbol);if(!result)return;
  let focused=false;
  flushSync(()=>{if(change(result.nodes,result.index)){focusValue([...path,{index:result.index,slot:"body"}],0,symbol==="^"?"2":"1");focused=true;}});
  if(focused){valueInput.current?.focus();valueInput.current?.select();}
 }
 function selectEmpty(at:MathPath){beginNumber(at,0);}
 function editLive(raw:string){
  setAtom(raw);
  const normalized=normalizeEditableMathValue(raw);
  setError("");setDraftError("");
  if(!validMathToken(normalized))return;
  if(pending){
   const next=[...list],replacement=editableValueNode(normalized,list.slice(0,pending.index),list.slice(pending.index+pending.remove),pending.remove?list[pending.index]:undefined);
   next.splice(pending.index,pending.remove,replacement);
   if(change(next,pending.index,true)&&replacement.kind==="group"){setPath(p=>[...p,{index:pending.index,slot:"body"}]);setSelection(0);}
   return;
  }
  if(selection===null)return;
  const replacement=editableValueNode(normalized,list.slice(0,selection),list.slice(selection+1),selected??undefined);
  if(replacement.kind==="group"){
   if(change(list.map((n,i)=>i===selection?replacement:n),selection,true)){
    setPath(p=>[...p,{index:selection,slot:"body"}]);setSelection(0);
   }
  }else change(list.map((n,i)=>i===selection?replacement:n),selection,true);
 }
 const editingValue=live&&(pending!==null||selected?.kind==="token");
 useLayoutEffect(()=>{
  const canvas=canvasRef.current,input=valueInput.current;
  if(!editingValue||!canvas||!input)return;
  const target=canvas.querySelector<HTMLElement>("[data-math-edit-target]");
  if(!target)return;
  const place=()=>{
   const base=canvas.getBoundingClientRect(),rect=target.getBoundingClientRect();
   input.style.left=(rect.left-base.left)+"px";
   input.style.top=(rect.top-base.top)+"px";
   input.style.width=rect.width+"px";
   input.style.height=rect.height+"px";
  };
  place();
  const observer=new ResizeObserver(place);observer.observe(canvas);observer.observe(target);
  return()=>observer.disconnect();
 },[editingValue,path,selection,pending,tree,atom]);
 const previousCell=live&&path.length?adjacentMathCell(tree,path,-1):null;
 const nextCell=live&&path.length?adjacentMathCell(tree,path,1):null;
 function advanceCell(target:NonNullable<ReturnType<typeof adjacentMathCell>>){
  if(disabled||liveInvalid||draftError)return;
  flushSync(()=>focusValue(target.path,target.index,target.value));valueInput.current?.focus();valueInput.current?.select();
 }
 function renderSequence(nodes:MathNode[],at:MathPath,context="Expressão"):ReactNode{
  const slot=(i:number,key:MathPath[number]["slot"],children:MathNode[],label:string)=>renderSequence(children,[...at,{index:i,slot:key}],label);
  const editingHere=editingValue&&JSON.stringify(path)===JSON.stringify(at);
  const pendingHere=editingHere&&pending!==null;
  const placeholder=(key:string)=><span key={key} data-math-edit-target="" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-klasse-gold bg-klasse-gold/10 px-2 text-base font-mono text-transparent" style={{minWidth:Math.max(44,(atom.length+1)*10+16)}} aria-hidden="true">{atom||"□"}</span>;
  return <span className="inline-flex w-max max-w-none items-center gap-1 align-middle">
   {nodes.length===0&&!pendingHere&&<button type="button" className="min-h-11 min-w-11 rounded-xl border border-dashed border-border" aria-label={"Preencher "+context} disabled={disabled||liveInvalid||Boolean(draftError&&live)} onPointerDown={e=>{if(document.activeElement===valueInput.current)e.preventDefault();}} onClick={()=>selectEmpty(at)}>□</button>}
   {nodes.flatMap((node,i)=>{
    const rendered=(()=>{
    const address=JSON.stringify([at,i]);
    const active=groupMode?grouping?.first===i&&JSON.stringify(grouping.path)===JSON.stringify(at):selection===i&&JSON.stringify(path)===JSON.stringify(at);
    const mark=active?"border-klasse-gold bg-klasse-gold/10 ring-2 ring-klasse-gold/20":"border-transparent hover:bg-muted";
    const control=(name:string,children:ReactNode,extra="")=><button type="button" disabled={disabled||liveInvalid||Boolean(draftError&&live)} aria-label={context+" · "+name} aria-pressed={active} onPointerDown={e=>{if(document.activeElement===valueInput.current)e.preventDefault();}} onClick={()=>selectElement(at,i)} className={"inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border px-2 text-base focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 "+mark+" "+extra}>{children}</button>;
    const display=node.kind==="token"?(allSymbols.find(sym=>sym[1]===node.value)?.[0]??node.value):"";
    if(pendingHere&&pending.index===i&&pending.remove)return placeholder("replace-"+i);
    const activeValue=editingHere&&!pending&&selection===i&&node.kind==="token";
    if(node.kind==="token")return <span key={i} className="inline-flex items-center gap-1" data-math-address={address}>{activeValue?<span data-math-edit-target="" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-klasse-gold bg-klasse-gold/10 px-2 text-base font-mono text-transparent" style={{minWidth:Math.max(44,(atom.length+1)*10+16)}} aria-hidden="true">{atom||"□"}</span>:control(display.trim()?display:"Espaço",display.startsWith("\\")?<MathPreview source={display}/>:display.trim()?display:"␣")}</span>;
    if(node.kind==="fraction")return <span key={i} data-math-address={address} data-math-kind="fraction" className={"inline-flex shrink-0 flex-col items-stretch gap-1 rounded-xl border p-1 "+(active?"border-klasse-gold":"border-transparent")}>
     <span className="flex justify-center">{slot(i,"numerator",node.numerator,"Numerador")}</span>
     <button type="button" aria-label={context+" · Seleccionar fracção"} aria-pressed={active} disabled={disabled||liveInvalid||Boolean(draftError&&live)} onClick={()=>selectElement(at,i)} className="flex min-h-11 items-center justify-center rounded-xl focus-visible:ring-4 focus-visible:ring-klasse-gold/20"><span className="h-px w-full bg-current"/></button>
     <span className="flex justify-center">{slot(i,"denominator",node.denominator,"Denominador")}</span>
    </span>;
    if(node.kind==="script")return <span key={i} data-math-address={address} data-math-kind="script" className={"inline-flex shrink-0 items-center gap-0.5 "+(node.symbol==="^"?"-translate-y-3 self-start":"translate-y-3 self-end")}>{groupMode||advanced?control(node.symbol==="^"?"Seleccionar expoente":"Seleccionar índice",node.symbol==="^"?"↑":"↓","text-xs px-1"):null}{slot(i,"body",node.body,node.symbol==="^"?"Expoente":"Índice")}</span>;
    if(node.kind==="root")return <span key={i} data-math-address={address} className="inline-flex shrink-0 items-start gap-0.5">
     {node.index&&slot(i,"index",node.index,"Índice da raiz")}
     {control("Seleccionar raiz","√","self-stretch text-xl")}
     <span className="border-t border-current pt-1">{slot(i,"body",node.body,"Radicando")}</span>
    </span>;
    if(node.kind==="wrapper"){
     const glyphs={"\\vec":"→","\\overline":"¯","\\underline":"_","\\hat":"ˆ","\\bar":"¯","\\mathrm":"A","\\mathbf":"B","\\mathit":"I"} as const;
     const decoration=node.command==="\\overline"||node.command==="\\bar"?"border-t border-current":node.command==="\\underline"?"border-b border-current":node.command==="\\mathbf"?"font-bold":node.command==="\\mathit"?"italic":"";
     return <span key={i} data-math-address={address} className="inline-flex shrink-0 items-center gap-1">
      {control(mathNodeLabel(node),glyphs[node.command],"text-xs")}
      <span className={"relative inline-flex items-center "+decoration}>
       {(node.command==="\\vec"||node.command==="\\hat")&&<span aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-4 text-center leading-none">{glyphs[node.command]}</span>}
       {slot(i,"body",node.body,"Expressão interna")}
      </span>
     </span>;
    }
    if(node.kind==="group"&&node.open==="{")return <span key={i} data-math-address={address} className="inline-flex shrink-0 items-center gap-1">{(advanced||groupMode)&&control("Seleccionar termo","Termo","text-xs")}{slot(i,"body",node.body,"Expressão interna")}</span>;
    if(node.kind==="group")return <span key={i} data-math-address={address} className="inline-flex shrink-0 items-center gap-1">
     {control("Seleccionar grupo",node.open)}
     {slot(i,"body",node.body,"Expressão interna")}
     <span aria-hidden="true" className="text-xl">{node.open==="("?")":node.open==="["?"]":"}"}</span>
    </span>;
    return <span key={i} data-math-address={address} data-math-kind="grid" className="inline-flex shrink-0 items-stretch gap-1">
     {control("Seleccionar "+mathNodeLabel(node),node.env==="cases"?"{":node.env==="vmatrix"?"|":"(","self-stretch text-xl")}
     <span className="grid items-center gap-1" style={{gridTemplateColumns:"repeat("+node.rows[0].length+", max-content)"}}>
      {node.rows.flatMap((row,r)=>row.map((cell,c)=><span key={r+":"+c} data-math-cell={r+":"+c} className="flex justify-center">{slot(i,`cell:${r}:${c}`,cell,node.env==="cases"?"Equação "+(r+1):"Linha "+(r+1)+" · Coluna "+(c+1))}</span>))}
     </span>
     {node.env!=="cases"&&<span aria-hidden="true" className="self-center text-xl">{node.env==="vmatrix"?"|":")"}</span>}
    </span>;
    })();
    return pendingHere&&pending.index===i&&!pending.remove?[placeholder("insert-"+i),rendered]:[rendered];
   })}
   {pendingHere&&pending.index===nodes.length&&placeholder("end")}
  </span>;
 }
 function move(delta:number){
  if(selection===null||disabled)return;
  const to=selection+delta;if(to<0||to>=list.length)return;
  const next=[...list];[next[selection],next[to]]=[next[to],next[selection]];change(next,to);
 }
 function resizeGrid(axis:"row"|"column",delta:number){
  if(disabled||selection===null||selected?.kind!=="grid")return;
  const rows=selected.rows.length,cols=selected.rows[0].length,square=selected.env==="vmatrix";
  const nr=rows+(axis==="row"||square?delta:0),nc=cols+(axis==="column"||square?delta:0);
  if(nr<(selected.env==="cases"||square?2:1)||nc<(square?2:1)||nr>4||nc>4||(selected.env==="cases"&&nc!==1))return;
  if(delta<0&&!window.confirm("Remover a última linha ou coluna e o seu conteúdo?"))return;
  const next={...selected,rows:Array.from({length:nr},(_,r)=>Array.from({length:nc},(_,c)=>selected.rows[r]?.[c]??[tokenNode(selected.env==="cases"?"x":"0"),...(selected.env==="cases"?[tokenNode("="),tokenNode("0")]:[])]))};
  change(list.map((n,i)=>i===selection?next:n),selection);
 }
 return <section aria-label="Compositor de estruturas" className="min-w-0 space-y-2 text-foreground [&_button]:shadow-none">
  <h3 className="sr-only">Editar expressão</h3>
  <div className="flex flex-wrap items-center justify-between gap-0 [&_button]:px-1.5">
   <div className="flex gap-0"><Button type="button" size="sm" variant="ghost" disabled={disabled||!past.length} onClick={undo}><Undo2/> Desfazer</Button><Button type="button" size="sm" variant="ghost" disabled={disabled||!future.length} onClick={redo}><Redo2/> Refazer</Button></div>
   {backToCatalog&&<Button type="button" variant="ghost" size="sm" onClick={()=>{if((!liveInvalid&&!draftError&&source===serializeMath(initial))||window.confirm("Descartar as alterações feitas nesta expressão?"))onBack();}} disabled={disabled}><ArrowLeft/> Modelos</Button>}
   <Button type="button" size="sm" variant="ghost" aria-expanded={more} disabled={disabled||groupMode||liveInvalid} onClick={()=>setMore(v=>!v)}><Ellipsis/> Mais opções</Button>
  </div>
  {(more||groupMode)&&<div className="flex flex-wrap items-center gap-2">
   {!groupMode&&<Button type="button" size="sm" variant="ghost" aria-expanded={advanced} disabled={disabled||liveInvalid} onClick={()=>setAdvanced(v=>!v)}><SlidersHorizontal/> Editar estrutura</Button>}
   <Button type="button" size="sm" variant="outline" disabled={disabled||liveInvalid||Boolean(draftError&&live)} aria-pressed={groupMode} onClick={()=>{setGroupMode(v=>!v);setGrouping(null);setSelection(null);setPicker(null);setLive(false);setAdvanced(false);setError("");}}>{groupMode?"Cancelar agrupamento":"Agrupar termos"}</Button>
   {groupMode&&<p role="status" className="text-xs text-muted-foreground">{grouping?"Toque no último elemento do grupo.":"Toque no primeiro elemento do grupo."}</p>}
  </div>}
  {!groupMode&&!tree.length&&<p className="text-xs text-muted-foreground">Toque para começar a expressão.</p>}
  <div ref={expressionRef} role="group" aria-label="Elementos da expressão" data-latex={source} className="min-w-0 overflow-x-auto rounded-xl border border-border bg-card px-2 py-3">
   <div ref={canvasRef} className="relative mx-auto w-max min-w-0 py-1">
    {renderSequence(tree,[])}
    {editingValue&&<input aria-label="Valor ou variável" aria-description={crumbLabels[crumbLabels.length-1]??"Expressão inteira"} enterKeyHint={nextCell?"next":"done"} className="absolute z-10 select-text rounded-xl border border-klasse-gold bg-background px-1 text-center text-base font-mono text-foreground outline-none ring-2 ring-klasse-gold/20" ref={valueInput} inputMode={keyboard} autoCapitalize="off" autoComplete="off" spellCheck={false} maxLength={16} value={atom} onChange={e=>editLive(e.target.value)} onKeyDown={e=>{if(e.key!=="Enter"||e.nativeEvent.isComposing)return;e.preventDefault();if(liveInvalid||draftError)return;if(nextCell)advanceCell(nextCell);else e.currentTarget.blur();}} disabled={disabled} aria-invalid={liveInvalid||Boolean(draftError)}/>}
   </div>
  </div>
  {editingValue&&<div className="space-y-1">
   <div className="flex flex-wrap items-center gap-1">{/^-?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(atom)&&<Button type="button" variant="outline" size="sm" disabled={disabled} aria-label="Alterar sinal" onPointerDown={e=>e.preventDefault()} onClick={()=>{editLive(atom.startsWith("-")?atom.slice(1):"-"+atom);valueInput.current?.focus();}}>± Alterar sinal</Button>}
   <Button type="button" variant="ghost" size="sm" disabled={disabled} onPointerDown={e=>e.preventDefault()} onClick={()=>{flushSync(()=>setKeyboard(k=>k==="decimal"?"text":"decimal"));valueInput.current?.focus();}}> {keyboard==="decimal"?"Introduzir variável":"Teclado numérico"}</Button><Button type="button" variant="ghost" size="sm" aria-expanded={showGreek} disabled={disabled} onPointerDown={e=>e.preventDefault()} onClick={()=>setShowGreek(v=>!v)}>Letras gregas</Button>{selected&&selection!==null&&<Button type="button" variant="ghost" size="sm" aria-label="Remover elemento seleccionado" className="min-h-11 text-destructive" disabled={disabled} onClick={removeSelected}><Trash2/> Remover</Button>}</div>
   {showGreek&&<div role="group" aria-label="Variáveis gregas" className="flex gap-1 overflow-x-auto">{editableGreekVariables.map(([glyph])=><button type="button" key={glyph} aria-label={"Variável "+glyph} disabled={disabled} onPointerDown={e=>e.preventDefault()} onClick={()=>{editLive(glyph);setShowGreek(false);valueInput.current?.focus();}} className="min-h-11 min-w-11 shrink-0 rounded-xl border border-border text-base">{glyph}</button>)}</div>}
   {(previousCell||nextCell)&&<div className="grid grid-cols-2 gap-1"><Button type="button" variant="outline" size="sm" disabled={disabled||liveInvalid||Boolean(draftError)||!previousCell} onPointerDown={e=>e.preventDefault()} onClick={()=>{if(previousCell)advanceCell(previousCell);}}>Célula anterior</Button><Button type="button" variant="outline" size="sm" disabled={disabled||liveInvalid||Boolean(draftError)||!nextCell} onPointerDown={e=>e.preventDefault()} onClick={()=>{if(nextCell)advanceCell(nextCell);}}>Próxima célula</Button></div>}
   {pending&&<Button type="button" size="sm" variant="ghost" onClick={resetSelection}>Cancelar valor</Button>}
   {!pending&&liveInvalid&&<div className="flex flex-wrap items-center gap-2"><p role="status" className="text-xs text-destructive">{draftError||"Introduza um número ou uma variável válida."}</p><Button type="button" size="sm" variant="ghost" onClick={()=>{setAtom(selected?.kind==="token"?mathEditableDisplay(selected.value):"");setDraftError("");setError("");}}>Restaurar valor</Button></div>}
  </div>}
  {!live&&!groupMode&&selected&&selection!==null&&(!picker||picker==="symbols"&&position==="replace")&&<div className="flex justify-end"><Button type="button" variant="ghost" size="sm" aria-label="Remover elemento seleccionado" className="min-h-11 text-destructive" disabled={disabled} onClick={removeSelected}><Trash2/> Remover</Button></div>}
  {!live&&picker==="symbols"&&position==="replace"&&selected?.kind==="token"&&<div role="group" aria-label="Trocar símbolo" className="grid grid-cols-5 gap-1">
   {(allPalette?allSymbols:allSymbols.filter(([,value])=>quickSymbols.includes(value))).map(([display,value])=><button type="button" key={value} aria-label={"Símbolo "+display} aria-pressed={selected.value===value} disabled={disabled} onClick={()=>add([tokenNode(value)])} className={"min-h-11 rounded-xl border text-base focus-visible:ring-4 focus-visible:ring-klasse-gold/20 "+(selected.value===value?"border-klasse-gold bg-accent text-accent-foreground":"border-border bg-background")}>{display}</button>)}
   <Button type="button" variant="ghost" className="col-span-full" onClick={()=>setAllPalette(v=>!v)}>{allPalette?"Menos símbolos":"Mais símbolos"}</Button>
  </div>}
  {!groupMode&&path.length>0&&!advanced&&<Button type="button" size="sm" variant="ghost" disabled={disabled||liveInvalid||Boolean(draftError&&live)} onClick={()=>navigate(0)}>Expressão inteira</Button>}
  {!groupMode&&advanced&&path.length>0&&<nav aria-label="Local da edição" className="flex flex-wrap gap-1"><button type="button" className="min-h-11 rounded-xl px-2" disabled={disabled||liveInvalid||Boolean(draftError&&live)} onClick={()=>navigate(0)}>Expressão</button>{crumbLabels.map((name,i)=><button key={i} type="button" disabled={disabled||liveInvalid||Boolean(draftError&&live)} className="min-h-11 rounded-xl px-2" onClick={()=>navigate(i+1)}>{name}</button>)}<Button type="button" size="sm" variant="outline" disabled={disabled||liveInvalid} onClick={()=>{const last=path[path.length-1];selectElement(path.slice(0,-1),last.index);}}>Seleccionar estrutura envolvente</Button></nav>}
  {!groupMode&&advanced&&!liveInvalid&&!(draftError&&live)&&(!picker||live)&&selected&&selection!==null&&<div className="space-y-2 rounded-xl border border-border p-3">
   <p className="text-sm font-medium">{mathNodeLabel(selected)}</p>
   {selected.kind==="group"&&selected.open!=="{"&&<Button type="button" variant="outline" disabled={disabled||!ungroupMathRange(list,selection)} onClick={()=>{const next=ungroupMathRange(list,selection);const updated=next&&replaceMathAt(tree,path,next);if(!next||!updated||!validMathExpression(updated)){setError("Não é possível remover este grupo sem deixar a expressão incompleta.");return;}if(window.confirm("Remover os parênteses pode alterar a ordem das operações. Continuar?"))change(next,selection);}}>Desagrupar termos</Button>}
   {selected.kind==="grid"&&<div className="space-y-2"><p className="text-xs text-muted-foreground">{selected.env==="cases"?selected.rows.length+" equações":selected.rows.length+" × "+selected.rows[0].length}</p><div className="flex flex-wrap gap-1">
    <Button type="button" size="sm" variant="outline" disabled={disabled||selected.rows.length>=4||selected.env==="vmatrix"&&selected.rows[0].length>=4} onClick={()=>resizeGrid("row",1)}><Plus/> {selected.env==="cases"?"Equação":selected.env==="vmatrix"?"Dimensão":"Linha"}</Button>
    {selected.env==="pmatrix"&&<Button type="button" size="sm" variant="outline" disabled={disabled||selected.rows[0].length>=4} onClick={()=>resizeGrid("column",1)}><Plus/> Coluna</Button>}
    <Button type="button" size="sm" variant="outline" disabled={disabled||selected.rows.length<=(selected.env==="pmatrix"?1:2)} onClick={()=>resizeGrid("row",-1)}>Remover {selected.env==="cases"?"equação":selected.env==="vmatrix"?"dimensão":"linha"}</Button>
    {selected.env==="pmatrix"&&<Button type="button" size="sm" variant="outline" disabled={disabled||selected.rows[0].length<=1} onClick={()=>resizeGrid("column",-1)}>Remover coluna</Button>}
   </div></div>}
   {more&&<div className="flex flex-wrap gap-1">
    {selected.kind==="token"&&editableMathToken(selected.value)&&<Button type="button" size="sm" variant="outline" onClick={()=>openPicker("numbers","replace")} disabled={disabled}>Alterar valor</Button>}
    <Button type="button" size="sm" variant="outline" onClick={()=>openPicker("symbols","replace")} disabled={disabled}>Trocar símbolo</Button>
    <Button type="button" size="sm" variant="outline" onClick={()=>openPicker("structures","replace")} disabled={disabled}>Trocar estrutura</Button>
    <Button type="button" size="sm" variant="outline" onClick={()=>openPicker("numbers","before")} disabled={disabled}><Plus/> Antes</Button>
    <Button type="button" size="sm" variant="outline" onClick={()=>openPicker("numbers","after")} disabled={disabled}><Plus/> Depois</Button>
    <Button type="button" size="sm" variant="ghost" onClick={()=>move(-1)} disabled={disabled||selection===0} aria-label="Mover elemento para a esquerda"><MoveLeft/><span className="sr-only">Mover esquerda</span></Button>
    <Button type="button" size="sm" variant="ghost" onClick={()=>move(1)} disabled={disabled||selection===list.length-1} aria-label="Mover elemento para a direita"><MoveRight/><span className="sr-only">Mover direita</span></Button>
   </div>}
  </div>}
  {!groupMode&&!liveInvalid&&!(draftError&&live)&&selected&&selection!==null&&(!picker||live)&&<div className="space-y-2">
   <div className="flex flex-wrap gap-1">
    {attachMathScript(list,selection,"^")&&<Button type="button" size="sm" variant="outline" disabled={disabled} onPointerDown={e=>{if(document.activeElement===valueInput.current)e.preventDefault();}} onClick={()=>addScript("^")}>Adicionar expoente</Button>}
    {attachMathScript(list,selection,"_")&&<Button type="button" size="sm" variant="outline" disabled={disabled} onPointerDown={e=>{if(document.activeElement===valueInput.current)e.preventDefault();}} onClick={()=>addScript("_")}>Adicionar índice</Button>}
    {more&&!advanced&&<Button type="button" size="sm" variant="ghost" aria-expanded={insertionOptions} disabled={disabled} onClick={()=>setInsertionOptions(v=>!v)}>Inserir junto ao elemento</Button>}
   </div>
   {insertionOptions&&!advanced&&<div className="grid grid-cols-2 gap-1">
    <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>openPicker("numbers","before")}>Antes</Button>
    <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>openPicker("numbers","after")}>Depois</Button>
   </div>}
  </div>}
  {picker&&!live&&!(picker==="symbols"&&position==="replace"&&selected?.kind==="token")&&<div className="space-y-3 rounded-xl border border-border p-3" role="group" aria-label={picker==="models"?"Modelos matemáticos":"Seleccionar elemento"}>
   <div className="flex items-center justify-between gap-2"><h4 ref={picker==="models"?catalogHeading:undefined} tabIndex={picker==="models"?-1:undefined} className="text-sm font-medium outline-none">{picker==="models"?"Adicionar modelos":position==="replace"?"Substituir elemento":position==="before"?"Inserir antes":position==="after"?"Inserir depois":"Adicionar elemento"}</h4><Button type="button" variant="ghost" size="sm" onClick={()=>{setContinuous(false);setPicker(null);setLive(false);setError("");}}>{picker==="models"?"Concluir modelos":"Cancelar selecção"}</Button></div>
   {picker!=="models"&&<div className="flex flex-wrap gap-1">{([["numbers","Número / variável"],["symbols","Símbolo"],["structures","Estrutura"],["models","Modelo"]] as const).map(([key,name])=><Button key={key} type="button" size="sm" variant={picker===key?"secondary":"ghost"} onClick={()=>openPicker(key,position)} disabled={disabled}>{name}</Button>)}</div>}
   {picker==="numbers"?null:picker==="symbols"?<div className="grid grid-cols-5 gap-1">{(allPalette?allSymbols:allSymbols.filter(([,value])=>quickSymbols.includes(value))).map(([display,value])=><button key={value} type="button" aria-label={"Símbolo "+display} className="min-h-11 rounded-xl border border-border bg-background text-base focus-visible:ring-4 focus-visible:ring-klasse-gold/20" disabled={disabled} onClick={()=>add([tokenNode(value)])}>{display}</button>)}<Button type="button" variant="ghost" className="col-span-full" onClick={()=>setAllPalette(v=>!v)}>{allPalette?"Menos símbolos":"Mais símbolos"}</Button></div>:picker==="structures"?<div className="grid grid-cols-2 gap-2">{structures.map(s=><button key={s.name} type="button" disabled={disabled} onClick={()=>add(s.nodes())} className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border border-border p-2"><MathPreview source={s.sample}/><span className="text-xs">{s.name}</span></button>)}</div>:<>{position==="end"&&<label className="flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" checked={continuous} onChange={e=>setContinuous(e.target.checked)}/>Continuar a adicionar modelos</label>}{position==="end"&&list.length>0&&<div className="space-y-1"><p className="text-xs text-muted-foreground">Ligar ao termo anterior (se ainda não houver operador)</p><div role="group" aria-label="Operador entre modelos" className="grid grid-cols-4 gap-1">{([["+","+"],["−","-"],["×","\\times"],["÷","\\div"]] as const).map(([display,value])=><button key={value} type="button" aria-label={"Ligar modelos com "+display} aria-pressed={modelSeparator===value} disabled={disabled} onClick={()=>setModelSeparator(value)} className={"min-h-11 rounded-xl border "+(modelSeparator===value?"border-klasse-gold bg-accent text-accent-foreground":"border-border bg-background")}>{display}</button>)}</div></div>}<label className="grid gap-1 text-xs">Categoria<select aria-label="Categoria de modelos a adicionar" className={fieldStyle} value={category} onChange={e=>setPreferences(rememberFormulaCatalogPreference(e.target.value as FormulaCategory))}>{formulaCategories.map(c=><option key={c}>{c}</option>)}</select></label>{preferences.recent.length>0&&<div role="group" aria-label="Modelos recentes" className="flex gap-1 overflow-x-auto">{preferences.recent.map(id=>{const m=formulaModels.find(item=>item.id===id)!;return <Button key={id} type="button" variant="outline" className="min-h-11 shrink-0" disabled={disabled} aria-label={"Modelo recente: "+m.label} onClick={()=>insertModel(id)}>{m.label}</Button>;})}</div>}<div className="grid max-h-[min(34dvh,240px)] grid-cols-2 gap-2 overflow-y-auto overscroll-contain" aria-label="Catálogo de modelos">{formulaModels.filter(m=>m.category===category).map(m=><button key={m.id} type="button" disabled={disabled} aria-label={m.label} onClick={()=>insertModel(m.id)} className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border border-border p-2"><MathPreview source={m.sample}/><span className="text-xs">{m.label}</span></button>)}</div></>}
  </div>}
  <div className="sticky bottom-0 z-10 space-y-2 border-t border-border bg-card pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 group-data-[keyboard-open=true]/modal:static [@media(max-height:480px)]:static">
  {!groupMode&&!liveInvalid&&!(draftError&&live)&&(!picker||live)&&<div aria-label="Ferramentas matemáticas rápidas" role="group" className="space-y-1 rounded-xl border border-border bg-card p-1.5">
   <p className="text-xs text-muted-foreground">Adicionar em: {crumbLabels[crumbLabels.length-1]??"Expressão inteira"}</p>
   <div className="grid grid-cols-6 gap-1">{allSymbols.filter(([,value])=>quickSymbols.includes(value)).map(([display,value])=><button key={value} type="button" disabled={disabled} aria-label={"Inserir operador "+display} className="min-h-11 rounded-xl border border-border text-base" onClick={()=>quickInsert([tokenNode(value)])}>{display}</button>)}</div>
   {quickStructures&&<div role="group" aria-label="Estruturas rápidas" className="grid grid-cols-4 gap-1">{(["Fracção","Potência","Raiz","Matriz"] as const).map(name=>{const structure=structures.find(s=>s.name===name)!;const slot=name==="Fracção"?"numerator":name==="Raiz"?"body":name==="Matriz"?"cell:0:0":undefined;return <button key={name} type="button" disabled={disabled} aria-label={"Inserir "+name.toLowerCase()} onPointerDown={e=>{if(document.activeElement===valueInput.current)e.preventDefault();}} onClick={()=>quickInsert(structure.nodes(),slot)} className="flex min-h-11 min-w-0 flex-col items-center justify-center overflow-hidden rounded-xl border border-border px-1 py-1 text-sm"><MathPreview source={structure.sample}/><span className="text-[10px]">{name}</span></button>;})}</div>}
   <div className="grid grid-cols-2 gap-1">
    <Button type="button" variant="outline" size="sm" className="min-h-11 min-w-0 whitespace-normal px-2 leading-tight" disabled={disabled} onPointerDown={e=>{if(document.activeElement===valueInput.current)e.preventDefault();}} onClick={()=>openPicker("numbers","end")}><Plus/> Número / variável</Button>
    <Button type="button" variant="outline" size="sm" className="min-h-11 min-w-0 whitespace-normal px-2 leading-tight" disabled={disabled} onClick={()=>openPicker("symbols","end")}><Plus/> Operador / símbolo</Button>
    <Button type="button" variant="outline" size="sm" className="min-h-11 min-w-0 whitespace-normal px-2 leading-tight" aria-expanded={quickStructures} disabled={disabled} onPointerDown={e=>{if(document.activeElement===valueInput.current)e.preventDefault();}} onClick={()=>setQuickStructures(v=>!v)}>Estruturas rápidas</Button>
    <Button ref={catalogTrigger} type="button" variant="outline" size="sm" className="min-h-11 min-w-0 whitespace-normal px-2 leading-tight" aria-expanded={false} disabled={disabled} onClick={()=>openPicker("models","end")}><Plus/> Adicionar modelo</Button>
    {more&&<Button type="button" variant="outline" disabled={disabled} className="col-span-2" onClick={()=>openPicker("structures","end")}><Plus/> Estrutura</Button>}
   </div>
  </div>}
   {error&&<div role="status" className="flex items-start justify-between gap-2 text-sm text-muted-foreground"><p>{error}</p><Button type="button" variant="ghost" size="sm" onClick={()=>setError("")}>Fechar aviso</Button></div>}
   {pending&&draftError&&<p role="alert" className="text-sm text-destructive">{draftError}</p>}
   {!valid&&<p className="text-xs text-muted-foreground">Complete as partes em falta para inserir a expressão.</p>}

   <Button type="button" tone="gold" className="min-h-11 w-full" disabled={disabled||groupMode||!valid||liveInvalid||Boolean(draftError)||(picker!==null&&picker!=="models"&&!live&&!(picker==="symbols"&&position==="replace"&&selected?.kind==="token"))} onClick={()=>{if(valid&&!groupMode&&!liveInvalid&&!draftError){valueInput.current?.blur();onInsert(valid);}}}>{label}</Button>
  </div>
 </section>;
}
