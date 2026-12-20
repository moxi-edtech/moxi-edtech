import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
// tsx registers the TS require hook; the web package uses CommonJS semantics.
const require = createRequire(import.meta.url);
const { provaHtml } = require("../../src/lib/provas/print.ts");
const base={titulo:"Prova",classe:"8.ª Classe",disciplina:"Física",ano_lectivo:"2026/2027",trimestre:1,duracao:90,serie:"A",conteudo:[
 {tipo:"grupo",texto:"I Grupo",linhas:0},{tipo:"discursiva",texto:"Define energia.",linhas:2},{tipo:"alinea",texto:"Justifica.",linhas:1},{tipo:"verdadeiro_falso",texto:"A Terra gira.",linhas:0},
 {tipo:"grupo",texto:"II Grupo",linhas:0},{tipo:"calculo",texto:"√9 = ",linhas:4}]};
test("A4 renderer numbers questions, resets groups, and supports handwriting space",()=>{
 const html=provaHtml(base,"Curtume");
 assert.match(html,/@page\{size:A4/);
 assert.match(html,/1\.<\/strong> Define energia\./);
 assert.match(html,/a\)<\/strong> Justifica\./);
 assert.match(html,/2\.<\/strong> A Terra gira\.<span class="vf"/);
 assert.match(html,/1\.<\/strong> √9/);
 assert.equal((html.match(/class="linha"/g)||[]).length,3);
 assert.match(html,/height:32mm/);
 assert.match(html,/Ano lectivo: 2026\/2027/);
});
test("all user values are escaped, draft preview contains no script or external resources",()=>{
 const evil='<img src=x onerror=alert(1)><script>alert(1)</script>';
 const html=provaHtml({...base,titulo:evil,disciplina:evil,conteudo:[{tipo:"texto",texto:evil,linhas:0}]},evil,{draft:true});
 assert.doesNotMatch(html,/<(?:script|img)\b/i);
 assert.match(html,/&lt;img/);
 assert.match(html,/RASCUNHO/);
 assert.doesNotMatch(html,/window\.print/);
});
test("approved print uses only a nonce-bound fixed script, preview line count is bounded",()=>{
 const html=provaHtml({...base,conteudo:[{tipo:"discursiva",texto:"Q",linhas:1e9}]}, "Curtume",{nonce:"nonce-1"});
 assert.equal((html.match(/class="linha"/g)||[]).length,20);
 assert.match(html,/<script nonce="nonce-1">/);
 assert.match(html,/window\.print/);
});

test("rich text and KaTeX MathML share the escaped A4 renderer",()=>{
 const formula="\\frac{2}{5}+\\sqrt{9}";
 const evil="<img src=x onerror=alert(1)>";
 const rich={version:1,segments:[{kind:"text",text:evil,marks:["bold","italic"]},{kind:"break"},{kind:"math",latex:formula}]};
 const html=provaHtml({...base,conteudo:[{tipo:"calculo",texto:evil+"\n"+formula,linhas:2,rich}]},"Curtume");
 assert.match(html,/<em><strong>&lt;img/);
 assert.match(html,/<math\b/);
 assert.match(html,/<mfrac>/);
 assert.match(html,/<msqrt>/);
 assert.doesNotMatch(html,/<img\b|<script\b|<a\b/);
});
test("untrusted commands never generate active markup",()=>{
 for(const latex of ["\\href{https://evil.test}{x}","\\includegraphics{evil}","\\htmlClass{x}{y}","\\def\\x{\\x}\\x","\\frac{1}"]){
  const rich={version:1,segments:[{kind:"math",latex}]};
  const html=provaHtml({...base,conteudo:[{tipo:"calculo",texto:latex,linhas:0,rich}]},"Curtume");
  assert.doesNotMatch(html,/<math\b|<img\b|<a\b|<script\b/);
 }
});

test("write contract retains required academic UUIDs while print uses snapshots",()=>{
 const {provaSchema,provaWriteSchema,mutationSchema}=require("../../src/lib/provas/schema.ts");
 const input={...base,ano_letivo_id:"20000000-0000-4000-8000-000000000001",curso_matriz_id:"70000000-0000-4000-8000-000000000001"};
 const parsed=provaWriteSchema.parse(input);
 assert.equal(parsed.ano_letivo_id,input.ano_letivo_id);
 assert.equal(parsed.curso_matriz_id,input.curso_matriz_id);
 assert.equal(mutationSchema.safeParse({acao:"criar",dados:parsed}).success,true);
 assert.equal(provaWriteSchema.safeParse(base).success,false);
 assert.equal(provaWriteSchema.safeParse({...input,curso_matriz_id:"invalid"}).success,false);
 assert.equal(provaSchema.safeParse(base).success,true);
});

test("shared physical layout reserves print margins and exact writing space",()=>{
 const {PROVA_PAPER,respostaLayout}=require("../../src/lib/provas/layout.ts");
 assert.equal(PROVA_PAPER.marginLeft,20);assert.equal(PROVA_PAPER.marginRight,20);
 assert.equal(PROVA_PAPER.marginTop,18);assert.equal(PROVA_PAPER.marginBottom,18);
 assert.equal(PROVA_PAPER.questionGap,6);assert.equal(PROVA_PAPER.answerGap,3);
 assert.equal(respostaLayout("discursiva",6).heightMm,48);
 assert.equal(respostaLayout("calculo",1).heightMm,24);
 assert.equal(respostaLayout("desenho",0).heightMm,0);
 assert.equal(respostaLayout("desenho",20).heightMm,160);
 assert.equal(respostaLayout("grupo",20).kind,"none");
 const html=provaHtml({...base,conteudo:[{tipo:"desenho",texto:"Desenhe.",linhas:0},{tipo:"calculo",texto:"Calcule.",linhas:6},{tipo:"discursiva",texto:"Explique.",linhas:3}]},"Curtume");
 assert.match(html,/@page\{size:A4;margin:18mm 20mm 18mm 20mm\}/);
 assert.match(html,/height:48mm/);
 assert.equal((html.match(/class="espaco"/g)||[]).length,1);
 assert.equal((html.match(/class="linha"/g)||[]).length,3);
 assert.match(html,/class="resposta resposta-inicio"/);
 assert.match(html,/class="student-line"/);
 assert.doesNotMatch(html,/_{20,}/);
});

