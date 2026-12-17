import { tipos,type Bloco } from "./schema";

export type QuestionType=Bloco["tipo"];
export const isQuestion=(type:QuestionType)=>type!=="grupo"&&type!=="texto";
export const questionTypes=(Object.keys(tipos) as QuestionType[]).filter(isQuestion);
export const structureTypes=["grupo","texto"] as const;
export const structureLabels={grupo:"Grupo de perguntas",texto:"Texto de apoio"} as const;
export const structureHelp={grupo:"Organiza a prova em secções, com numeração e cotação automáticas.",texto:"Conteúdo de referência para as perguntas seguintes. Não tem cotação nem espaço de resposta."} as const;
/** Groups use the existing non-empty texto contract; "Grupo" is the untitled marker. */
export const UNTITLED_GROUP="Grupo";
export function groupRoman(value:number):string{
 let n=value,result="";
 for(const [v,s] of [[1000,"M"],[900,"CM"],[500,"D"],[400,"CD"],[100,"C"],[90,"XC"],[50,"L"],[40,"XL"],[10,"X"],[9,"IX"],[5,"V"],[4,"IV"],[1,"I"]] as const){while(n>=v){result+=s;n-=v;}}
 return result;
}
export function groupLabel(ordinal:number){return groupRoman(ordinal)+" Grupo";}
const legacyGroupPrefix=/^\s*(?:(?:[IVXLCDM]+|\d+\.?[ºª]?)\s+Grupo|Grupo\s+(?:[IVXLCDM]+|\d+\.?[ºª]?))(?=\s*[:—–-]|\s*$|\s+)/i;
export function groupTitleInput(text:string):string{
 if(text.trim()===UNTITLED_GROUP)return "";
 return text.replace(legacyGroupPrefix,"").replace(/^\s*[:—–-]\s*/,"").trimStart();
}
export function groupTitle(text:string){return groupTitleInput(text).trim();}
export function groupHeading(ordinal:number,text:string){const title=groupTitle(text);return groupLabel(ordinal)+(title?" — "+title:"");}
export type GroupSummary={ordinal:number;index:number;end:number;label:string;title:string;questions:number;total:number;assigned:number;hasNumeric:boolean};
export function groupSummaries(blocks:readonly Bloco[]):GroupSummary[]{
 const result:GroupSummary[]=[];let active:GroupSummary|undefined;
 blocks.forEach((b,index)=>{
  if(b.tipo==="grupo"){if(active)active.end=index;const ordinal=result.length+1;active={ordinal,index,end:blocks.length,label:groupLabel(ordinal),title:groupHeading(ordinal,b.texto),questions:0,total:0,assigned:0,hasNumeric:false};result.push(active);}
  else if(active&&isQuestion(b.tipo)&&b.cotacao_modo!=="alineas"){active.questions++;active.total+=b.cotacao_cent??0;if(b.cotacao_cent!==undefined){active.hasNumeric=true;if(b.cotacao_cent>0)active.assigned++;}}
 });
 return result;
}
/** Map each existing block to its group header by object identity, not ordinal. */
export function groupOwners(blocks:readonly Bloco[]):Map<Bloco,Bloco|null>{
 const result=new Map<Bloco,Bloco|null>();let active:Bloco|null=null;
 for(const block of blocks){if(block.tipo==="grupo")active=block;else result.set(block,active);}
 return result;
}
export function moveChangesGroup(blocks:readonly Bloco[],from:number,to:number):boolean{
 const next=[...blocks];const [moved]=next.splice(from,1);if(!moved)return false;next.splice(to,0,moved);
 const old=groupOwners(blocks),updated=groupOwners(next);
 return [...old].some(([b,owner])=>updated.get(b)!==owner);
}
/** Keep the existing printed numbering independent from structural block position. */
export function blockNumbering(blocks:readonly Bloco[]){
 let number=0,letter=0,group=0;
 return blocks.map(b=>{
  if(b.tipo==="grupo"){number=0;letter=0;group++;return {prefix:null,label:groupLabel(group),short:groupRoman(group),group};}
  if(b.tipo==="texto")return {prefix:null,label:"Texto de apoio",short:"T",group};
  if(b.tipo==="alinea"){const prefix=String.fromCharCode(97+(letter++%26))+")";return {prefix,label:"Alínea "+prefix,short:prefix,group};}
  const prefix=String(++number)+".";letter=0;return {prefix,label:"Pergunta "+number,short:String(number),group};
 });
}
export function blockFieldLabel(tipo:QuestionType):string{return tipo==="texto"?"Texto de apoio":tipo==="grupo"?"Título do grupo":"Enunciado";}
export function questionTemplate(tipo:QuestionType):Bloco{
 const linhas=tipo==="discursiva"||tipo==="alinea"?2:tipo==="calculo"?6:tipo==="desenho"?8:0;
 return {tipo,texto:tipo==="grupo"?UNTITLED_GROUP:"",linhas,...(tipo==="escolha"?{alternativas:["","","",""]}:{})};
}
export const placeholders:Record<QuestionType,string>={
 discursiva:"Ex.: Define energia.",verdadeiro_falso:"Ex.: A Terra gira em torno do Sol.",escolha:"Ex.: Qual é a unidade de energia?",lacunas:"Ex.: A unidade de energia é ____.",calculo:"Ex.: Resolve a equação 2x + 5 = 15.",desenho:"Ex.: Desenha um circuito eléctrico.",alinea:"Ex.: Justifica a tua resposta.",grupo:"Ex.: Compreensão",texto:"Ex.: Insira o texto, dados ou situação que os alunos devem consultar."
};
export function suggestedTypes(disciplina:string):QuestionType[]{
 const name=disciplina.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 if(/matemat|fisica|quimica/.test(name))return ["calculo","discursiva","escolha","verdadeiro_falso"];
 if(/visual|plastica|desenho/.test(name))return ["desenho","discursiva","escolha"];
 if(/biolog|geograf|ciencias/.test(name))return ["discursiva","desenho","lacunas","verdadeiro_falso"];
 if(/portugues|lingua|literatura/.test(name))return ["discursiva","lacunas","alinea"];
 return ["discursiva","verdadeiro_falso","escolha","lacunas"];
}
export function formatCotacao(cent:number){return (cent/100).toFixed(2).replace(/\.?0+$/,"").replace(".",",");}


