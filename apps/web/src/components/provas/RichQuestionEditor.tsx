"use client";
import { useEffect,useLayoutEffect,useRef,useState,type ReactNode } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { EditorContent,Extension,Node,NodeViewWrapper,ReactNodeViewRenderer,useEditor,useEditorState,type JSONContent,type NodeViewProps } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Plugin,PluginKey } from "@tiptap/pm/state";
import { Decoration,DecorationSet } from "@tiptap/pm/view";
import { Bold,Italic,Underline,Sigma,Check,Undo2,Redo2,SlidersHorizontal,TextCursorInput } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { richText,type RichDocument,type RichSegment } from "@/lib/provas/rich";
import { mathMarkup } from "@/lib/provas/math";
import type { Bloco } from "@/lib/provas/schema";
import { authoringProfiles } from "@/lib/provas/questionTemplates";
const FormulaInput=dynamic(()=>import("./FormulaInput"),{ssr:false,loading:()=> <p role="status" className="text-sm text-muted-foreground">A carregar editor matemático...</p>});

// Native text ranges spanning an atomic formula take precedence over a node tap.
// Only a simple, unmodified tap on the formula itself selects the atom.
function hasMixedTextSelection(root:HTMLElement,node:HTMLElement){
 const selection=root.ownerDocument.getSelection();
 if(!selection||selection.isCollapsed||!selection.anchorNode||!selection.focusNode)return false;
 if(!root.contains(selection.anchorNode)||!root.contains(selection.focusNode))return false;
 if(node.contains(selection.anchorNode)&&node.contains(selection.focusNode))return false;
 const range=selection.rangeCount?selection.getRangeAt(0):null;
 return Boolean(range&&range.intersectsNode(node));
}
function FormulaView({node,selected,editor,getPos}:NodeViewProps){
 const latex=String(node.attrs.latex??"");
 const html=mathMarkup(latex);
 return <NodeViewWrapper as="span" data-prova-inline-formula="" contentEditable={false}
  onMouseDown={event=>{if(!editor.isEditable||event.button!==0||editor.view.dom.hasAttribute("data-prova-native-selection"))return;event.preventDefault();event.stopPropagation();}}
  onClick={event=>{if(!editor.isEditable)return;if(editor.view.dom.hasAttribute("data-prova-native-selection")&&(event.shiftKey||event.altKey||event.ctrlKey||event.metaKey||hasMixedTextSelection(editor.view.dom,event.currentTarget)))return;event.stopPropagation();const pos=getPos();if(typeof pos==="number")editor.commands.setNodeSelection(pos);}} className={"inline-block max-w-full cursor-pointer overflow-x-auto rounded-xl px-1 align-middle "+(selected?"ring-2 ring-primary":"")}>
  {html?<span aria-label={latex} dangerouslySetInnerHTML={{__html:html}}/>:<span>{latex}</span>}
 </NodeViewWrapper>;
}
const FormulaNode=Node.create({
 name:"formula",group:"inline",inline:true,atom:true,selectable:true,
 addAttributes(){return {latex:{default:""}};},
 parseHTML(){return [];},
 renderHTML({node}){return ["span",{"data-prova-formula":""},String(node.attrs.latex??"")];},
 addNodeView(){return ReactNodeViewRenderer(FormulaView);}
});
// A UI-only widget: no placeholder node or draft formula enters the document,
 // history, JSON, printing or the persistence callback. ProseMirror owns its
 // position; React owns the composer mounted inside its non-editable host.
 type FormulaDraft={latex:string;from:number;to:number;host?:HTMLElement};
 const formulaSlotKey=new PluginKey<DecorationSet>("provaFormulaSlot");
 const FormulaSlot=Extension.create({name:"provaFormulaSlot",addProseMirrorPlugins(){
  return [new Plugin<DecorationSet>({
   key:formulaSlotKey,
   state:{
    init:()=>DecorationSet.empty,
    apply(tr,previous){
     const draft=tr.getMeta(formulaSlotKey) as FormulaDraft|null|undefined;
     if(draft===null)return DecorationSet.empty;
     if(!draft?.host)return previous.map(tr.mapping,tr.doc);
     const host=draft.host;
     const decorations=[Decoration.widget(draft.from,()=>host,{side:-1,key:"prova-formula-draft",stopEvent:()=>true,ignoreSelection:true})];
     const node=tr.doc.nodeAt(draft.from);
     if(draft.latex&&node?.type.name==="formula"&&draft.to-draft.from===node.nodeSize){
      decorations.push(Decoration.node(draft.from,draft.to,{style:"display:none","aria-hidden":"true","data-prova-formula-replaced":""}));
     }
     return DecorationSet.create(tr.doc,decorations);
    }
   },
   props:{decorations(state){return formulaSlotKey.getState(state)??DecorationSet.empty;}}
  })];
 }});
 const markNames=["bold","italic","underline"] as const;