test("nominal distribution uses one identical proof per recipient, escaping student fields",()=>{
 const student={matricula_id:"b0000000-0000-4000-8000-000000000001",turma_id:"80000000-0000-4000-8000-000000000001",turma:"ESG-8ª Classe-T-Z",letra:"A",curso:"Ensino Geral",turno:"M",sala:"12",nome:"Nome <img src=x>",numero_processo:"P-123",numero_chamada:1};
 const second={...student,nome:"Aluno B",numero_processo:"P-456",numero_chamada:2};
 const prova={...base,tipo_prova:"recurso"};
 const html=provaHtml(prova,"Curtume",{recipients:[student,second],nonce:"fixed"});
 assert.equal((html.match(/class="paper" data-layout="/g)||[]).length,2);
 assert.equal((html.match(/Define energia\./g)||[]).length,2);
 assert.equal((html.match(/Exame de Recurso de Física/g)||[]).length,2);
 assert.match(html,/Nome &lt;img src=x&gt;/);
 assert.doesNotMatch(html,/<img\b/);
 assert.match(html,/Sala da turma: 12/);
 assert.match(html,/Turno: Manhã/);
 assert.match(html,/N.º de processo: P-123/);
 assert.doesNotMatch(html,/I Trimestre/);
 assert.match(html,/\.paper\+\.paper\{break-before:page/);
 const anonymous=provaHtml(prova,"Curtume",{recipients:[student,second],includeName:false});
 assert.doesNotMatch(anonymous,/P-123|P-456|Aluno B|Nome &lt;img/);
 assert.equal((anonymous.match(/class="student-line"/g)||[]).length,2);
 assert.match(anonymous,/Turma A/);
 assert.match(html,/8\.ª Classe/);
 assert.match(html,/Curso: Ensino Geral/);
 assert.doesNotMatch(html,/ESG-8ª Classe-T-Z|Turma Z/);
});
test("distribution query rejects unbounded, duplicate or incompatible selections",()=>{
 const {parseDistribution}=require("../../src/lib/provas/distribution.ts");
 const id="30000000-0000-4000-8000-000000000001",turma="80000000-0000-4000-8000-000000000001";
 const q=new URLSearchParams({prova:id,versao:"4",modo:"imprimir",turmas:turma,offset:"0",limit:"20"});
 assert.equal(parseDistribution(q).success,true);
 q.set("limit","100");assert.equal(parseDistribution(q).success,false);
 q.set("limit","40");q.set("turmas",turma+","+turma);assert.equal(parseDistribution(q).success,false);
 q.set("turmas",turma);q.set("matricula",id);q.set("offset","40");assert.equal(parseDistribution(q).success,false);
 q.set("offset","0");q.set("versao","0");assert.equal(parseDistribution(q).success,false);
});

test("portal entry points share the server-authorized central and retain tenant routes", async()=>{
 const {readFile}=await import("node:fs/promises");
 const read=path=>readFile(new URL("../../src/"+path,import.meta.url),"utf8");
 const [secretaria,operacoes,professor,central,nav,quick,teacher,legacy]=await Promise.all([
  read("app/escola/[id]/(portal)/secretaria/(portal-secretaria)/provas/page.tsx"),
  read("app/escola/[id]/(portal)/operacoes/provas/page.tsx"),
  read("app/escola/[id]/professor/provas/page.tsx"),
  read("components/provas/ProvasPortalPage.tsx"),
  read("lib/sidebarNav.ts"),read("app/secretaria/(portal-secretaria)/Dashboard.tsx"),read("app/professor/page.tsx"),read("components/secretaria/SecretariaDocumentosWorkspace.tsx")
 ]);
 assert.match(secretaria,/ProvasPortalPage.*portal="secretaria"/s);
 assert.match(operacoes,/ProvasPortalPage.*portal="operacoes"/s);
 assert.match(professor,/provaAccess/);
 assert.match(professor,/teacherWizard/);
 assert.match(central,/!access\.ok\|\|\(!access\.author&&!access\.distribute&&!access\.reviewOnly\)/);
 assert.match(central,/const printOnly=!access\.admin&&!access\.author/);
 assert.match(nav,/operacoes\/provas/);
 assert.match(quick,/<ProvasModal/);
 assert.match(teacher,/professorHref\("\/professor\/provas"\)/);
 assert.match(legacy,/<ProvasModal/);
 assert.doesNotMatch(legacy,/<ProvasWorkspace/);
});

test("exam labels use class snapshot, structured letter, full course and normalized shift",()=>{
 const {formatClasseProva,turmaProvaLabels}=require("../../src/lib/provas/academicLabels.ts");
 assert.equal(formatClasseProva("8ª"),"8.ª Classe");
 assert.equal(formatClasseProva("9"),"9.ª Classe");
 assert.equal(formatClasseProva("Pré-Escolar"),"Pré-Escolar");
 assert.equal(formatClasseProva("Classe de Iniciação"),"Classe de Iniciação");
 assert.equal(turmaProvaLabels("8ª",{nome:"ESG-7ª Classe-T-Z",letra:"A",turno:"M"}).label,"8.ª Classe — Turma A (Manhã)");
 assert.equal(turmaProvaLabels("10ª",{nome:"TI-10ª Classe-M-B",turno:"T",curso:"Técnico de Informática"}).label,"Técnico de Informática — 10.ª Classe — Turma B (Tarde)");
 assert.equal(turmaProvaLabels("8ª",{nome:"8ª A",turno:"Manhã"}).turma,"Turma A");
 assert.equal(turmaProvaLabels("8ª",{nome:"Turma Horizonte",turno:"M"}).turma,"Turma Horizonte");
 assert.equal(turmaProvaLabels("Pré-Escolar",{nome:"PRE-Pré-Escolar-M-A",letra:"A",turno:"M"}).label,"Pré-Escolar — Turma A (Manhã)");
 assert.equal(turmaProvaLabels("8ª",{nome:"XYZ-123"}).turma,"Turma sem designação");
 assert.equal(turmaProvaLabels("8ª",{}).turma,"Turma sem designação");
});

test("institutional branding uses only the school storage path and a bounded image",async()=>{
 const {schoolLogoSource,safeLogoData,PROVA_FOOTER}=require("../../src/lib/provas/branding.ts");
 const {loadProvaLogo}=require("../../src/lib/provas/loadLogo.ts");
 const id="00000000-0000-4000-8000-000000000001",origin="https://project.supabase.co";
 const url=origin+"/storage/v1/object/public/school-branding/escolas/"+id+"/logo/123.png";
 const png="iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAIAAADmAupWAAAAT0lEQVR4nO3PQRHAIADAMMAIQpCE//9cbHddoqCd+57xJ+vrgLcZrjNcZ7jOcJ3hOsN1husM1xmuM1xnuM5wneE6w3WG6wzXGa4zXGe47gEClwEVK6MyPwAAAABJRU5ErkJggg==";
 let calls=0;
 const fetcher=async(input,options)=>{calls++;assert.equal(String(input),url);assert.equal(options.redirect,"manual");assert.equal(options.credentials,"omit");assert.equal(options.cache,"no-store");return new Response(Buffer.from(png,"base64"),{headers:{"content-type":"image/png"}});};
 const logo=await loadProvaLogo(url,id,fetcher,[origin]);
 assert.equal(logo,"data:image/png;base64,"+png);
 for(const invalid of [null,"https://evil.test/logo.png",url.replace(id,"00000000-0000-4000-8000-000000000002"),url+"?token=abc",url.replace(".png",".svg"),url.replace("https:","http:")]){
  assert.equal(schoolLogoSource(invalid,id,[origin]),null);
  assert.equal(await loadProvaLogo(invalid,id,fetcher,[origin]),null);
 }
 assert.equal(calls,1);
 // Workers-compatible redirect rejection. No second request may be issued.
 for(const status of [301,302,303,307,308]){
  let redirects=0;const reports=[];
  const redirected=await loadProvaLogo(url,id,async(input,options)=>{
   redirects++;assert.equal(String(input),url);assert.equal(options.redirect,"manual");
   return new Response(null,{status,headers:{location:"https://evil.test/logo.png"}});
  },[origin],reason=>reports.push(reason));
  assert.equal(redirected,null);assert.equal(redirects,1);assert.deepEqual(reports,["storage_redirect"]);
 }
 assert.equal(await loadProvaLogo(url,id,async()=>new Response(Buffer.from(png,"base64"),{headers:{"content-type":"application/octet-stream"}}),[origin]),logo);
 // Curtume regression: recognized raster with a stale/wrong raster Content-Type.
 for(const mime of ["image/jpeg","image/webp","image/jpg","image/x-png","binary/octet-stream",null]){
  const reports=[];
  assert.equal(await loadProvaLogo(url,id,async()=>new Response(Buffer.from(png,"base64"),{headers:mime?{"content-type":mime}:{}}),[origin],reason=>reports.push(reason)),logo);
  assert.deepEqual(reports,[]);
 }
 for(const mime of ["text/html","image/svg+xml","application/xml","application/javascript","text/plain"]){
  assert.equal(await loadProvaLogo(url,id,async()=>new Response(Buffer.from(png,"base64"),{headers:{"content-type":mime}}),[origin]),null);
 }
 assert.equal(await loadProvaLogo(url,id,async()=>new Response("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>",{headers:{"content-type":"image/png"}}),[origin]),null);
 assert.equal(await loadProvaLogo(url,id,async()=>new Response("fake",{headers:{"content-type":"image/png"}}),[origin]),null);
 assert.equal(await loadProvaLogo(url,id,async()=>new Response("large",{headers:{"content-type":"image/png","content-length":"3000000"}}),[origin]),null);
 assert.equal(await loadProvaLogo(url,id,async()=>{throw Error("network")},[origin]),null);
 assert.equal(safeLogoData("data:image/svg+xml;base64,PHN2Zz4="),null);
 assert.equal(safeLogoData("https://evil.test/track.png"),null);
 const student={matricula_id:"b0000000-0000-4000-8000-000000000001",turma_id:"80000000-0000-4000-8000-000000000001",turma:"Turma A",letra:"A",curso:"Ensino Geral",turno:"M",sala:"12",nome:"Aluno",numero_processo:"P-1",numero_chamada:1};
 const html=provaHtml(base,"Curtume",{logo,recipients:[student,{...student,nome:"Outro"}]});
 assert.equal(html.split(logo).length-1,1,"embed logo once regardless of batch size");
 assert.equal((html.match(/class="school-logo"/g)||[]).length,2);
 assert.ok(html.includes(PROVA_FOOTER));
 assert.match(html,/@bottom-left/);
 const fallback=provaHtml(base,"Curtume",{logo:"https://evil.test/track.png"});
 assert.doesNotMatch(fallback,/class="school-logo"|evil\.test/);
 assert.match(fallback,/<h1 class="school">Curtume/);
});

test("question templates are contextual without restricting formats or mutating defaults",()=>{
 const {questionTemplate,suggestedTypes,formatCotacao}=require("../../src/lib/provas/questionTemplates.ts");
 assert.equal(questionTemplate("discursiva").linhas,2);
 assert.equal(questionTemplate("calculo").linhas,6);
 const a=questionTemplate("escolha"), b=questionTemplate("escolha");a.alternativas[0]="Changed";assert.equal(b.alternativas[0],"");
 assert.equal(suggestedTypes("Matemática")[0],"calculo");
 assert.equal(suggestedTypes("Língua Portuguesa")[0],"discursiva");
 assert.ok(!suggestedTypes("Língua Portuguesa").includes("texto"));
 assert.equal(formatCotacao(0),"0");assert.equal(formatCotacao(2000),"20");assert.equal(formatCotacao(125),"1,25");
});
test("structured questions preserve legacy data, validate alternatives and print escaped labels and marks",()=>{
 const {blockSchema}=require("../../src/lib/provas/schema.ts");
 const q={tipo:"escolha",texto:"Qual?",linhas:0,alternativas:["Joule","<script>bad</script>"],cotacao_cent:125};
 assert.ok(blockSchema.safeParse(q).success);
 assert.ok(blockSchema.safeParse({tipo:"escolha",texto:"Qual?\\nA) Um",linhas:0}).success);
 for(const invalid of [{...q,alternativas:[""]},{...q,alternativas:[" ","OK"]},{...q,tipo:"calculo"},{...q,cotacao_cent:2001},{...q,cotacao_cent:1.5},{tipo:"grupo",texto:"G",linhas:0,cotacao_cent:1}])assert.equal(blockSchema.safeParse(invalid).success,false);
 const html=provaHtml({...base,conteudo:[q]},"Curtume");
 assert.match(html,/1,25 val\./);assert.match(html,/A\) <\/span>Joule/);assert.match(html,/&lt;script&gt;bad/);assert.doesNotMatch(html,/<script>/);
});

test("adaptive composition preserves physical answers and uses compact only when it saves estimated sheets",()=>{
 const {chooseComposicao,estimatedPages,COMPOSICAO,respostaLayout}=require("../../src/lib/provas/layout.ts");
 const short=[{tipo:"discursiva",texto:"Define energia.",linhas:2}];
 const dense=Array.from({length:7},()=>({...short[0]}));
 assert.equal(chooseComposicao(short,"automatica"),"normal");
 assert.equal(chooseComposicao(dense,"automatica"),"compacta");
 assert.ok(estimatedPages(dense,"compacta")<estimatedPages(dense,"normal"));
 assert.equal(chooseComposicao(short,"espacosa"),"espacosa");
 assert.equal(chooseComposicao(short,"compacta"),"compacta");
 assert.equal(chooseComposicao(short,undefined),"normal");
 assert.ok(COMPOSICAO.compacta.questionGap<COMPOSICAO.normal.questionGap);
 assert.equal(respostaLayout("discursiva",2).heightMm,16);
 const {provaSchema}=require("../../src/lib/provas/schema.ts");
 assert.equal(provaSchema.safeParse({...base,apresentacao:"invalid"}).success,false);
 for(const mode of ["automatica","compacta","espacosa"]){
  const html=provaHtml({...base,apresentacao:mode,conteudo:short},"Curtume");
  assert.equal((html.match(/class="linha"/g)||[]).length,2);
  assert.match(html,/\.linha\{height:8mm/);
  assert.match(html,/data-layout="(normal|compacta|espacosa)"/);
 }
});

test("institutional monochrome composition uses school identity, bold numbers, aligned marks and conditional option columns",()=>{
 const {alternativesInColumns}=require("../../src/lib/provas/layout.ts");
 const choices={tipo:"escolha",texto:"Qual?",linhas:0,cotacao_cent:200,alternativas:["Watt","Joule","Newton","Pascal"]};
 const html=provaHtml({...base,conteudo:[choices]},"Curtume");
 assert.match(html,/<div class="institution">/);
 assert.match(html,/Arial,"Liberation Sans",sans-serif/);
 assert.match(html,/<strong class="question-number">1\.<\/strong>/);
 assert.match(html,/\.cotacao\{float:right/);
 assert.match(html,/class="alternativas duas-colunas"/);
 assert.match(html,/@bottom-right\{content:"Página " counter\(page\) " de " counter\(pages\)/);
 assert.doesNotMatch(html,/#(?:1F6B3B|E3B23C)/i);
 assert.equal(alternativesInColumns(choices.alternativas),true);
 assert.equal(alternativesInColumns(["A","B"]),false);
 assert.equal(alternativesInColumns(["A","B","C","D".repeat(29)]),false);
 assert.equal(alternativesInColumns(["A","B","C","D\nE"]),false);
 const wide=provaHtml({...base,conteudo:[{...choices,alternativas:["A","B","C","D".repeat(29)]}]},"Curtume");
 assert.match(wide,/class="alternativas"/);
 assert.doesNotMatch(wide,/class="alternativas duas-colunas"/);
});

test("editable formula models produce only validated mathematical expressions",()=>{
 const {formulaModels,modelExpression,completeExpression}=require("../../src/lib/provas/formulaModels.ts");
 for(const model of formulaModels){
  const value=modelExpression(model.id,model.fields.map(f=>f.example));
  assert.equal(value,model.sample,model.id);
  assert.equal(completeExpression(value),true,model.id);
 }
 assert.equal(modelExpression("equacao",["2","-5","15"]),"2x-5=15");
 assert.equal(modelExpression("potencia",["-2","3"]),"(-2)^{3}");
 assert.equal(modelExpression("fracao",["3,5","2"]),"\\frac{3.5}{2}");
 assert.equal(modelExpression("fracao",["\\htmlClass{evil}","2"]),null);
 assert.equal(modelExpression("fracao",["","2"]),null);
 assert.equal(completeExpression("\\frac{}{5}"),false);
 assert.equal(completeExpression("\\placeholder{}+3"),false);
 assert.equal(completeExpression("2+3"),true);
});

test("mobile composition preserves math notation and rejects unsafe/incomplete components",()=>{
 const {composeExpression,modelExpression}=require("../../src/lib/provas/formulaModels.ts");
 const parts=[{id:1,operator:"+",model:"fracao",values:["7","5"]},{id:2,operator:"+",model:"potencia",values:["2","3"]}];
 assert.equal(composeExpression(parts),"\\frac{7}{5}+2^{3}");
 assert.equal(composeExpression([{id:1,operator:"+",existing:"\\sqrt{25}"},parts[1]]),"\\sqrt{25}+2^{3}");
 assert.equal(composeExpression([{...parts[0],values:["","5"]}]),null);
 assert.equal(composeExpression(Array.from({length:13},(_,i)=>({...parts[0],id:i}))),null);
 assert.equal(modelExpression("fracao_algebrica",["3","\\htmlClass","2","5"]),null);
 const html=provaHtml({...base,conteudo:[{tipo:"calculo",texto:composeExpression(parts),linhas:6,rich:{version:1,segments:[{kind:"math",latex:composeExpression(parts)}]}}]},"Curtume");
 assert.match(html,/<mfrac>/);
 assert.match(html,/<msup>/);
});

test("formula recovery is lossless for all model examples and canonical compositions",()=>{
 const {formulaModels,modelExpression,composeExpression}=require("../../src/lib/provas/formulaModels.ts");
 const {recoverFormulaParts,formulaValueSlots,updateFormulaValues}=require("../../src/lib/provas/formulaRecovery.ts");
 for(const model of formulaModels){
  const source=modelExpression(model.id,model.fields.map(f=>f.example));
  const parts=recoverFormulaParts(source);
  assert.ok(parts.every(p=>"model" in p),model.id);
  assert.equal(composeExpression(parts),source,model.id);
 }
 const source="\\frac{7}{5}+\\sqrt{25}-2^{3}";
 const recovered=recoverFormulaParts(source);
 assert.equal(recovered.length,3);
 assert.deepEqual(recovered.map(p=>p.model),["fracao","raiz","potencia"]);
 assert.equal(composeExpression(recovered),source);
 assert.equal(composeExpression(recovered.map((p,i)=>i===0?{...p,values:["8","5"]}:p)),"\\frac{8}{5}+\\sqrt{25}-2^{3}");
 const complex="\\frac{3x^{2}+7}{\\sqrt{16}}";
 assert.equal(composeExpression(recoverFormulaParts(complex)),complex);
 assert.deepEqual(formulaValueSlots(complex).map(s=>s.value),["3","2","7","16"]);
 assert.equal(updateFormulaValues(complex,["3","2","7","16"]),complex);
 assert.equal(updateFormulaValues(complex,["4","3","8","25"]),"\\frac{4x^{3}+8}{\\sqrt{25}}");
 assert.equal(updateFormulaValues("x^2+3",["12","4"]),"x^{12}+4");
 assert.equal(updateFormulaValues("x^ 2+3",["12","4"]),"x^ {12}+4");
 assert.equal(updateFormulaValues(complex,["3","2","7","\\htmlClass"]),null);
 assert.deepEqual(formulaValueSlots("\\frac12"),[]);
 assert.deepEqual(formulaValueSlots("\\text{2026}+2").map(s=>s.value),["2"]);
});

const {parseCotacao,cotacaoStatus}=require("../../src/lib/provas/cotacao.ts");
test("cotação decimal exacta e escalas académicas",()=>{
 assert.equal(parseCotacao("2,1"),210);assert.equal(parseCotacao("2.5"),250);assert.equal(parseCotacao("0,75"),75);assert.equal(parseCotacao("2,111"),undefined);
 const q=cent=>({tipo:"discursiva",texto:"Q",linhas:1,cotacao_cent:cent});
 assert.equal(cotacaoStatus([q(210),q(790),{tipo:"grupo",texto:"G",linhas:0}],1000).ready,true);
 assert.equal(cotacaoStatus([q(210),q(790)],2000).ready,false);
 assert.equal(cotacaoStatus([q(1100)],1000).ready,false);
 assert.equal(cotacaoStatus([q(1000),q(undefined)],1000).ready,false);
 assert.equal(cotacaoStatus([q(1000),q(0)],1000).ready,false);
 assert.equal(cotacaoStatus([q(1000)],null).ready,false);
 assert.equal(cotacaoStatus([q(undefined)],0).ready,true);
 assert.equal(cotacaoStatus([q(1)],0).ready,false);
});

test("standalone generic sheet has manual identification, blank writing lines and no synthetic assessment",()=>{
 const {folhaGenericaHtml}=require("../../src/lib/provas/print.ts");
 const html=folhaGenericaHtml("Escola <teste>",{nonce:"fixed-nonce"});
 assert.match(html,/Escola &lt;teste&gt;/);
 assert.match(html,/Folha de prova/);
 for(const label of ["Nome do aluno:","Disciplina:","Classe:","Turma:","Tipo de prova:","Data:","Classificação:"])assert.ok(html.includes(label));
 assert.equal((html.match(/class="linha"/g)||[]).length,18);
 assert.doesNotMatch(html,/class="questao|Duração: 1 min|Série A|RASCUNHO/);
 assert.match(html,/<script nonce="fixed-nonce">/);
});

test("standard proof titles are automatic; custom and legacy titles are preserved",()=>{
 const {provaDisplayTitle,provaSubtitle,tituloAoMudarTipo,tiposProva}=require("../../src/lib/provas/schema.ts");
 for(const [type,label] of Object.entries(tiposProva)){
  if(type==="outro")continue;
  const p={...base,tipo_prova:type,titulo:label};
  assert.equal(provaDisplayTitle(p),label+" de Física");
  assert.equal(provaSubtitle(p),null);
  assert.match(provaHtml(p,"Escola"),new RegExp('<h2 class="title">'+label+' de Física</h2>'));
  assert.doesNotMatch(provaHtml(p,"Escola"),/<p class="subtitle">/);
 }
 const legacy={...base,tipo_prova:"trimestral",titulo:"Avaliação de recuperação"};
 assert.equal(provaSubtitle(legacy),"Avaliação de recuperação");
 assert.equal(tituloAoMudarTipo(legacy,"recurso"),legacy.titulo);
 assert.match(provaHtml(legacy,"Escola"),/<p class="subtitle">Avaliação de recuperação<\/p>/);
 assert.equal(tituloAoMudarTipo({...legacy,titulo:"Prova Trimestral"},"recurso"),"Exame de Recurso");
 assert.equal(tituloAoMudarTipo(legacy,"outro"),"");
 const custom={...legacy,tipo_prova:"outro",titulo:"Avaliação especial"};
 assert.equal(provaDisplayTitle(custom),"Avaliação especial de Física");
 assert.equal(tituloAoMudarTipo(custom,"trimestral"),"Prova Trimestral");
 assert.equal(provaDisplayTitle({...base,tipo_prova:undefined}),"Prova — Física");
});

test("structure blocks do not consume question numbers or answer spaces",()=>{
 const {blockNumbering,questionTypes,structureTypes,questionTemplate,suggestedTypes}=require("../../src/lib/provas/questionTemplates.ts");
 const blocks=["grupo","texto","discursiva","alinea","texto","alinea","discursiva","grupo","texto","discursiva"].map((tipo,i)=>({...questionTemplate(tipo),texto:"Bloco "+i,linhas:0}));
 assert.deepEqual(blockNumbering(blocks).map(x=>x.prefix),[null,null,"1.","a)",null,"b)","2.",null,null,"1."]);
 assert.ok(structureTypes.every(x=>!questionTypes.includes(x)&&!suggestedTypes("Português").includes(x)));
 const html=provaHtml({...base,conteudo:blocks},"Escola");
 assert.deepEqual([...html.matchAll(/class="question-number">([^<]+)/g)].map(x=>x[1]),["1.","a)","b)","2.","1."]);
 assert.equal((html.match(/class="apoio"/g)||[]).length,3);
 assert.equal((html.match(/class="cotacao"/g)||[]).length,0);
});

test("modular arithmetic starters, editable operators, terminal equality and grouping round-trip",()=>{
 const {modelStarter,composeExpression}=require("../../src/lib/provas/formulaModels.ts");
 const {recoverEditableExpression}=require("../../src/lib/provas/formulaRecovery.ts");
 const seed=modelStarter("soma_fracoes",["2","3","1","4"]).map((p,id)=>({...p,id}));
 assert.equal(seed.length,2);
 assert.equal(composeExpression([seed[0],{...seed[1],operator:"-"}],true),"\\frac{2}{3}-\\frac{1}{4}=");
 for(const source of ["1+2-4-7=","\\frac{2}{3}+\\frac{1}{4}","\\frac{2}{3}\\times \\frac{5}{7}+\\frac{1}{2}=","(5+3)\\times 2-4="]){
  const recovered=recoverEditableExpression(source);
  assert.ok(recovered.parts.length>=2,source);
  assert.ok(recovered.parts.every(p=>!("existing" in p)),source);
  assert.equal(composeExpression(recovered.parts,recovered.ending),source);
 }
 assert.equal(composeExpression([{...seed[0],opens:1}]),null);
 assert.equal(composeExpression(seed.map((p,i)=>({...p,opens:i===0?1:0,closes:i===1?1:0})),true),"(\\frac{2}{3}+\\frac{1}{4})=");
});

test("groups derive roman headings, totals and membership without rewriting old titles",()=>{
 const {groupSummaries,groupHeading,questionTemplate,moveChangesGroup,groupTitleInput}=require("../../src/lib/provas/questionTemplates.ts");
 const g={tipo:"grupo",texto:"IV Grupo — Aritmética",linhas:0},h={tipo:"grupo",texto:"Grupo",linhas:0};
 const a={tipo:"discursiva",texto:"A",linhas:2,cotacao_cent:450},b={tipo:"alinea",texto:"B",linhas:1,cotacao_cent:350},c={tipo:"calculo",texto:"C",linhas:3,cotacao_cent:1200},support={tipo:"texto",texto:"Leia",linhas:0};
 const blocks=[g,support,a,b,h,c];
 const groups=groupSummaries(blocks);
 assert.deepEqual(groups.map(x=>[x.title,x.questions,x.total,x.assigned]),[["I Grupo — Aritmética",2,800,2],["II Grupo",1,1200,1]]);
 assert.equal(groupHeading(4,"II Grupo: Álgebra"),"IV Grupo — Álgebra");
 assert.equal(groupTitleInput("Aritmética "),"Aritmética ");
 assert.equal(questionTemplate("grupo").texto,"Grupo");
 assert.equal(moveChangesGroup(blocks,2,3),false);
 assert.equal(moveChangesGroup(blocks,2,5),true);
 assert.equal(moveChangesGroup(blocks,4,1),true);
 assert.equal(groupSummaries([g,h,c])[0].questions,0);
 const html=provaHtml({...base,conteudo:blocks},"Escola");
 assert.match(html,/I Grupo — Aritmética<span class="group-total"> · 8 val\./);
 assert.match(html,/II Grupo<span class="group-total"> · 12 val\./);
 assert.doesNotMatch(html,/IV Grupo — Aritmética/);
 assert.doesNotMatch(provaHtml({...base,conteudo:[g,{...a,cotacao_cent:undefined}]},"Escola"),/<span class="group-total">/);
});

test("recursive editor round-trips every model and supports nested arithmetic",()=>{
 const {formulaModels,modelExpression}=require("../../src/lib/provas/formulaModels.ts");
 const {parseMath,modelMathTree,serializeMath,validMathExpression,mathAt,replaceMathAt,tokenNode,mathTreeValid}=require("../../src/lib/provas/formulaAst.ts");
 for(const model of formulaModels){
  const source=modelExpression(model.id,model.fields.map(f=>f.example)),tree=modelMathTree(model.id);
  assert.ok(tree,model.id);
  assert.equal(serializeMath(tree),source,model.id);
  assert.equal(validMathExpression(tree),source,model.id);
 }
 const sources=["\\frac{2x+5}{3x-1}","(2x+3)^{x-1}","\\sqrt{3x^{2}+5x-7}","3x^{3}-2x^{2}+5x-7=0","\\sin(2x+30^{\\circ})-\\cos(x)=0","\\int_{0}^{5}(3x^{2}+2x-1)\\,dx","\\frac{2}{3}\\times \\frac{5}{7}-\\frac{1}{4}=","1+2-4-7="];
 for(const source of sources){const tree=parseMath(source);assert.ok(tree,source);assert.equal(serializeMath(tree),source);assert.equal(validMathExpression(tree),source);}
 const fraction=parseMath("\\frac{2}{3}");
 const numerator=[{index:0,slot:"numerator"}];
 const next=replaceMathAt(fraction,numerator,[...mathAt(fraction,numerator),tokenNode("x"),tokenNode("+"),tokenNode("5")]);
 assert.equal(validMathExpression(next),"\\frac{2x+5}{3}");
 assert.equal(serializeMath(fraction),"\\frac{2}{3}","original immutable");
 const replaced=replaceMathAt(next,[{index:0,slot:"denominator"}],parseMath("\\sqrt{x+1}"));
 assert.equal(validMathExpression(replaced),"\\frac{2x+5}{\\sqrt{x+1}}");
 assert.equal(validMathExpression(replaceMathAt(fraction,numerator,[])),null);
 assert.equal(parseMath("\\text{2026}+1"),null);
 assert.equal(parseMath("\\htmlClass{bad}{x}"),null);
 assert.equal(validMathExpression([tokenNode("x"),tokenNode("+")]),null);
 assert.equal(validMathExpression([tokenNode("x"),tokenNode("=")]),"x=");
 assert.equal(validMathExpression([tokenNode("\\sin"),tokenNode("x")]),"\\sin x");
 let deep=[tokenNode("x")];for(let i=0;i<9;i++)deep=[{kind:"root",body:deep}];
 assert.equal(mathTreeValid(deep),false);
 assert.equal(mathTreeValid(Array.from({length:161},()=>tokenNode("x"))),false);
 assert.equal(mathTreeValid([tokenNode("1".repeat(301))]),false);
});

test("bounded matrix, determinant and system validation and cell editing",()=>{
 const {safeLatex}=require("../../src/lib/provas/rich.ts");
 const {parseMath,serializeMath,validMathExpression,replaceMathAt,mathSlots}=require("../../src/lib/provas/formulaAst.ts");
 const good=["\\begin{cases}2x+y=10\\\\x-y=2\\end{cases}","\\begin{pmatrix}2&3\\\\4&5\\end{pmatrix}","\\begin{vmatrix}\\frac{1}{2}&x\\\\3&4\\end{vmatrix}","\\begin{pmatrix}1&2&3\\\\4&5&6\\end{pmatrix}"];
 for(const latex of good){assert.ok(safeLatex(latex),latex);const tree=parseMath(latex);assert.ok(tree,latex);assert.equal(serializeMath(tree),latex);assert.equal(validMathExpression(tree),latex);}
 const invalid=["\\begin{array}1&2\\end{array}","\\begin{pmatrix}1&2\\\\3\\end{pmatrix}","\\begin{vmatrix}1&2&3\\\\4&5&6\\end{vmatrix}","\\begin{cases}x=1\\end{cases}","\\begin{pmatrix}1&\\htmlClass{a}{x}\\\\3&4\\end{pmatrix}","\\begin{pmatrix}1&2\\\\3&4\\end{vmatrix}","x&y","\\begin{pmatrix}1&2\\\\3&\\begin{pmatrix}4\\end{pmatrix}\\end{pmatrix}","\\begin{pmatrix}1&&2\\\\3&4&5\\end{pmatrix}","\\begin{pmatrix}1&2&3&4&5\\end{pmatrix}"];
 for(const latex of invalid)assert.equal(safeLatex(latex),false,latex);
 const tree=parseMath(good[1]);assert.equal(mathSlots(tree[0]).length,4);
 const next=replaceMathAt(tree,[{index:0,slot:"cell:1:0"}],parseMath("\\frac{x+1}{2}"));
 assert.equal(validMathExpression(next),"\\begin{pmatrix}2&3\\\\\\frac{x+1}{2}&5\\end{pmatrix}");
 assert.equal(serializeMath(tree),good[1]);
 assert.equal(validMathExpression(replaceMathAt(tree,[{index:0,slot:"cell:0:0"}],[])),null);
 const proof=provaHtml({...base,conteudo:good.map(latex=>({tipo:"calculo",texto:latex,linhas:2,rich:{version:1,segments:[{kind:"math",latex}]}}))},"Escola");
 assert.equal((proof.match(/<mtable/g)||[]).length,4);
});

test("illustrated qualitative questions retain existing scoring, reject external sources and deduplicate print figures",()=>{
 const {provaSchema}=require("../../src/lib/provas/schema.ts");
 const {cotacaoStatus}=require("../../src/lib/provas/cotacao.ts");
 const {figureDimensions,safeProvaFigure}=require("../../src/lib/provas/figures.ts");
 const src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAIAAADmAupWAAAAT0lEQVR4nO3PQRHAIADAMMAIQpCE//9cbHddoqCd+57xJ+vrgLcZrjNcZ7jOcJ3hOsN1husM1xmuM1xnuM5wneE6w3WG6wzXGa4zXGe47gEClwEVK6MyPwAAAABJRU5ErkJggg==";
 const figure={src,alt:'Figura <script>alert(1)</script>'};
 const block={tipo:"desenho",texto:"Observe e pinte.",linhas:0,figuras:[figure,figure]};
 assert.deepEqual(figureDimensions(src),{width:80,height:40});
 assert.equal(safeProvaFigure(figure)?.alt,figure.alt);
 assert.equal(provaSchema.safeParse({...base,conteudo:[block]}).success,true);
 assert.equal(cotacaoStatus([block],0).ready,true);
 assert.equal(cotacaoStatus([{...block,cotacao_cent:100}],0).ready,false);
 for(const bad of ["https://evil.test/x.png","data:image/svg+xml;base64,PHN2Zz4=","data:image/png;base64,AAAA",src+"!"]){
  const badBlock={...block,figuras:[{src:bad,alt:"Figura"}]};
  assert.equal(provaSchema.safeParse({...base,conteudo:[badBlock]}).success,false);
  assert.doesNotMatch(provaHtml({...base,conteudo:[badBlock]},"Escola"),/class="question-figure"/);
 }
 assert.equal(provaSchema.safeParse({...base,conteudo:[{...block,tipo:"grupo"}]}).success,false);
 assert.equal(provaSchema.safeParse({...base,conteudo:[{...block,figuras:Array(7).fill(figure)}]}).success,false);
 assert.equal(provaSchema.safeParse({...base,conteudo:Array(13).fill(block)}).success,false);
 const recipient={nome:"Estudante",turma:"A",numero_chamada:null};
 const html=provaHtml({...base,conteudo:[block]},"Escola",{recipients:[recipient,recipient]});
 assert.equal(html.split(src).length-1,1,"only one encoded asset in the nominal document");
 assert.equal((html.match(/class="question-figure"/g)||[]).length,4);
 assert.match(html,/Figura &lt;script&gt;/);
 assert.doesNotMatch(html,/<script\b/);
 assert.doesNotMatch(html,/class="cotacao"/);
});


test("school-local schedule and raster logo in single proof",()=>{
 const logo="data:image/png;base64,AAAA";
 const html=provaHtml({...base,data_realizacao:"2026-12-07",hora_inicio:"08:30:00"},"Curtume",{logo,draft:true});
 assert.match(html,/<img class="school-logo"/);
 assert.match(html,/07\/12\/2026/);
 assert.match(html,/Hora: 08:30/);
 assert.match(html,/RASCUNHO/);
});


test("nominal print applies class-specific dates and labels historical copies",()=>{
 const one={matricula_id:"1",turma_id:"A",turma:"8ª A",letra:"A",curso:"Geral",turno:"M",sala:null,nome:"Aluno A",numero_processo:null,numero_chamada:null};
 const two={...one,matricula_id:"2",turma_id:"B",nome:"Aluno B"};
 const html=provaHtml({...base,data_realizacao:"2026-12-07",hora_inicio:"08:00"},"Curtume",{recipients:[one,two],schedules:{A:{data:"2026-12-08",inicio:"10:30:00"}}});
 assert.match(html,/08\/12\/2026/);assert.match(html,/Hora: 10:30/);assert.match(html,/07\/12\/2026/);assert.match(html,/Hora: 08:00/);
 assert.match(provaHtml(base,"Curtume",{historical:true}),/REIMPRESSÃO HISTÓRICA/);
});


test("explicit answer format overrides question type without changing legacy layouts",()=>{
 const {respostaLayout}=require("../../src/lib/provas/layout.ts");
 const {blockSchema}=require("../../src/lib/provas/schema.ts");
 assert.equal(respostaLayout("calculo",6).kind,"box");
 assert.equal(respostaLayout("discursiva",6).kind,"lines");
 assert.deepEqual(respostaLayout("alinea",6,"retangulo"),{kind:"box",count:6,heightMm:48});
 assert.deepEqual(respostaLayout("calculo",3,"linhas"),{kind:"lines",count:3,heightMm:24});
 assert.equal(respostaLayout("escolha",0,"nenhum").kind,"none");
 const item={tipo:"alinea",texto:"Mostra os cálculos.",linhas:6,resposta_formato:"retangulo"};
 assert.ok(blockSchema.safeParse(item).success);
 for(const patch of [{resposta_formato:"other"},{linhas:0},{linhas:2},{resposta_formato:"nenhum"},{tipo:"grupo"}])assert.equal(blockSchema.safeParse({...item,...patch}).success,false);
 assert.match(provaHtml({...base,conteudo:[item]},"Curtume"),/class="espaco" style="height:48mm"/);
 assert.equal((provaHtml({...base,conteudo:[{...item,tipo:"calculo",linhas:3,resposta_formato:"linhas"}]},"Curtume").match(/class="linha"/g)||[]).length,3);
 assert.doesNotMatch(provaHtml({...base,conteudo:[{...item,linhas:0,resposta_formato:"nenhum"}]},"Curtume"),/class="espaco"|class="linha"/);
});


test("assessment calendar separates class schedules, escapes names and excludes unpublished rows",()=>{
 const {assessmentCalendarHtml}=require("../../src/lib/academico/assessment-calendar-print.ts");
 const base={turmaId:"a",turma:"7A <script>",disciplina:"Matemática",tipo:"Prova trimestral",data:"2026-12-07",inicio:"08:00",fim:"09:30",estado:"publicado"};
 const input={school:"Curtume & Escola",year:"2026/2027",term:1,nonce:"nonce",rows:[base,{...base,turmaId:"b",turma:"7B",inicio:"14:00",fim:"15:30"},{...base,disciplina:"RASCUNHO_TEST",estado:"rascunho"},{...base,disciplina:"CANCELADO_TEST",estado:"cancelado"}]};
 const html=assessmentCalendarHtml(input);
 assert.match(html,/@page\{size:A4/);assert.match(html,/7A &lt;script&gt;/);assert.match(html,/Curtume &amp; Escola/);assert.match(html,/08:00 – 09:30/);assert.match(html,/14:00 – 15:30/);assert.equal((html.match(/<section>/g)||[]).length,2);assert.doesNotMatch(html,/RASCUNHO_TEST|CANCELADO_TEST/);
 const draft=assessmentCalendarHtml({...input,conference:true});assert.match(draft,/DOCUMENTO DE CONFERÊNCIA/);assert.match(draft,/RASCUNHO_TEST/);assert.doesNotMatch(draft,/CANCELADO_TEST/);
});


test("signed operands preserve unary minus, subtraction and power precedence",()=>{
 const {parseMath,serializeMath,editableValueNode,validMathToken,validMathExpression}=require("../../src/lib/provas/formulaAst.ts");
 for(const source of ["-3","2-3","2+(-3)","-3^{2}","(-3)^{2}","x^{-2}","\\frac{-7}{-5}","\\begin{pmatrix}-1&2\\\\3&-4\\end{pmatrix}"]){
  const tree=parseMath(source);assert.ok(tree,source);assert.equal(serializeMath(tree),source);assert.equal(validMathExpression(tree),source);
 }
 assert.equal(parseMath("-3")[0].value,"-3");
 assert.equal(parseMath("2-3")[1].value,"-");
 assert.equal(validMathToken("-3.5"),true);
 assert.equal(validMathToken("-"),false);
 const power=parseMath("3^{2}");
 assert.equal(serializeMath([editableValueNode("-3",[],power.slice(1),power[0]),...power.slice(1)]),"(-3)^{2}");
 const sum=parseMath("2+3");
 assert.equal(serializeMath([...sum.slice(0,2),editableValueNode("-3",sum.slice(0,2),[],sum[2])]),"2+(-3)");
 const negative=parseMath("-3^{2}");
 assert.equal(serializeMath([editableValueNode("-4",[],negative.slice(1),negative[0]),...negative.slice(1)]),"-4^{2}");
});
test("grouping contiguous siblings preserves scripts and rejects unsafe ungrouping",()=>{
 const {parseMath,serializeMath,groupMathRange,ungroupMathRange}=require("../../src/lib/provas/formulaAst.ts");
 const t=parseMath("2+3+4");
 const grouped=groupMathRange(t,2,4);assert.ok(grouped);
 assert.equal(serializeMath(grouped),"2+(3+4)");
 assert.equal(serializeMath(ungroupMathRange(grouped,2)),"2+3+4");
 assert.equal(groupMathRange(t,1,2),null);
 const power=parseMath("2^{3}+4");
 assert.equal(groupMathRange(power,0,0),null);
 assert.equal(groupMathRange(power,1,2),null);
 assert.equal(serializeMath(groupMathRange(power,0,1)),"(2^{3})+4");
 assert.equal(ungroupMathRange(parseMath("(2+3)^{2}"),0),null);
 assert.equal(ungroupMathRange(parseMath("2(3+4)"),1),null);
 assert.equal(ungroupMathRange(parseMath("{2}"),0),null);
});
test("imported formulas retain unsupported notation and numeric slot boundaries",()=>{
 const {parseMath,serializeMath}=require("../../src/lib/provas/formulaAst.ts");
 const {formulaValueSlots,updateFormulaValues}=require("../../src/lib/provas/formulaRecovery.ts");
 const source="\\left(2+\\frac{3}{4}\\right)";
 assert.equal(serializeMath(parseMath(source)),source);
 assert.equal(parseMath("\\left|2+\\frac{3}{4}\\right|"),null);
 const slots=formulaValueSlots(source);assert.deepEqual(slots.map(s=>s.value),["2","3","4"]);
 assert.equal(updateFormulaValues(source,slots.map(s=>s.value)),source);
 assert.equal(updateFormulaValues(source,["7","3","4"]),"\\left(7+\\frac{3}{4}\\right)");
 assert.equal(updateFormulaValues(source,["","3","4"]),null);
 assert.equal(updateFormulaValues(source,["\\htmlClass{x}{2}","3","4"]),null);
 const recognized="\\frac{-7}{5}+x^{-2}";
 assert.equal(serializeMath(parseMath(recognized)),recognized);
});


test("visual composition attaches scripts to whole operands and inserts outside them",()=>{
 const {parseMath,serializeMath,attachMathScript,mathInsertionIndex,editableValueNode,validMathExpression}=require("../../src/lib/provas/formulaAst.ts");
 const t=parseMath("12+3");
 const powered=attachMathScript(t,0,"^");assert.ok(powered);
 assert.equal(validMathExpression(powered.nodes),"{12}^{2}+3");
 assert.equal(powered.index,1);
 assert.equal(attachMathScript(powered.nodes,0,"^"),null);
 assert.equal(attachMathScript(t,1,"^"),null);
 const indexed=attachMathScript(powered.nodes,0,"_");assert.ok(indexed);
 assert.equal(validMathExpression(indexed.nodes),"{12}^{2}_{1}+3");
 assert.equal(mathInsertionIndex(indexed.nodes,0,"after"),3);
 assert.equal(mathInsertionIndex(indexed.nodes,2,"before"),0);
 assert.equal(mathInsertionIndex(indexed.nodes,1,"after"),3);
 assert.equal(mathInsertionIndex(indexed.nodes,1,"replace"),1);
 assert.equal(mathInsertionIndex([],null,"end"),0);
 assert.equal(serializeMath(attachMathScript(parseMath("-3"),0,"^").nodes),"(-3)^{2}");
 const power=parseMath("x^{2}");
 assert.equal(serializeMath([editableValueNode("12",[],power.slice(1),power[0]),...power.slice(1)]),"{12}^{2}");
 assert.equal(serializeMath(t),"12+3");
});


test("visual imports round-trip scalable delimiters and mathematical accents without normalization",()=>{
 const {parseMath,serializeMath,validMathExpression,replaceMathAt,tokenNode}=require("../../src/lib/provas/formulaAst.ts");
 for(const source of ["\\left(2+\\frac{3}{4}\\right)","\\left[\\left(2+3\\right)^{2}\\right]","\\vec{x}+\\overline{AB}","\\hat{x}+\\bar{2}","\\mathbf{x}+\\mathrm{A}+\\mathit{y}","\\underline{7}","\\frac{\\left(2+3\\right)}{5}"]){
  const tree=parseMath(source);assert.ok(tree,source);assert.equal(serializeMath(tree),source);assert.equal(validMathExpression(tree),source);
 }
 const source="\\left(2+\\frac{3}{4}\\right)";
 assert.equal(serializeMath(replaceMathAt(parseMath(source),[{index:0,slot:"body"}],[tokenNode("8")])), "\\left(8\\right)");
 assert.equal(parseMath("\\left(2\\right]"),null);
 assert.equal(parseMath("\\htmlClass{x}{2}"),null);
 assert.equal(parseMath("\\text{A}+2"),null);
});

test("matrix navigation is row-major and retains nested values and boundaries",()=>{
 const {parseMath,adjacentMathCell,serializeMath}=require("../../src/lib/provas/formulaAst.ts");
 const source="\\begin{pmatrix}1&2\\\\\\frac{3}{4}&-5\\end{pmatrix}",tree=parseMath(source);
 assert.ok(tree);
 const first=[{index:0,slot:"cell:0:0"}],second=[{index:0,slot:"cell:0:1"}],third=[{index:0,slot:"cell:1:0"},{index:0,slot:"numerator"}],last=[{index:0,slot:"cell:1:1"}];
 assert.equal(adjacentMathCell(tree,first,-1),null);
 assert.deepEqual(adjacentMathCell(tree,first,1),{path:second,index:0,value:"2"});
 assert.deepEqual(adjacentMathCell(tree,second,1),{path:third,index:0,value:"3"});
 assert.deepEqual(adjacentMathCell(tree,third,1),{path:last,index:0,value:"-5"});
 assert.deepEqual(adjacentMathCell(tree,last,-1),{path:third,index:0,value:"3"});
 assert.equal(adjacentMathCell(tree,last,1),null);
 assert.equal(serializeMath(tree),source);
 assert.equal(adjacentMathCell(tree,[],1),null);
});


test("all catalog models can be added instantly and repeatedly to a visual expression",()=>{
 const {formulaModels,modelExpression}=require("../../src/lib/provas/formulaModels.ts");
 const {parseMath,appendMathModel,serializeMath,validMathExpression,modelMathTree,replaceMathAt,mathTreeValid}=require("../../src/lib/provas/formulaAst.ts");
 const seed=parseMath("2");
 for(const model of formulaModels){
  const expected=modelExpression(model.id,model.fields.map(f=>f.example));
  const first=appendMathModel([],model.id);
  assert.ok(first,model.id);assert.equal(first.index,0);assert.equal(serializeMath(first.nodes),expected);
  const joined=appendMathModel(seed,model.id);
  assert.ok(joined,model.id);assert.equal(joined.index,2);
  assert.equal(validMathExpression(joined.nodes),"2+"+expected,model.id);
  assert.equal(serializeMath(seed),"2","existing expression is immutable");
  const repeat=appendMathModel(first.nodes,model.id);
  assert.ok(repeat,model.id);assert.equal(validMathExpression(repeat.nodes),expected+"+"+expected,model.id);
 }
 assert.equal(serializeMath(appendMathModel(parseMath("2+"),"fracao").nodes),"2+\\frac{3}{4}");
 assert.equal(serializeMath(appendMathModel(parseMath("2="),"numero").nodes),"2=3");
 assert.equal(serializeMath(appendMathModel(seed,"raiz","\\times").nodes),"2\\times\\sqrt{25}");
 const base=parseMath("\\frac{2}{5}");
 const nested=appendMathModel(seed,"raiz");
 assert.equal(validMathExpression(replaceMathAt(base,[{index:0,slot:"numerator"}],nested.nodes)),"\\frac{2+\\sqrt{25}}{5}");
 const matrix=modelMathTree("matriz");
 const nestedGrid=replaceMathAt(matrix,[{index:0,slot:"cell:0:0"}],matrix);
 assert.equal(mathTreeValid(nestedGrid,true),false,"nested grids must remain blocked");
 assert.equal(appendMathModel(parseMath("1".repeat(299)),"fracao"),null,"character limit remains enforced");
});


test("direct removal preserves base-script ownership, transparent braces and numeric boundaries",()=>{
 const {parseMath,removeMathElement,serializeMath,validMathExpression,mathAt}=require("../../src/lib/provas/formulaAst.ts");
 const remove=(source,path,index)=>{const tree=parseMath(source);assert.ok(tree,source);const result=removeMathElement(tree,path,index);assert.ok(result,source);assert.equal(serializeMath(tree),source,"removal must be immutable");return result;};
 assert.equal(serializeMath(remove("x_{1}^{2}+3",[],0).nodes),"+3");
 assert.equal(serializeMath(remove("x ^{2}+3",[],0).nodes),"+3");
 assert.equal(serializeMath(remove("x_{1}^{2}+3",[],2).nodes),"x_{1}+3");
 const grouped=remove("{12}^{3}",[{index:0,slot:"body"}],0);
 assert.deepEqual(grouped.path,[]);assert.deepEqual(grouped.nodes,[]);
 const empty=remove("\\frac{3}{4}",[{index:0,slot:"numerator"}],0);
 assert.deepEqual(mathAt(empty.nodes,empty.path),[]);
 assert.equal(validMathExpression(empty.nodes),null,"empty required slots must not be saved");
 const tree=parseMath("2+3");
 assert.equal(removeMathElement(tree,[],1),null,"removing an operator cannot silently concatenate numbers");
 assert.equal(serializeMath(tree),"2+3");
 assert.equal(removeMathElement(tree,[],99),null);
 assert.equal(removeMathElement(tree,[{index:10,slot:"body"}],0),null);
});


test("catalog preferences are bounded, valid and contain only model identifiers",()=>{
 const {sanitizeFormulaCatalogPreference,readFormulaCatalogPreference,rememberFormulaCatalogPreference}=require("../../src/lib/provas/formulaModels.ts");
 assert.deepEqual(sanitizeFormulaCatalogPreference(null),{category:"Aritmética",recent:[]});
 assert.deepEqual(sanitizeFormulaCatalogPreference({category:"invalid",recent:["matriz","matriz","invalid","fracao","raiz","potencia","integral"],formula:"private"}),{category:"Aritmética",recent:["matriz","fracao","raiz","potencia"]});
 assert.deepEqual(sanitizeFormulaCatalogPreference({category:"Álgebra linear",recent:7}),{category:"Álgebra linear",recent:[]});
 assert.doesNotThrow(()=>readFormulaCatalogPreference());
 assert.doesNotThrow(()=>rememberFormulaCatalogPreference("Análise","integral"));
});

test("Greek variable glyphs normalize to the existing safe commands without broadening command access",()=>{
 const {editableGreekVariables,normalizeEditableMathValue,mathEditableDisplay,editableMathToken,validMathToken,parseMath,serializeMath,validMathExpression,editableValueNode}=require("../../src/lib/provas/formulaAst.ts");
 for(const [glyph,command] of editableGreekVariables){
  assert.equal(normalizeEditableMathValue(glyph),command);
  assert.equal(mathEditableDisplay(command),glyph);
  assert.equal(editableMathToken(command),true);
  assert.equal(validMathToken(command),true);
  assert.equal(serializeMath(parseMath(command)),command);
  assert.equal(validMathExpression([editableValueNode(command,[],[])]),command);
 }
 assert.equal(normalizeEditableMathValue("1,25"),"1.25");
 for(const raw of ["\\href","\\htmlClass","\\frac","\\theta x","αβ"])assert.equal(validMathToken(normalizeEditableMathValue(raw)),false);
});


test("all nine mobile authoring profiles expose only the contextual primary tools",()=>{
 const {TIPOS}=require("../../src/lib/provas/schema.ts");
 const {authoringProfiles,questionTemplate,showAnswerSettings,isQuestion}=require("../../src/lib/provas/questionTemplates.ts");
 const {respostaLayout}=require("../../src/lib/provas/layout.ts");
 assert.deepEqual(Object.keys(authoringProfiles).sort(),[...TIPOS].sort());
 for(const tipo of TIPOS){
  const profile=authoringProfiles[tipo],block=questionTemplate(tipo);
  assert.equal(profile.score,isQuestion(tipo),tipo);
  assert.equal(profile.alternatives,tipo==="escolha",tipo);
  assert.equal(profile.blank,tipo==="lacunas",tipo);
  assert.equal(profile.image,tipo!=="grupo",tipo);
  assert.equal(showAnswerSettings(block),["discursiva","calculo","alinea","desenho"].includes(tipo),tipo);
 }
 assert.equal(authoringProfiles.calculo.formula,"primary");
 assert.equal(authoringProfiles.lacunas.formula,"more");
 assert.equal(authoringProfiles.grupo.formula,"hidden");
 assert.equal(authoringProfiles.verdadeiro_falso.canvas,"compact");
 assert.equal(respostaLayout("desenho",questionTemplate("desenho").linhas).kind,"box");
 for(const tipo of ["escolha","verdadeiro_falso","lacunas"]){
  const block=questionTemplate(tipo);
  assert.equal(showAnswerSettings(block,true),true);
  assert.equal(showAnswerSettings({...block,linhas:3,resposta_formato:"linhas"}),true,"legacy answer stays reachable");
  assert.equal(showAnswerSettings({...block,linhas:0,resposta_formato:"nenhum"}),false);
 }
 assert.equal(showAnswerSettings(questionTemplate("texto"),true),false);
 assert.equal(showAnswerSettings(questionTemplate("grupo"),true),false);
});

test("contextual subquestion insertion preserves parent, group and supporting text",()=>{
 const {questionTemplate,alineaParentIndex,alineaInsertionIndex,blockNumbering}=require("../../src/lib/provas/questionTemplates.ts");
 const blocks=["grupo","alinea","discursiva","alinea","texto","alinea","texto","calculo","grupo","alinea"].map(questionTemplate);
 assert.equal(alineaParentIndex(blocks,1),null);
 assert.equal(alineaParentIndex(blocks,3),2);
 assert.equal(alineaParentIndex(blocks,5),2);
 assert.equal(alineaParentIndex(blocks,9),null);
 assert.equal(alineaInsertionIndex(blocks,1),null);
 assert.equal(alineaInsertionIndex(blocks,0),null);
 assert.equal(alineaInsertionIndex(blocks,2),6);
 assert.equal(alineaInsertionIndex(blocks,3),6);
 assert.equal(alineaInsertionIndex(blocks,7),8);
 const inserted=[...blocks];inserted.splice(6,0,questionTemplate("alinea"));
 assert.equal(blockNumbering(inserted)[6].short,"c)");
 assert.equal(inserted[7].tipo,"texto");
 assert.equal(alineaParentIndex(inserted,6),2);
});


test("block-first screens and section-local insertions preserve ordered document ownership",()=>{
 const {TIPOS}=require("../../src/lib/provas/schema.ts");
 const {blockEditorKind,questionTemplate,questionInsertionIndex,supportInsertionIndex,groupSummaries,groupOwners}=require("../../src/lib/provas/questionTemplates.ts");
 for(const tipo of TIPOS)assert.equal(blockEditorKind(tipo),tipo==="grupo"?"group":tipo==="texto"?"support":"question");
 const blocks=["grupo","texto","discursiva","alinea","texto","calculo","grupo","texto","desenho"].map(questionTemplate);
 for(const index of [0,1,2,3,4,5])assert.equal(questionInsertionIndex(blocks,index),6);
 for(const index of [6,7,8])assert.equal(questionInsertionIndex(blocks,index),9);
 assert.equal(questionInsertionIndex([],0),0);
 assert.equal(supportInsertionIndex(blocks,0),2);
 assert.equal(supportInsertionIndex(blocks,1),2);
 assert.equal(supportInsertionIndex(blocks,2),4);
 assert.equal(supportInsertionIndex(blocks,3),4);
 assert.equal(supportInsertionIndex(blocks,6),8);
 const added=questionTemplate("discursiva"),support=questionTemplate("texto");
 const next=[...blocks];next.splice(questionInsertionIndex(next,0),0,added);
 next.splice(supportInsertionIndex(next,0),0,support);
 const oldOwners=groupOwners(blocks),newOwners=groupOwners(next);
 for(const [block,owner] of oldOwners)assert.equal(newOwners.get(block),owner);
 assert.equal(newOwners.get(added),blocks[0]);assert.equal(newOwners.get(support),blocks[0]);
 assert.equal(groupSummaries(next)[0].questions,4);assert.equal(groupSummaries(next)[1].questions,1);
});


test("figure mutations work across all eight eligible block types and preserve content, order and capacity",()=>{
 const {TIPOS,blockSchema}=require("../../src/lib/provas/schema.ts");
 const {mutateBlockFigure,figureCount,FIGURE_MAX_PER_BLOCK,FIGURE_MAX_PER_EXAM}=require("../../src/lib/provas/figures.ts");
 const src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAIAAADmAupWAAAAT0lEQVR4nO3PQRHAIADAMMAIQpCE//9cbHddoqCd+57xJ+vrgLcZrjNcZ7jOcJ3hOsN1husM1xmuM1xnuM5wneE6w3WG6wzXGa4zXGe47gEClwEVK6MyPwAAAABJRU5ErkJggg==";
 const original={src,alt:"Original"},replacement={src,alt:"Substituída"},other={src,alt:"Outra"};
 const eligible=TIPOS.filter(tipo=>tipo!=="grupo");
 let blocks=eligible.map(tipo=>({tipo,texto:"Enunciado "+tipo,linhas:0,...(tipo==="escolha"?{alternativas:["A","B"]}:{})}));
 const initial=blocks;
 for(let i=0;i<blocks.length;i++){
  blocks=mutateBlockFigure(blocks,i,{kind:"add",figure:original});
  blocks=mutateBlockFigure(blocks,i,{kind:"add",figure:other});
  const old=blocks;
  blocks=mutateBlockFigure(blocks,i,{kind:"replace",position:0,figure:replacement});
  assert.equal(old[i].figuras[0].alt,"Original");
  assert.equal(blocks[i].figuras[1].alt,"Outra");
  blocks=mutateBlockFigure(blocks,i,{kind:"remove",position:1});
  assert.deepEqual(blocks[i].figuras,[replacement]);
  assert.equal(blocks[i].texto,initial[i].texto);
  assert.equal(blockSchema.safeParse(blocks[i]).success,true);
  const html=provaHtml({...base,conteudo:[blocks[i]]},"Escola");
  assert.equal((html.match(/class="question-figure"/g)||[]).length,1);
  assert.match(html,/aria-label="Substituída"/);
  assert.doesNotMatch(html,/aria-label="Original"|aria-label="Outra"/);
  const removed=mutateBlockFigure(blocks,i,{kind:"remove",position:0});
  assert.equal(removed[i].figuras,undefined);
  assert.doesNotMatch(provaHtml({...base,conteudo:[removed[i]]},"Escola"),/class="question-figure"/);
 }
 assert.equal(figureCount(blocks),8);
 assert.equal(figureCount(initial),0);
 assert.throws(()=>mutateBlockFigure([{tipo:"grupo",texto:"Grupo",linhas:0}],0,{kind:"add",figure:original}));
 assert.throws(()=>mutateBlockFigure(blocks,0,{kind:"replace",position:99,figure:replacement}));
 assert.throws(()=>mutateBlockFigure(blocks,0,{kind:"replace",position:0,figure:{src:"https://invalid.test/image.png",alt:"Invalid"}}));
 assert.deepEqual(blocks[0].figuras,[replacement]);
 const full=Array.from({length:FIGURE_MAX_PER_EXAM/FIGURE_MAX_PER_BLOCK},()=>({tipo:"discursiva",texto:"Cheio",linhas:0,figuras:Array(FIGURE_MAX_PER_BLOCK).fill(original)}));
 assert.throws(()=>mutateBlockFigure(full,0,{kind:"add",figure:original}),/Limite/);
 const replaced=mutateBlockFigure(full,0,{kind:"replace",position:5,figure:replacement});
 assert.equal(figureCount(replaced),FIGURE_MAX_PER_EXAM);
 assert.equal(replaced[0].figuras[5].alt,"Substituída");
 assert.equal(figureCount(mutateBlockFigure(replaced,0,{kind:"remove",position:5})),FIGURE_MAX_PER_EXAM-1);
});


test("compound questions derive totals and prevent silent reassignment",()=>{
 const {questionFamily,moveChangesAlineaParent,questionTemplate}=require("../../src/lib/provas/questionTemplates.ts");
 const blocks=["discursiva","alinea","texto","alinea","calculo","alinea","grupo","alinea"].map(questionTemplate);
 blocks[0].cotacao_cent=300;blocks[1].cotacao_cent=200;blocks[3].cotacao_cent=100;
 assert.deepEqual(questionFamily(blocks,3),{parent:0,children:[1,3],own:300,childrenTotal:300,total:600});
 assert.equal(questionFamily(blocks,7),null);
 assert.equal(moveChangesAlineaParent(blocks,1,3),false);
 assert.equal(moveChangesAlineaParent(blocks,1,5),true);
 assert.equal(moveChangesAlineaParent(blocks,0,4),true);
});


test("explicit contextual prompt allocates all scoring to its children without changing legacy exams",()=>{
 const {provaSchema}=require("../../src/lib/provas/schema.ts");
 const {cotacaoStatus}=require("../../src/lib/provas/cotacao.ts");
 const {groupSummaries,showAnswerSettings}=require("../../src/lib/provas/questionTemplates.ts");
 const parent={tipo:"discursiva",texto:"Considere a questão.",linhas:0,resposta_formato:"nenhum",cotacao_modo:"alineas"};
 const a={tipo:"alinea",texto:"Resolva A.",linhas:1,cotacao_cent:1200},b={...a,texto:"Resolva B.",cotacao_cent:800};
 const g={tipo:"grupo",texto:"Grupo",linhas:0};
 const blocks=[g,parent,a,b];
 assert.equal(provaSchema.safeParse({...base,conteudo:blocks}).success,true);
 assert.equal(cotacaoStatus(blocks,2000).ready,true);
 assert.equal(cotacaoStatus(blocks,2000).total,2000);
 assert.equal(groupSummaries(blocks)[0].assigned,2);
 assert.equal(groupSummaries(blocks)[0].questions,2);
 assert.equal(showAnswerSettings(parent,true),false);
 const html=provaHtml({...base,conteudo:blocks},"Escola");
 assert.equal((html.match(/class="cotacao"/g)||[]).length,2);
 assert.match(html,/<span class="group-total"> · 20 val\./);
 assert.equal(provaSchema.safeParse({...base,conteudo:[parent,g,a,b]}).success,false);
 assert.equal(provaSchema.safeParse({...base,conteudo:[{...parent,cotacao_cent:0},a,b]}).success,false);
 assert.equal(cotacaoStatus([parent,a,{...b,cotacao_cent:0}],2000).ready,false);
 const {cotacao_modo,...legacy}=parent;
 assert.equal(cotacaoStatus([legacy,a,b],2000).ready,false);
 assert.equal(cotacaoStatus([parent,{...a,cotacao_cent:undefined},{...b,cotacao_cent:undefined}],0).ready,true);
});

test("quarterly proof uses national insignia and tenant-specific letterhead in the same renderer",()=>{
 const p={...base,tipo_prova:"trimestral"};
 const insignia="data:image/png;base64,AAAA";
 const institution={provincia:"Luanda",municipio:"Cazenga",insignia};
 const html=provaHtml(p,"Curtume",{institution,logo:"data:image/png;base64,BBBB",draft:true});
 const expected=["REPÚBLICA DE ANGOLA","GOVERNO PROVINCIAL DE LUANDA","ADMINISTRAÇÃO MUNICIPAL DO CAZENGA","DIRECÇÃO DA EDUCAÇÃO"]; // Cazenga: designação registada; sem designação registada, fail-closed
 let previous=-1;
 for(const line of expected){const index=html.indexOf(line);assert.ok(index>previous);previous=index;}
 assert.ok(html.includes(insignia));assert.ok(!html.includes("BBBB"));
 assert.match(html,/Insígnia da República de Angola/);
 const other=provaHtml(p,"Outra Escola",{institution:{...institution,provincia:"Benguela",municipio:"Benguela"}});
 assert.match(other,/GOVERNO PROVINCIAL DE BENGUELA/);
 assert.doesNotMatch(other,/ADMINISTRAÇÃO MUNICIPAL/);
 assert.doesNotMatch(other,/CAZENGA|LUANDA/);
 const unknown=provaHtml(p,"Escola");
 assert.doesNotMatch(unknown,/GOVERNO PROVINCIAL DE |ADMINISTRAÇÃO MUNICIPAL /);
 const nonQuarterly=provaHtml({...p,tipo_prova:"professor"},"Escola",{institution,logo:"data:image/png;base64,BBBB"});
 assert.doesNotMatch(nonQuarterly,/GOVERNO PROVINCIAL DE |DIRECÇÃO DA EDUCAÇÃO/);
 assert.match(nonQuarterly,/BBBB/);
 const unsafe=provaHtml(p,"Escola",{institution:{...institution,provincia:"<script>alert(1)</script>"}});
 assert.doesNotMatch(unsafe,/<script>|SCRIPT|GOVERNO PROVINCIAL/i); // geografia inválida omite a tutela territorial
});

test("one A4 preference is scoped to Curtume and preserves content and answer areas",()=>{
 const {singlePageForSchoolSlug,CURTUME_PROVA_SLUG,singlePageEstimatedPages}=require("../../src/lib/provas/layout.ts");
 assert.equal(singlePageForSchoolSlug(CURTUME_PROVA_SLUG),true);
 assert.equal(singlePageForSchoolSlug("outra-escola"),false);
 assert.equal(singlePageForSchoolSlug(null),false);
 assert.equal(singlePageForSchoolSlug("outra-escola","outra-escola"),true);
 assert.equal(singlePageForSchoolSlug(CURTUME_PROVA_SLUG,""),false);
 const p={...base,tipo_prova:"trimestral",apresentacao:"espacosa",conteudo:[{tipo:"discursiva",texto:"Primeira pergunta",linhas:2},{tipo:"discursiva",texto:"Última pergunta",linhas:1}]};
 const html=provaHtml(p,"Curtume",{singlePage:true});
 assert.match(html,/class="paper single-page" data-layout="compacta"/);
 assert.match(html,/Última pergunta/);
 assert.equal((html.match(/class="linha"/g)||[]).length,3);
 assert.equal(singlePageEstimatedPages(p.conteudo,true),1);
 const overflow=Array.from({length:10},()=>({tipo:"discursiva",texto:"Texto extenso",linhas:10}));
 assert.ok(singlePageEstimatedPages(overflow,true)>1);
 const fallback=provaHtml(p,"Outra escola");
 assert.match(fallback,/class="paper" data-layout="espacosa"/);
 assert.match(provaHtml({...p,conteudo:overflow},"Curtume",{singlePage:true}),/Reduza o conteúdo/);
});

test("single-sheet composition keeps 8mm writing lines, boxes, and long choices while compacting short alternatives",()=>{
 const {singlePageAlternativeColumns,SINGLE_PAGE_PAPER,SINGLE_PAGE_COMPOSITION}=require("../../src/lib/provas/layout.ts");
 assert.equal(singlePageAlternativeColumns(["Sim","Não","Talvez"]),3);
 assert.equal(singlePageAlternativeColumns(["Resposta com 20 letras","Não","Talvez"]),2);
 assert.equal(singlePageAlternativeColumns(["A".repeat(29),"B","C"]),1);
 assert.equal(singlePageAlternativeColumns(["A\nB","C","D"]),1);
 assert.equal(singlePageAlternativeColumns(undefined),1);
 assert.equal(SINGLE_PAGE_PAPER.marginTop,14);
 assert.equal(SINGLE_PAGE_PAPER.marginLeft,16);
 assert.ok(SINGLE_PAGE_COMPOSITION.fontPt>=11.5);
 const choice={tipo:"escolha",texto:"Escolhe.",linhas:0,alternativas:["Sim","Não","Talvez"]};
 const p={...base,conteudo:[choice,{tipo:"discursiva",texto:"Justifica.",linhas:3},{tipo:"desenho",texto:"Desenha.",linhas:5}]};
 const compact=provaHtml(p,"Curtume",{singlePage:true,nonce:"fixed"});
 const normal=provaHtml(p,"Outra escola");
 assert.match(compact,/@page\{size:A4;margin:14mm 16mm 14mm 16mm\}/);
 assert.match(normal,/@page\{size:A4;margin:18mm 20mm 18mm 20mm\}/);
 assert.match(compact,/class="alternativas tres-colunas"/);
 assert.doesNotMatch(normal,/class="alternativas tres-colunas"/);
 for(const html of [compact,normal]){
  assert.equal((html.match(/class="linha"/g)||[]).length,3);
  assert.match(html,/\.linha\{height:8mm/);
  assert.match(html,/height:40mm/);
  for(const text of choice.alternativas)assert.ok(html.includes(text));
 }
 assert.match(compact,/width:178mm!important/);
 assert.match(compact,/if\(check\(\)\)window\.print\(\)/);
});

test("student identification has one writing line, without a duplicate header rule",()=>{
 const p={...base,tipo_prova:"trimestral"};
 const student={matricula_id:"b0000000-0000-4000-8000-000000000001",turma_id:"80000000-0000-4000-8000-000000000001",turma:"8ª A",letra:"A",curso:"Ensino Geral",turno:"M",sala:"12",nome:"Nome Completo do Aluno",numero_processo:"P-1",numero_chamada:2};
 for(const singlePage of [true,false]){
  const blank=provaHtml(p,"Curtume",{singlePage});
  assert.equal((blank.match(/class="student-line"/g)||[]).length,1);
  assert.match(blank,/\.student-line\{[^}]*border-bottom:/);
  assert.doesNotMatch(blank,/\.cabecalho\{[^}]*border-bottom:/);
  assert.match(blank,/\.paper:not\(\.fit-probe\) \.student\{flex-wrap:nowrap\}/);
  const nominal=provaHtml(p,"Curtume",{singlePage,recipients:[student]});
  assert.match(nominal,/<strong class="student-name">Nome Completo do Aluno<\/strong>/);
  assert.doesNotMatch(nominal,/class="student-line"/);
  const anonymous=provaHtml(p,"Curtume",{singlePage,recipients:[student],includeName:false});
  assert.equal((anonymous.match(/class="student-line"/g)||[]).length,1);
  assert.doesNotMatch(anonymous,/Nome Completo do Aluno/);
 }
});

test("printed quarterly legacy titles do not repeat the academic header or browser title",()=>{
 const proof={...base,tipo_prova:"trimestral",disciplina:"Língua Portuguesa",classe:"9.ª Classe",titulo:"Prova de Língua Portuguesa – I Trimestre"};
 for(const title of [proof.titulo,"Prova de Língua Portuguesa - 1.º Trimestre","Prova Trimestral de Língua Portuguesa — I Trimestre","Prova de Língua Portuguesa"]){
  const html=provaHtml({...proof,titulo:title},"Curtume",{nonce:"print"});
  assert.equal((html.match(/Língua Portuguesa/g)||[]).length,1);
  assert.match(html,/<h2 class="title">Prova Trimestral de Língua Portuguesa<\/h2>/);
  assert.doesNotMatch(html,/<p class="subtitle">/);
  assert.match(html,/<title>KLASSE<\/title>/);
  assert.equal((html.match(/I Trimestre/g)||[]).length,1);
  assert.match(html,/Desactive os cabeçalhos e rodapés do navegador/);
 }
 const contextual=provaHtml({...proof,titulo:"Compreensão e produção de texto"},"Curtume");
 assert.match(contextual,/<p class="subtitle">Compreensão e produção de texto<\/p>/);
 const differentTerm=provaHtml({...proof,titulo:"Prova de Língua Portuguesa – II Trimestre"},"Curtume");
 assert.match(differentTerm,/<p class="subtitle">/,"do not silently suppress mismatched academic metadata");
});


const {collectPrintRecipients,PROVA_BATCH,MAX_PROVA_PRINT_ALL}=require("../../src/lib/provas/distribution.ts");
const rosterSnapshot="a".repeat(32);
function syntheticRoster(total){
 return Array.from({length:total},(_,i)=>({
  matricula_id:"b0000000-0000-4000-8000-"+String(i+1).padStart(12,"0"),
  turma_id:"80000000-0000-4000-8000-"+String(Math.floor(i/70)+1).padStart(12,"0"),
  turma:"Turma "+Math.floor(i/70),letra:"A",curso:"Ensino Geral",turno:"M",sala:"12",
  nome:"Aluno "+(i+1),numero_processo:String(i+1),numero_chamada:i%70+1
 }));
}
function mockPage(roster,offset,limit){
 return {error:null,data:{items:roster.slice(offset,offset+limit),total:roster.length,offset,limit,snapshot:rosterSnapshot}};
}
const allOptions={offset:0,limit:PROVA_BATCH,snapshot:rosterSnapshot,all:true};
for(const total of [1,40,41,70,100,700]){
 test("complete nominal print collects "+total+" recipients in bounded pages without omissions",async()=>{
  const roster=syntheticRoster(total),calls=[];
  const result=await collectPrintRecipients(async(offset,limit)=>{
   calls.push([offset,limit]);return mockPage(roster,offset,limit);
  },allOptions);
  assert.equal(result.ok,true);
  assert.deepEqual(result.recipients,roster);
  assert.deepEqual(calls,Array.from({length:Math.ceil(total/40)},(_,i)=>[i*40,40]));
  const html=provaHtml(base,"Curtume",{recipients:result.recipients,nonce:"synthetic"});
  assert.equal((html.match(/<article class="paper/g)||[]).length,total);
  assert.match(html,new RegExp(">"+roster.at(-1).nome+"<"));
 });
}
test("nominal print preserves manual pagination",async()=>{
 const roster=syntheticRoster(70);
 const result=await collectPrintRecipients(async(offset,limit)=>mockPage(roster,offset,limit),{...allOptions,all:false,offset:40});
 assert.deepEqual(result,{ok:true,recipients:roster.slice(40)});
});
test("complete nominal print rejects changed membership, truncated pages and duplicate recipients",async()=>{
 const roster=syntheticRoster(70);
 for(const change of [
  p=>({...p,snapshot:"b".repeat(32)}),
  p=>({...p,total:71}),
  p=>({...p,items:p.items.slice(1)}),
  p=>({...p,items:[roster[0],...p.items.slice(1)]}),
  p=>({...p,offset:0}),
  p=>({...p,limit:20})
 ]){
  const result=await collectPrintRecipients(async(offset,limit)=>{
   const page=mockPage(roster,offset,limit);
   return offset?{...page,data:change(page.data)}:page;
  },allOptions);
  assert.equal(result.ok,false);
  assert.equal("recipients" in result,false);
 }
});
test("complete nominal print fails closed on later authorization error and respects document budget",async()=>{
 const roster=syntheticRoster(70);
 const rejected=await collectPrintRecipients(async(offset,limit)=>offset?{data:null,error:{code:"42501"}}:mockPage(roster,offset,limit),allOptions);
 assert.equal(rejected.status,403);
 assert.equal("recipients" in rejected,false);
 let calls=0;
 const oversized=syntheticRoster(MAX_PROVA_PRINT_ALL+1);
 const bounded=await collectPrintRecipients(async(offset,limit)=>{calls++;return mockPage(oversized,offset,limit);},allOptions);
 assert.equal(bounded.status,413);
 assert.equal(calls,1);
});
