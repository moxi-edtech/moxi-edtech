import { safeLatex,validGridDimensions,type MathGridEnvironment } from "./rich";
import { mathMarkup } from "./math";
import { formulaModels,modelExpression,type FormulaModelId } from "./formulaModels";

export type MathNode =
 | {kind:"token";value:string}
 | {kind:"group";open:"("|"["|"{";body:MathNode[];scalable?:boolean}
 | {kind:"wrapper";command:MathWrapper;body:MathNode[]}
 | {kind:"fraction";command:"\\frac"|"\\dfrac"|"\\tfrac";numerator:MathNode[];denominator:MathNode[]}
 | {kind:"root";index?:MathNode[];body:MathNode[]}
 | {kind:"script";symbol:"^"|"_";body:MathNode[];braced:boolean}
 | {kind:"grid";env:MathGridEnvironment;rows:MathNode[][][]};
export type MathWrapper="\\vec"|"\\overline"|"\\underline"|"\\hat"|"\\bar"|"\\mathrm"|"\\mathbf"|"\\mathit";
const wrapperCommands=new Set<string>(["\\vec","\\overline","\\underline","\\hat","\\bar","\\mathrm","\\mathbf","\\mathit"]);
export type MathSlot="body"|"numerator"|"denominator"|"index"|`cell:${number}:${number}`;
export type MathPath=readonly {index:number;slot:MathSlot}[];
export const AST_LIMITS={depth:8,nodes:160,characters:300} as const;
const closing={"(":")","[":"]","{":"}"} as const;
const forbiddenCommands=new Set(["\\text","\\mathrm","\\mathbf","\\mathit","\\left","\\right","\\vec","\\overline","\\underline","\\hat","\\bar"]);
const tokenPattern=/^(?:\\[A-Za-z]+|\\[,;! ]|-?(?:\d+(?:\.\d+)?|\.\d+)|[A-Za-z]|[+\-=*/.,:;|!′°→≤≥≠×÷±∞]| +)$/u;
export function tokenNode(value:string):MathNode{return {kind:"token",value};}
export function mathSlots(node:MathNode):{key:MathSlot;label:string;nodes:MathNode[]}[]{
 switch(node.kind){
  case "grid":return node.rows.flatMap((row,r)=>row.map((nodes,c)=>({key:`cell:${r}:${c}` as MathSlot,label:node.env==="cases"?"Equação "+(r+1):"Linha "+(r+1)+" · Coluna "+(c+1),nodes})));
  case "fraction":return [{key:"numerator",label:"Numerador",nodes:node.numerator},{key:"denominator",label:"Denominador",nodes:node.denominator}];
  case "root":return [...(node.index?[{key:"index" as const,label:"Índice da raiz",nodes:node.index}]:[]),{key:"body",label:"Radicando",nodes:node.body}];
  case "script":return [{key:"body",label:node.symbol==="^"?"Expoente":"Índice",nodes:node.body}];
  case "wrapper":return [{key:"body",label:"Expressão interna",nodes:node.body}];
  case "group":return [{key:"body",label:node.open==="("?"Parênteses":node.open==="["?"Colchetes":"Expressão interna",nodes:node.body}];
  default:return [];
 }
}
export function serializeMath(nodes:readonly MathNode[]):string{
 let out="";
 for(const n of nodes){
  const value=n.kind==="grid"?"\\begin{"+n.env+"}"+n.rows.map(row=>row.map(serializeMath).join("&")).join("\\\\")+"\\end{"+n.env+"}":n.kind==="token"?n.value:n.kind==="group"?(n.scalable?"\\left":"")+n.open+serializeMath(n.body)+(n.scalable?"\\right":"")+closing[n.open]:n.kind==="wrapper"?n.command+"{"+serializeMath(n.body)+"}":n.kind==="fraction"?n.command+"{"+serializeMath(n.numerator)+"}{"+serializeMath(n.denominator)+"}":n.kind==="root"?"\\sqrt"+(n.index?"["+serializeMath(n.index)+"]":"")+"{"+serializeMath(n.body)+"}":n.symbol+(n.braced?"{"+serializeMath(n.body)+"}":serializeMath(n.body));
  // A newly adjacent alphabetic token must not extend a TeX command name.
  if(/\\[A-Za-z]+$/.test(out)&&/^[A-Za-z]/.test(value))out+=" ";
  out+=value;
 }
 return out;
}
export function mathTreeValid(nodes:readonly MathNode[],allowEmpty=false):boolean{
 let count=0;
 function walk(list:readonly MathNode[],depth:number,inGrid=false):boolean{
  if(depth>AST_LIMITS.depth||(!allowEmpty&&!list.length))return false;
  for(const n of list){
   if(++count>AST_LIMITS.nodes)return false;
   if(n.kind==="grid"&&(inGrid||!validGridDimensions(n.env,n.rows)))return false;
   if(n.kind==="token"&&(!tokenPattern.test(n.value)||forbiddenCommands.has(n.value)))return false;
   if(n.kind==="wrapper"&&!wrapperCommands.has(n.command)||n.kind==="group"&&n.scalable&&n.open==="{")return false;
   if(n.kind==="script"&&!n.braced&&(n.body.length!==1||n.body[0].kind!=="token"||!/^[A-Za-z0-9]$/.test(n.body[0].value)))return false;
   for(const slot of mathSlots(n))if(!walk(slot.nodes,depth+1,inGrid||n.kind==="grid"))return false;
  }
  return true;
 }
 return walk(nodes,0)&&serializeMath(nodes).length<=AST_LIMITS.characters;
}
export function validMathExpression(nodes:readonly MathNode[]):string|null{
 if(!mathTreeValid(nodes))return null;
 // All required slots must contain visible content, not only whitespace.
 function filled(list:readonly MathNode[]):boolean{return list.some(n=>n.kind!=="token"||n.value.trim())&&list.every(n=>mathSlots(n).every(s=>filled(s.nodes)));}
 if(!filled(nodes))return null;
 const latex=serializeMath(nodes);
 // A script must have a base; reject empty required arguments and dangling
 // binary operators, except a final equality reserved for the pupil.
 if(/(?:^|[({\[])[\^_]/.test(latex)||/\\(?:frac|dfrac|tfrac|sqrt)\s*\{\s*\}/.test(latex)||/[+\-*/]$/.test(latex)||/\\(?:times|div|pm|leq|geq|neq)\s*$/.test(latex))return null;
 return safeLatex(latex)&&mathMarkup(latex)?latex:null;
}
/** Parse only the supported structural grammar. Unsupported legacy TeX stays unchanged. */
export function parseMath(source:string):MathNode[]|null{
 if(!safeLatex(source)||!mathMarkup(source))return null;
 let pos=0,count=0;
 function takeGroup(open:"("|"["|"{",depth:number):MathNode[]{
  if(source[pos]!==open)throw Error("group");
  pos++;
  const body=sequence(closing[open],depth+1);
  if(source[pos]!==closing[open])throw Error("close");
  pos++;return body;
 }
 function sequence(stop:string,depth:number):MathNode[]{
  if(depth>AST_LIMITS.depth)throw Error("depth");
  const nodes:MathNode[]=[];
  while(pos<source.length&&(!stop||!source.startsWith(stop,pos))){
   if(++count>AST_LIMITS.nodes)throw Error("size");
   const c=source[pos];
   if(source.startsWith("\\begin{",pos)){
    const match=/^\\begin\{(cases|pmatrix|vmatrix)\}/.exec(source.slice(pos));if(!match)throw Error("grid");
    const env=match[1] as MathGridEnvironment,endTag="\\end{"+env+"}",bodyStart=pos+match[0].length,end=source.indexOf(endTag,bodyStart);
    if(end<0)throw Error("grid end");
    const rows=source.slice(bodyStart,end).split("\\\\").map(row=>row.split("&").map(cell=>parseMath(cell)));
    if(rows.some(row=>row.some(cell=>!cell)))throw Error("grid cell");
    nodes.push({kind:"grid",env,rows:rows as MathNode[][][]});pos=end+endTag.length;continue;
   }
   if(source.startsWith("\\left(",pos)||source.startsWith("\\left[",pos)){
    const open=source[pos+5] as "("|"[",end="\\right"+closing[open];pos+=6;
    const body=sequence(end,depth+1);
    if(!source.startsWith(end,pos))throw Error("scalable delimiter");
    pos+=end.length;nodes.push({kind:"group",open,body,scalable:true});continue;
   }
   if(c==="("||c==="["||c==="{"){nodes.push({kind:"group",open:c,body:takeGroup(c,depth)});continue;}
   if(c===")"||c==="]"||c==="}")throw Error("unexpected close");
   if(c==="^"||c==="_"){
    pos++;
    if(source[pos]==="{")nodes.push({kind:"script",symbol:c,body:takeGroup("{",depth),braced:true});
    else if(/^[A-Za-z0-9]$/.test(source[pos]??""))nodes.push({kind:"script",symbol:c,body:[tokenNode(source[pos++])],braced:false});
    else throw Error("script");
    continue;
   }
   // A minus is part of a literal only in unary position; binary subtraction stays a separate token.
   const prior=lastSignificant(nodes);
   const signed=c==="-"&&(!prior||prior.kind==="token"&&isMathOperator(prior.value))?source.slice(pos).match(/^-(?:\d+(?:\.\d+)?|\.\d+)/)?.[0]:undefined;
   const lexeme=signed??source.slice(pos).match(/^(?:\\[A-Za-z]+|\\[,;! ]|\d+(?:\.\d+)?|\.\d+|[A-Za-z]|[+\-=*/.,:;|!′°→≤≥≠×÷±∞]| +)/u)?.[0];
   if(!lexeme||forbiddenCommands.has(lexeme)&&!wrapperCommands.has(lexeme))throw Error("token");
   pos+=lexeme.length;
   if(wrapperCommands.has(lexeme)){nodes.push({kind:"wrapper",command:lexeme as MathWrapper,body:takeGroup("{",depth)});}
   else if(lexeme==="\\frac"||lexeme==="\\dfrac"||lexeme==="\\tfrac"){
    nodes.push({kind:"fraction",command:lexeme,numerator:takeGroup("{",depth),denominator:takeGroup("{",depth)});
   }else if(lexeme==="\\sqrt"){
    const index=source[pos]==="["?takeGroup("[",depth):undefined;
    nodes.push({kind:"root",index,body:takeGroup("{",depth)});
   }else nodes.push(tokenNode(lexeme));
  }
  return nodes;
 }
 try{const nodes=sequence("",0);return pos===source.length&&mathTreeValid(nodes)&&serializeMath(nodes)===source?nodes:null;}catch{return null;}
}
export function modelMathTree(id:FormulaModelId):MathNode[]|null{
 const model=formulaModels.find(m=>m.id===id);
 if(!model)return null;
 const value=modelExpression(id,model.fields.map(f=>f.example));
 return value?parseMath(value):null;
}
export function mathAt(nodes:MathNode[],path:MathPath):MathNode[]|null{
 let list=nodes;
 for(const step of path){const n=list[step.index];const slot=n&&mathSlots(n).find(s=>s.key===step.slot);if(!slot)return null;list=slot.nodes;}
 return list;
}
export function replaceMathAt(nodes:MathNode[],path:MathPath,replacement:MathNode[]):MathNode[]|null{
 if(!path.length)return replacement;
 const [step,...rest]=path,n=nodes[step.index],slot=n&&mathSlots(n).find(s=>s.key===step.slot);
 if(!slot)return null;
 const value=replaceMathAt(slot.nodes,rest,replacement);if(!value)return null;
 return nodes.map((item,i)=>{
  if(i!==step.index)return item;
  if(item.kind==="grid"){const [,r,c]=step.slot.split(":").map(Number);return {...item,rows:item.rows.map((row,ri)=>row.map((cell,ci)=>ri===r&&ci===c?value:cell))};}
  return {...item,[step.slot]:value,...(item.kind==="script"?{braced:true}:{})};
 });
}
export function mathNodeLabel(node:MathNode):string{
 switch(node.kind){
  case "grid":return node.env==="cases"?"Sistema de equações":node.env==="vmatrix"?"Determinante":"Matriz";
  case "fraction":return "Fracção";
  case "root":return "Raiz";
  case "script":return node.symbol==="^"?"Expoente":"Índice";
  case "wrapper":return ({"\\vec":"Vector","\\overline":"Barra superior","\\underline":"Sublinhado","\\hat":"Acento circunflexo","\\bar":"Barra","\\mathrm":"Estilo normal","\\mathbf":"Negrito","\\mathit":"Itálico"} as const)[node.command];
  case "group":return node.open==="("?"Parênteses":node.open==="["?"Colchetes":"Grupo interno";
  default:return /^\s+$/.test(node.value)?"Espaço":node.value==="\\,"?"Espaço fino":node.value;
 }
}
export const mathSymbols=[["+", "+"],["−","-"],["×","\\times"],["÷","\\div"],["=","="],["±","\\pm"],["≤","\\leq"],["≥","\\geq"],["≠","\\neq"],["·","\\cdot"],["π","\\pi"],["∞","\\infty"],["sin","\\sin"],["cos","\\cos"],["tan","\\tan"],["log","\\log"],["ln","\\ln"],["∫","\\int"],["∑","\\sum"],["lim","\\lim"],["→","→"],["°","\\circ"],["!","!"],["′","′"],["σ","\\sigma"],["μ","\\mu"]] as const;
export const editableGreekVariables=[["α","\\alpha"],["β","\\beta"],["γ","\\gamma"],["δ","\\delta"],["θ","\\theta"],["λ","\\lambda"],["μ","\\mu"],["σ","\\sigma"],["ω","\\omega"],["φ","\\phi"],["π","\\pi"],["Δ","\\Delta"],["Ω","\\Omega"],["Γ","\\Gamma"],["Σ","\\Sigma"]] as const;
export function normalizeEditableMathValue(value:string):string{return editableGreekVariables.find(([glyph])=>glyph===value)?.[1]??value.replace(",",".");}
export function mathEditableDisplay(value:string):string{return editableGreekVariables.find(([,command])=>command===value)?.[0]??value;}
export function editableMathToken(value:string):boolean{return /^(?:-?(?:\d+(?:\.\d+)?|\.\d+)|[A-Za-z])$/.test(value)||editableGreekVariables.some(([,command])=>command===value);}
export function validMathToken(value:string):boolean{return editableMathToken(value)&&value.length<=16;}

/** Signs are unary only where an operand is expected. */
function isMathOperator(value:string):boolean{
 return /^(?:[+\-*/=×÷±≤≥≠]|\\(?:times|div|cdot|pm|mp|le|leq|ge|geq|ne|neq|approx|equiv|in|notin))$/.test(value);
}
function significant(nodes:readonly MathNode[]):MathNode[]{return nodes.filter(n=>n.kind!=="token"||n.value.trim());}
function lastSignificant(nodes:readonly MathNode[]):MathNode|undefined{
 for(let i=nodes.length-1;i>=0;i--){const node=nodes[i];if(node.kind!=="token"||node.value.trim())return node;}
 return undefined;
}
/** Preserve an existing unary literal's notation. For a newly negative base or
 * an operand following another token, use explicit parentheses to avoid
 * accidental subtraction, sign concatenation or exponent precedence changes. */
export function editableValueNode(value:string,before:readonly MathNode[],after:readonly MathNode[],previous?:MathNode):MathNode{
 const literal=tokenNode(value);
 const prior=lastSignificant(before),following=significant(after)[0];
 if(following?.kind==="script"&&/^(?:\d{2,}|\d*\.\d+)$/.test(value)&&previous?.kind==="token"&&previous.value!==value)return {kind:"group",open:"{",body:[literal]};
 if(!value.startsWith("-")||previous?.kind==="token"&&previous.value.startsWith("-"))return literal;
 if(following?.kind==="script"||prior&&!(prior.kind==="token"&&prior.value==="=")){
  return {kind:"group",open:"(",body:[literal]};
 }
 return literal;
}
/** Contiguous sibling range only; never detach an exponent or index from its base. */
export function groupMathRange(nodes:MathNode[],first:number,last:number):MathNode[]|null{
 const start=Math.min(first,last),end=Math.max(first,last);
 if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end>=nodes.length)return null;
 const body=nodes.slice(start,end+1),visible=significant(body);
 const tail=visible[visible.length-1];
 if(!visible.length||visible[0].kind==="script"||tail?.kind==="token"&&isMathOperator(tail.value))return null;
 const head=visible[0];
 const before=lastSignificant(nodes.slice(0,start));
 if(head.kind==="token"&&isMathOperator(head.value)&&(!(head.value==="-"||head.value==="+")||before&&!(before.kind==="token"&&isMathOperator(before.value))))return null;
 if(significant(nodes.slice(end+1))[0]?.kind==="script")return null;
 const next:MathNode[]=[...nodes.slice(0,start),{kind:"group",open:"(",body},...nodes.slice(end+1)];
 return mathTreeValid(next,true)?next:null;
}
/** Removing visible parentheses is an explicit mathematical operation.
 * Retain TeX-only braces; those are structural and cannot be ungrouped. */
export function ungroupMathRange(nodes:MathNode[],index:number):MathNode[]|null{
 const group=nodes[index];
 if(group?.kind!=="group"||group.open==="{"||!group.body.length)return null;
 const before=lastSignificant(nodes.slice(0,index)),after=significant(nodes.slice(index+1))[0];
 // Do not turn implicit multiplication or a function argument into concatenation,
 // nor turn a power of a group into a power of its final token.
 if(before&&!(before.kind==="token"&&isMathOperator(before.value)))return null;
 if(after&&!(after.kind==="token"&&isMathOperator(after.value)))return null;
 const next=[...nodes.slice(0,index),...group.body,...nodes.slice(index+1)];
 return mathTreeValid(next,true)?next:null;
}


/** Attach a script to an existing atom, keeping its other script intact.
 * Numeric literals with several digits need TeX braces: 12^2 would bind to 2.
 * A negative literal needs visible parentheses when used as a new power base. */
export function attachMathScript(nodes:MathNode[],index:number,symbol:"^"|"_"): {nodes:MathNode[];index:number}|null{
 const base=nodes[index];
 if(!base||base.kind==="script"||base.kind==="token"&&(!base.value.trim()||isMathOperator(base.value)||/^[.,:;|!′°]$/.test(base.value)||/^\\[,;! ]$/.test(base.value)))return null;
 let end=index+1;
 while(nodes[end]?.kind==="script"){
  const script=nodes[end] as Extract<MathNode,{kind:"script"}>;
  if(script.symbol===symbol)return null;
  end++;
 }
 const replacement:MathNode=base.kind==="token"&&/^-/.test(base.value)?{kind:"group",open:"(",body:[base]}:base.kind==="token"&&/^(?:\d{2,}|\d*\.\d+)$/.test(base.value)?{kind:"group",open:"{",body:[base]}:base;
 const script:MathNode={kind:"script",symbol,braced:true,body:[tokenNode(symbol==="^"?"2":"1")]};
 const next=[...nodes.slice(0,index),replacement,...nodes.slice(index+1,end),script,...nodes.slice(end)];
 return mathTreeValid(next,true)?{nodes:next,index:end}:null;
}


/** Before/after refers to a complete base + scripts, not the gap inside it. */
export function mathInsertionIndex(nodes:readonly MathNode[],selection:number|null,position:"before"|"after"|"end"|"replace"):number{
 if(selection===null||position==="end")return nodes.length;
 if(position==="replace")return selection;
 let index=selection;
 if(position==="before"){
  while(index>0&&nodes[index]?.kind==="script")index--;
  return index;
 }
 index++;
 while(nodes[index]?.kind==="script")index++;
 return index;
}


/** Navigate in row-major order from any nested part of a matrix.
 * Never replace a complex cell: focus its first editable atom. */
export function adjacentMathCell(tree:MathNode[],path:MathPath,delta:-1|1):{path:MathPath;index:number;value:string}|null{
 for(let depth=path.length-1;depth>=0;depth--){
  const step=path[depth];if(!step.slot.startsWith("cell:"))continue;
  const parent=path.slice(0,depth),grid=mathAt(tree,parent)?.[step.index];
  if(grid?.kind!=="grid"||grid.env==="cases")return null;
  const [,r,c]=step.slot.split(":").map(Number),cols=grid.rows[0].length;
  const next=r*cols+c+delta;
  if(next<0||next>=grid.rows.length*cols)return null;
  const row=Math.floor(next/cols),col=next%cols;
  const target:MathPath=[...parent,{index:step.index,slot:("cell:"+row+":"+col) as MathSlot}];
  function firstEditable(nodes:MathNode[],at:MathPath):{path:MathPath;index:number;value:string}|null{
   for(let index=0;index<nodes.length;index++){
    const n=nodes[index];
    if(n.kind==="token"&&editableMathToken(n.value))return {path:at,index,value:n.value};
    for(const slot of mathSlots(n)){const found=firstEditable(slot.nodes,[...at,{index,slot:slot.key}]);if(found)return found;}
   }
   return null;
  }
  return firstEditable(grid.rows[row][col],target);
 }
 return null;
}


/** A model is an explicit addition, not a replacement or accidental numeric
 * concatenation. Respect a separator the author already entered; otherwise
 * insert the chosen separator (addition by default). */
export function appendMathModel(list:readonly MathNode[],id:FormulaModelId,separator="+" as "+"|"-"|"\\times"|"\\div"): {nodes:MathNode[];index:number}|null{
 const model=modelMathTree(id);if(!model||!validMathExpression(model))return null;
 const previous=lastSignificant(list);
 const join=previous&&!(previous.kind==="token"&&isMathOperator(previous.value))?[tokenNode(separator)]:[];
 const nodes=[...list,...join,...model];
 return mathTreeValid(nodes,true)?{nodes,index:list.length+join.length}:null;
}


/** Remove the selected atom, not just its visual token. A base owns its
 * following scripts (including intervening TeX whitespace). Transparent
 * braces around a single base are not a separate user-visible operand. */
export function removeMathElement(tree:MathNode[],path:MathPath,index:number):{nodes:MathNode[];path:MathPath}|null{
 const list=mathAt(tree,path),selected=list?.[index];
 if(!list||!selected||!Number.isInteger(index)||index<0)return null;
 if(list.length===1&&path.length){
  const step=path[path.length-1],parentPath=path.slice(0,-1),parent=mathAt(tree,parentPath)?.[step.index];
  if(step.slot==="body"&&parent?.kind==="group"&&parent.open==="{")return removeMathElement(tree,parentPath,step.index);
 }
 let end=index+1;
 if(selected.kind!=="script"&&!(selected.kind==="token"&&(!selected.value.trim()||isMathOperator(selected.value)))){
  // Whitespace before a script does not give it a new mathematical base.
  let cursor=end;
  while(cursor<list.length){
   const n=list[cursor];
   if(n.kind==="token"&&!n.value.trim()){cursor++;continue;}
   if(n.kind!=="script")break;
   end=++cursor;
  }
 }
 const before=list.slice(0,index),after=list.slice(end);
 const left=lastSignificant(before),right=significant(after)[0];
 // Deleting a separator must not silently turn 2 + 3 into 23.
 if(left?.kind==="token"&&right?.kind==="token"&&/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(left.value)&&/^\d|^\.\d/.test(right.value))return null;
 const result=replaceMathAt(tree,path,[...before,...after]);
 return result&&mathTreeValid(result,true)?{nodes:result,path}:null;
}