/** One shared authoring policy for all nine content types. Optional tools remain
 * available, but only contextual essentials are exposed on a mobile canvas. */
type AuthoringProfile={score:boolean;answer:"optional"|"none"|"hidden";formula:"primary"|"more"|"hidden";image:boolean;blank:boolean;alternatives:boolean;canvas:"standard"|"compact"|"title"};
export const authoringProfiles={
 discursiva:{score:true,answer:"optional",formula:"primary",image:true,blank:false,alternatives:false,canvas:"standard"},
 calculo:{score:true,answer:"optional",formula:"primary",image:true,blank:false,alternatives:false,canvas:"standard"},
 escolha:{score:true,answer:"none",formula:"more",image:true,blank:false,alternatives:true,canvas:"compact"},
 verdadeiro_falso:{score:true,answer:"none",formula:"more",image:true,blank:false,alternatives:false,canvas:"compact"},
 lacunas:{score:true,answer:"none",formula:"more",image:true,blank:true,alternatives:false,canvas:"compact"},
 desenho:{score:true,answer:"optional",formula:"more",image:true,blank:false,alternatives:false,canvas:"compact"},
 alinea:{score:true,answer:"optional",formula:"primary",image:true,blank:false,alternatives:false,canvas:"standard"},
 texto:{score:false,answer:"hidden",formula:"more",image:true,blank:false,alternatives:false,canvas:"standard"},
 grupo:{score:false,answer:"hidden",formula:"hidden",image:false,blank:false,alternatives:false,canvas:"title"},
} as const satisfies Record<QuestionType,AuthoringProfile>;