function toEditor(block:Bloco):JSONContent{
 const segments:RichSegment[]=block.rich?.segments??block.texto.split("\n").flatMap((text,index)=>[...(index?[{kind:"break" as const}]:[]),...(text?[{kind:"text" as const,text,marks:[]}]:[])]);
 const content:JSONContent[]=[{type:"paragraph",content:[]}];
 for(const s of segments){
  if(s.kind==="break"){content.push({type:"paragraph",content:[]});continue;}
  const p=content[content.length-1].content!;
  if(s.kind==="math")p.push({type:"formula",attrs:{latex:s.latex}});
  else p.push({type:"text",text:s.text,marks:s.marks.map(type=>({type}))});
 }
 return {type:"doc",content};
}
function fromEditor(doc:JSONContent):RichDocument{
 const segments:RichSegment[]=[];
 for(const [i,p] of (doc.content??[]).entries()){
  if(i>0)segments.push({kind:"break"});
  for(const n of p.content??[]){
   if(n.type==="formula")segments.push({kind:"math",latex:String(n.attrs?.latex??"")});
   else if(n.type==="hardBreak")segments.push({kind:"break"});
   else if(n.type==="text"&&n.text)segments.push({kind:"text",text:n.text,marks:markNames.filter(mark=>n.marks?.some(m=>m.type===mark))});
  }
 }
 return {version:1,segments};
}
// Keep the plain-text contract and rich limits identical to the server schema.
function documentOverflow(doc:JSONContent,forceRich:boolean){
 const rich=fromEditor(doc);
 const plain=rich.segments.map(s=>s.kind==="text"?s.text:s.kind==="break"?"\n":s.latex).join("");
 const formatted=rich.segments.some(s=>s.kind==="math"||s.kind==="text"&&s.marks.length>0);
 return [Math.max(0,plain.length-3000),(forceRich||formatted)?Math.max(0,rich.segments.length-200):0,Math.max(0,rich.segments.filter(s=>s.kind==="math").length-12)];
}
// The decoration reflects the committed ProseMirror document on creation and updates.
const EmptyQuestion=Extension.create({name:"emptyQuestion",addProseMirrorPlugins(){
 return [new Plugin({props:{decorations(state){
  const first=state.doc.firstChild;
  return state.doc.childCount===1&&first?.type.name==="paragraph"&&first.content.size===0
   ?DecorationSet.create(state.doc,[Decoration.node(0,first.nodeSize,{"data-prova-empty":""})])
   :DecorationSet.empty;
 }}})];
}});
function questionLimits(notify:()=>void,forceRich:boolean){
 return Extension.create({name:"questionLimits",addProseMirrorPlugins(){
  return [new Plugin({filterTransaction(transaction,state){
   if(!transaction.docChanged)return true;
   const before=documentOverflow(state.doc.toJSON(),forceRich),after=documentOverflow(transaction.doc.toJSON(),forceRich);
   if(after.some((n,i)=>n>before[i])){notify();return false;}
   return true;
  }})];
 }});
}
export default function RichQuestionEditor({block,onChange,onDone,disabled,label,startWithFormula=false,inline=false,onFormulaOpenChange,cancelFormulaRef,attachment,fieldId,placeholder}:{block:Bloco;onChange:(patch:Partial<Bloco>)=>void;onDone?:()=>void;disabled:boolean;label:string;startWithFormula?:boolean;inline?:boolean;onFormulaOpenChange?:(open:boolean)=>void;cancelFormulaRef?:React.MutableRefObject<(()=>void)|null>;attachment?:ReactNode;fieldId?:string;placeholder?:string}){
 const profile=authoringProfiles[block.tipo];
 const changeRef=useRef(onChange);
 useLayoutEffect(()=>{changeRef.current=onChange;},[onChange]);
 const [formula,setFormula]=useState<FormulaDraft|null>(null);
 const [formattingOpen,setFormattingOpen]=useState(false);
 const [limitNotice,setLimitNotice]=useState(false);
 const surface=useRef<HTMLDivElement>(null);
 const formulaEntry=useRef<HTMLDivElement>(null);
 const wasFormulaOpen=useRef(false);
 const resumeWriting=useRef(false);
 const editor=useEditor({
  immediatelyRender:false,extensions:[StarterKit.configure({blockquote:false,bulletList:false,orderedList:false,listItem:false,heading:false,codeBlock:false,code:false,strike:false,link:false,horizontalRule:false,trailingNode:false}),FormulaNode,FormulaSlot,EmptyQuestion,questionLimits(()=>setLimitNotice(true),!inline)],
  content:toEditor(block),
  editorProps:{attributes:{...(fieldId?{id:fieldId}:{}),...(inline?{"data-prova-native-selection":""}:{}),"aria-label":label,...(placeholder?{"aria-placeholder":placeholder}:{}),role:"textbox","aria-multiline":"true",class:"min-w-0 max-w-full break-words px-3 py-3 text-base leading-relaxed outline-none whitespace-pre-wrap sm:text-sm"+(inline?" select-text":"")}},
  onCreate:({editor})=>{if(startWithFormula){const pos=editor.state.doc.content.size-1;editor.commands.setTextSelection(pos);setFormula({latex:"",from:pos,to:pos});}},
  onUpdate:({editor})=>{setLimitNotice(false);const rich=fromEditor(editor.getJSON());const formatted=rich.segments.some(s=>s.kind==="math"||s.kind==="text"&&s.marks.length>0);changeRef.current({texto:inline&&!formatted?rich.segments.map(s=>s.kind==="text"?s.text:s.kind==="break"?"\n":s.latex).join(""):richText(rich),rich:rich.segments.length&&(!inline||formatted)?rich:undefined});}
 });
 const state=useEditorState({editor,selector:({editor:e})=>({bold:e?.isActive("bold")??false,italic:e?.isActive("italic")??false,underline:e?.isActive("underline")??false,formula:((selection,node)=>Boolean(node?.type.name==="formula"&&selection&&selection.to-selection.from===node.nodeSize))(e?.state.selection,e?.state.doc.nodeAt(e.state.selection.from))})});
 useLayoutEffect(()=>{
  if(!editor)return;
  editor.setEditable(!disabled&&!formula,false);
  editor.view.dom.setAttribute("aria-readonly",disabled||formula?"true":"false");
 },[editor,disabled,formula]);
 useLayoutEffect(()=>{
  // The modal focus trap may temporarily focus its header when the old
  // toolbar is hidden. Transfer focus at the committed view transition,
  // not in a delayed callback that depends on the interim active element.
  const open=Boolean(formula);
  if(open&&!wasFormulaOpen.current){
   // The compositor is mounted at the actual cursor/node position.
    if(inline)formulaEntry.current?.scrollIntoView({block:"nearest",inline:"nearest"});
    formulaEntry.current?.focus({preventScroll:true});
  }else if(!open&&wasFormulaOpen.current&&!disabled){
   if(resumeWriting.current&&editor){resumeWriting.current=false;editor.view.focus();}
   else surface.current?.querySelector<HTMLButtonElement>("#provas-formula-trigger")?.focus({preventScroll:true});
  }
  wasFormulaOpen.current=open;
 },[formula,disabled,editor,inline]);
 useEffect(()=>{if(editor&&!inline){const scroll=surface.current?.closest<HTMLElement>("[data-modal-scroll]");if(scroll)scroll.scrollTop=0;}},[editor,formula,inline]);
 function cancelFormula(){
  if(!editor||!formula)return;
  if(formula.host)editor.view.dispatch(editor.state.tr.setMeta(formulaSlotKey,null).setMeta("addToHistory",false));
  editor.setEditable(!disabled,false);
  // Blur/hiding the contenteditable can collapse a DOM selection. Restore the
  // original atomic node selection explicitly before returning to the toolbar.
  const node=editor.state.doc.nodeAt(formula.from);
  if(formula.latex&&node?.type.name==="formula"&&formula.to-formula.from===node.nodeSize&&node.attrs.latex===formula.latex){
   editor.commands.setNodeSelection(formula.from);
  }else if(formula.from>=0&&formula.to<=editor.state.doc.content.size){
   editor.commands.setTextSelection({from:formula.from,to:formula.to});
  }
  setFormula(null);onFormulaOpenChange?.(false);
 }
 useLayoutEffect(()=>{if(!cancelFormulaRef)return;cancelFormulaRef.current=formula?cancelFormula:null;return()=>{cancelFormulaRef.current=null;};});
 if(!editor)return <p role="status" className="text-sm text-muted-foreground">A carregar editor...</p>;
 const blocked=disabled||Boolean(formula);
 function openFormula(){
   if(disabled||formula||editor?.view.composing)return;
  if(!editor)return;
  setLimitNotice(false);
  const {from,to}=editor.state.selection;
  const selectedNode=editor.state.doc.nodeAt(from);
  const latex=selectedNode?.type.name==="formula"&&to-from===selectedNode.nodeSize?String(selectedNode.attrs.latex??""):"";
  editor.setEditable(false,false);
   const draft:FormulaDraft={latex,from,to};
   if(inline){
    const host=document.createElement("span");
    host.className="not-prose my-2 block w-full min-w-0 max-w-full align-middle";
    host.contentEditable="false";
    host.setAttribute("data-prova-formula-slot","");
    draft.host=host;
    editor.view.dispatch(editor.state.tr.setMeta(formulaSlotKey,draft).setMeta("addToHistory",false));
   }
   setFormula(draft);onFormulaOpenChange?.(true);
 }
 const formulaPanel=formula?<div ref={formulaEntry} role="group" aria-label="Área de edição da fórmula" tabIndex={-1} onKeyDown={event=>{
   // Scrollable previews can enter the browser's implicit tab order. From
   // the entry landmark only, advance to the first actual editing action.
   // All subsequent Tab/Shift+Tab navigation remains native.
   if(event.key!=="Tab"||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey||event.target!==event.currentTarget)return;
   const first=event.currentTarget.querySelector<HTMLButtonElement>('button[data-formula-entry-action="true"]:not(:disabled)');
   if(!first)return;
   first.focus();
   if(document.activeElement===first)event.preventDefault();
  }} className={"min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 "+(inline?"space-y-2 border border-border bg-card p-2":"")}>{inline&&<p className="text-xs font-medium text-muted-foreground">{formula.latex?"Editar expressão":"Inserir expressão no enunciado"}</p>}<FormulaInput initial={formula.latex} disabled={disabled} onCancel={cancelFormula} onInsert={latex=>{
    if(disabled)return;
    editor.setEditable(true,false);
    const previous=editor.state.doc;
    if(!editor.chain().insertContentAt({from:formula.from,to:formula.to},{type:"formula",attrs:{latex}}).run()||editor.state.doc===previous){
     // Identical updates are legitimate; a rejected transaction must leave the composer open.
     if(latex!==formula.latex){editor.setEditable(false,false);return;}
    }
    if(formula.host)editor.view.dispatch(editor.state.tr.setMeta(formulaSlotKey,null).setMeta("addToHistory",false));
    if(inline&&formula.latex){
      const after=formula.from+1;
      if(after<=editor.state.doc.content.size)editor.commands.setTextSelection(after);
     }
     resumeWriting.current=inline;
    setFormula(null);onFormulaOpenChange?.(false);
  }}/></div>:null;
 return <div ref={surface} onDoubleClickCapture={inline?event=>{
   if(blocked||!editor.isEditable||!(event.target instanceof Element)||!event.target.closest("[data-prova-inline-formula]"))return;
   const target=event.target.closest<HTMLElement>("[data-prova-inline-formula]");
   if(!target||hasMixedTextSelection(editor.view.dom,target)||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey)return;
   const {from,to}=editor.state.selection,node=editor.state.doc.nodeAt(from);
   if(node?.type.name!=="formula"||to-from!==node.nodeSize)return;
   event.preventDefault();event.stopPropagation();openFormula();
  }:undefined} className="min-w-0 space-y-3 [&_button]:max-sm:min-h-11 [&_button]:max-sm:whitespace-normal">
  <div className={"flex min-w-0 flex-col overflow-hidden rounded-xl border border-border text-foreground focus-within:ring-4 focus-within:ring-klasse-gold/20 "+(formula&&!inline?"hidden":"")}>
   <div className={"prova-writing relative order-first sm:order-last "+(inline&&formula?"bg-card":"")} data-prova-canvas={inline&&formula?"formula-context":inline?profile.canvas:"desktop"} data-prova-formula-context={inline&&formula?"":undefined}>
    {inline&&placeholder&&!formula&&<span data-prova-placeholder="" aria-hidden="true" className="pointer-events-none absolute left-3 right-3 top-3 text-base leading-relaxed text-muted-foreground sm:text-sm">{placeholder}</span>}<EditorContent editor={editor}/>
   </div>
   <div role="group" aria-label="Formatação do enunciado" className={(formula?"hidden":"flex")+" flex-wrap items-center gap-1 border-t border-border p-1 sm:order-first sm:border-b sm:border-t-0 sm:p-2 "+(inline?"bg-card":"bg-muted/30")}>
    {inline&&profile.blank&&<Button type="button" size="sm" variant="ghost" className="px-2 text-foreground" disabled={blocked} onPointerDown={e=>e.preventDefault()} onClick={()=>editor.chain().focus().insertContent("____").run()}><TextCursorInput/> Inserir lacuna</Button>}
    <Button id="provas-formula-trigger" type="button" size="sm" variant={inline?"ghost":"outline"} className={inline?(profile.formula==="more"&&!formattingOpen&&!state?.formula?"hidden":"px-2 text-foreground"):undefined} disabled={blocked} onPointerDown={e=>e.preventDefault()} onClick={openFormula}><Sigma/> {state?.formula?"Editar fórmula":"Fórmula"}</Button>
    {attachment}
    <Button type="button" size="sm" variant="ghost" className="px-2 text-foreground sm:hidden" aria-expanded={formattingOpen} aria-controls="provas-rich-formatting" disabled={blocked} onPointerDown={e=>e.preventDefault()} onClick={()=>setFormattingOpen(v=>!v)}><SlidersHorizontal/> {inline&&profile.formula==="more"?"Mais":"Formatação"}</Button>
    <div id="provas-rich-formatting" className={(formattingOpen?"flex":"hidden sm:flex")+" w-full flex-wrap items-center gap-1 border-t border-border pt-1 sm:w-auto sm:border-0 sm:pt-0"}>
     <Button type="button" size="sm" variant={state?.bold?"secondary":"ghost"} aria-label="Negrito" aria-pressed={state?.bold} disabled={blocked} onPointerDown={e=>e.preventDefault()} onClick={()=>editor.chain().focus().toggleBold().run()}><Bold/><span className="hidden sm:inline">Negrito</span></Button>
     <Button type="button" size="sm" variant={state?.italic?"secondary":"ghost"} aria-label="Itálico" aria-pressed={state?.italic} disabled={blocked} onPointerDown={e=>e.preventDefault()} onClick={()=>editor.chain().focus().toggleItalic().run()}><Italic/><span className="hidden sm:inline">Itálico</span></Button>
     <Button type="button" size="sm" variant={state?.underline?"secondary":"ghost"} aria-label="Sublinhado" aria-pressed={state?.underline} disabled={blocked} onPointerDown={e=>e.preventDefault()} onClick={()=>editor.chain().focus().toggleUnderline().run()}><Underline/><span className="hidden sm:inline">Sublinhado</span></Button>
     <Button type="button" size="sm" variant="ghost" aria-label="Desfazer" disabled={blocked} onPointerDown={e=>e.preventDefault()} onClick={()=>editor.chain().focus().undo().run()}><Undo2/><span className="hidden sm:inline">Desfazer</span></Button>
     <Button type="button" size="sm" variant="ghost" aria-label="Refazer" disabled={blocked} onPointerDown={e=>e.preventDefault()} onClick={()=>editor.chain().focus().redo().run()}><Redo2/><span className="hidden sm:inline">Refazer</span></Button>
    </div>
   </div>
  </div>
  {limitNotice&&<p role="status" className="text-xs text-destructive">Limite da pergunta atingido: 3000 caracteres, 200 segmentos formatados ou 12 fórmulas.</p>}
  {formulaPanel&&(formula?.host?createPortal(formulaPanel,formula.host):formulaPanel)}
  {!formula&&!inline&&onDone&&<div className="flex justify-end border-t border-border bg-card pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2"><Button type="button" className="w-full sm:w-auto" tone="gold" disabled={blocked} onClick={onDone}><Check/> Concluir edição</Button></div>}
 </div>;
}