export function showAnswerSettings(block:Bloco,requested=false){
 if(block.cotacao_modo==="alineas")return false;
 const policy=authoringProfiles[block.tipo].answer;
 return policy==="optional"||policy==="none"&&(requested||block.linhas>0&&block.resposta_formato!=="nenhum");
}

/** Alíneas are sequential children of the preceding ordinary question in the
 * same group. Do not invent a parent for an imported orphan or cross a group. */
export function alineaParentIndex(blocks:readonly Bloco[],index:number):number|null{
 for(let i=index-1;i>=0;i--){
  const tipo=blocks[i].tipo;
  if(tipo==="grupo")return null;
  if(isQuestion(tipo)&&tipo!=="alinea")return i;
 }
 return null;
}
/** Derived presentation; never persist or double count the subtotal. */
export function questionFamily(blocks:readonly Bloco[],index:number){
 const block=blocks[index];if(!block||!isQuestion(block.tipo))return null;
 const parent=block.tipo==="alinea"?alineaParentIndex(blocks,index):index;
 if(parent===null)return null;
 const children:number[]=[];
 for(let i=parent+1;i<blocks.length;i++){
  const tipo=blocks[i].tipo;
  if(tipo==="grupo"||isQuestion(tipo)&&tipo!=="alinea")break;
  if(tipo==="alinea")children.push(i);
 }
 const own=blocks[parent].cotacao_cent??0;
 const childrenTotal=children.reduce((total,i)=>total+(blocks[i].cotacao_cent??0),0);
 return {parent,children,own,childrenTotal,total:own+childrenTotal};
}
export function moveChangesAlineaParent(blocks:readonly Bloco[],from:number,to:number):boolean{
 const next=[...blocks];const [moved]=next.splice(from,1);if(!moved)return false;next.splice(to,0,moved);
 return blocks.some((b,i)=>{
  if(b.tipo!=="alinea")return false;
  const before=alineaParentIndex(blocks,i),after=alineaParentIndex(next,next.indexOf(b));
  return (before===null?null:blocks[before])!==(after===null?null:next[after]);
 });
}
export function alineaInsertionIndex(blocks:readonly Bloco[],index:number):number|null{
 const block=blocks[index];if(!block||!isQuestion(block.tipo))return null;
 const parent=block.tipo==="alinea"?alineaParentIndex(blocks,index):index;
 if(parent===null)return null;
 let next=parent+1,insertion=next;
 // Preserve interleaved text and existing alíneas, but do not move a trailing
 // supporting text away from the next ordinary question.
 while(next<blocks.length&&(blocks[next].tipo==="alinea"||blocks[next].tipo==="texto")){
  if(blocks[next].tipo==="alinea")insertion=next+1;
  next++;
 }
 return insertion;
}


/** Presentation only: the document remains a single ordered list of blocks. */
export function blockEditorKind(tipo:QuestionType):"group"|"support"|"question"{
 return tipo==="grupo"?"group":tipo==="texto"?"support":"question";
}
/** Add a question at the end of the current section, not the end of the
 * entire exam. Keep existing questions, alíneas and support in their order. */
export function questionInsertionIndex(blocks:readonly Bloco[],index:number):number{
 if(!blocks[index])return blocks.length;
 let next=index+1;
 while(next<blocks.length&&blocks[next].tipo!=="grupo")next++;
 return next;
}


/** A supporting passage follows its selected context, before the next
 * question, without splitting the existing parent/alínea sequence. */
export function supportInsertionIndex(blocks:readonly Bloco[],index:number):number{
 const block=blocks[index];if(!block)return blocks.length;
 if(block.tipo==="grupo"||block.tipo==="texto"){
  let next=index+1;
  while(next<blocks.length&&blocks[next].tipo==="texto")next++;
  return next;
 }
 const after=alineaInsertionIndex(blocks,index);
 if(after!==null)return after;
 return index+1;
}
