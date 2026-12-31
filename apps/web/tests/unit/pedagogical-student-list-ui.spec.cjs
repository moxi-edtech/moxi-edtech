const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const React = require("react");
const {renderToStaticMarkup} = require("react-dom/server");
const root = path.resolve(__dirname,"../../src");
const school="00000000-0000-4000-8000-000000000001";
const student="10000000-0000-4000-8000-000000000001";
function load(relative) {
 const code=ts.transpileModule(fs.readFileSync(path.join(root,relative),"utf8"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true,target:ts.ScriptTarget.ES2020}
 }).outputText;
 const module={exports:{}};
 const requireLocal=name=>{
  if(name==="next/link")return {__esModule:true,default:({children,...props})=>React.createElement("a",props,children)};
  if(name==="next/navigation")return{usePathname:()=>"/escola/"+school+"/admin/dashboard",useRouter:()=>({push(){}})};
  if(name==="@/components/secretaria/BalcaoWorkspace")return{BalcaoWorkspace:()=>{throw Error("Unexpected mounted workspace")}};
  if(name==="@/hooks/useEscolaId")return{useEscolaId:()=>({escolaId:school,escolaSlug:null})};
  if(name==="@/components/feedback/FeedbackSystem")return{useToast:()=>({success(){},error(){}})};
  if(name==="@/lib/services/alunosExportDownload.client")return{downloadAlunosExport:async()=>{throw Error("Unexpected export")}};
  if(name==="@/lib/navigation")return{buildPortalHref:(id,suffix)=>"/escola/"+id+suffix};
  if(name.startsWith("@/")){
   const relative=name.slice(2);
   const tsPath=relative+".ts";
   return load(fs.existsSync(path.join(root,tsPath))?tsPath:relative+".tsx");
  }
  return require(name);
 };
 new Function("require","module","exports",code)(requireLocal,module,module.exports);
 return module.exports;
}
const nav=load("lib/aluno/academic-list-navigation.ts");
test("academic links preserve supported filters when opening and returning from a student",()=>{
 const state=nav.academicAlunoListState({q:" Ana & B ",order_by:"nome_asc",turma_id:student,classe_id:school,ano_letivo_id:school,turno:"manha",status_matricula:"ativa",situacao_financeira:"devedor"});
 const profile=new URL(nav.academicAlunoListHref(school,state,student),"https://example.invalid");
 assert.equal(profile.searchParams.get("aluno"),student);
 assert.equal(profile.searchParams.get("q"),"Ana & B");
 assert.equal(profile.searchParams.has("situacao_financeira"),false);
 const list=new URL(nav.academicAlunoListHref(school,state),"https://example.invalid");
 assert.equal(list.searchParams.has("aluno"),false);
 assert.deepEqual(nav.academicAlunoListState(Object.fromEntries(list.searchParams)),state);
});
test("malformed IDs, repeated parameters and unsupported sorting never enter student links",()=>{
 const state=nav.academicAlunoListState({q:["a","b"],turma_id:"wrong",classe_id:"/other-school",turno:"unknown",status_matricula:"financeiro",order_by:"nome_desc"});
 assert.deepEqual(state,{q:"",orderBy:"",turmaId:"",classeId:"",yearId:"",turno:"",statusMatricula:""});
 assert.equal(new URL(nav.academicAlunoListHref(school,state,"invalid"),"https://example.invalid").searchParams.has("aluno"),false);
});
const Component=load("components/escola-admin/AlunosListClient.tsx").default;
const row={id:student,nome:"Aluno de teste",numero_processo:"42",numero_processo_login:"PRIVATE-LOGIN",documento_identificacao:"PRIVATE-BI",email:"PRIVATE-EMAIL",turma_nome:"Turma A",status_matricula:"ativa",situacao_financeira:"em_atraso",valor_em_divida:1234};
test("canonical academic list renders real academic rows without private fields or administrative controls",()=>{
 const html=renderToStaticMarkup(React.createElement(Component,{escolaId:school,academicOnly:true,embedded:true,initialAlunos:[row],academicState:nav.academicAlunoListState({q:"Aluno",order_by:"nome_asc"})}));
 assert.match(html,/Aluno de teste/);assert.match(html,/Turma A/);assert.match(html,/>Activa</);
 assert.match(html,/Consultar ficha de Aluno de teste/);
 assert.match(html,/order_by=nome_asc/);assert.match(html,/area=alunos/);
 assert.match(html,/placeholder="Nome ou número do aluno…"/);
 assert.doesNotMatch(html,/Nº KLASSE|Número KLASSE/);
 assert.doesNotMatch(html,/PRIVATE-|Situação Financeira|Registar pagamento|Adicionar aluno|Arquivar|Pedir Prioridade|Exportar|Sem documento|Documento indisponível/);
});
test("default administrative list preserves its existing controls and document display",()=>{
 const html=renderToStaticMarkup(React.createElement(Component,{escolaId:school,initialAlunos:[row]}));
 for(const label of ["Gestão de Alunos","Situação Financeira","Registar pagamento","Adicionar aluno","Arquivar","Pedir Prioridade","Exportar","PRIVATE-BI"])assert.ok(html.includes(label),label);
 assert.match(html,/>42</);
 assert.doesNotMatch(html,/PRIVATE-LOGIN/);
});
test("old explicit links remain usable without a primary number toggle or login number",()=>{
 const state=nav.academicAlunoListState({q:"KLASSE: 0042"});
 const html=renderToStaticMarkup(React.createElement(Component,{escolaId:school,academicOnly:true,embedded:true,initialAlunos:[{...row,numero_processo:"0042"}],academicState:state}));
 assert.match(html,/value="KLASSE: 0042"/);
 assert.match(html,/placeholder="Nome ou número do aluno…"/);
 assert.doesNotMatch(html,/Nº KLASSE|Número KLASSE|Número interno|Número legado/);
 assert.match(html,/>0042</);
 assert.match(html,/q=KLASSE%3A\+0042/);
 assert.doesNotMatch(html,/PRIVATE-/);
});
test("student route and entry points retain fresh authority and refuse personal reads when unavailable",()=>{
 const route=fs.readFileSync(path.join(root,"app/escola/[id]/direccao/page.tsx"),"utf8");
 assert.ok(route.includes("readInstitutionalAuthority(db, escolaId)"));
 assert.ok(route.includes("if(!canAccessDirectorArea(authority,query.area))notFound()"));
 assert.ok(route.includes("showStudent ? !academicSearch ?"));
 assert.ok(route.includes("<AlunosListClient"));assert.ok(route.includes("academicOnly embedded"));
 assert.ok(route.includes("Voltar aos alunos"));
 assert.ok(!route.includes("if(showStudent&&(!academicSearch||!studentId))notFound()"));
});

test("class detail embeds the canonical directory with an immutable year and class",()=>{
 const turma="20000000-0000-4000-8000-000000000001";
 const year="30000000-0000-4000-8000-000000000001";
 const html=renderToStaticMarkup(React.createElement(Component,{escolaId:school,academicOnly:true,embedded:true,
   initialAlunos:[{...row,turma_id:turma,status_matricula:"ativo"}],fixedAcademicRoster:{turmaId:turma,yearId:year}}));
 assert.match(html,/Alunos matriculados nesta turma/);
 assert.match(html,/Aluno de teste/);
 assert.match(html,new RegExp("turma_id="+turma));
 assert.match(html,new RegExp("ano_letivo_id="+year));
 assert.match(html,/status_matricula=ativo/);
 assert.doesNotMatch(html,/>Filtros<|Limpar tudo|Ano lectivo dos alunos|Situação Financeira|PRIVATE-/);
 const directory=fs.readFileSync(path.join(root,"components/escola-admin/AlunosListClient.tsx"),"utf8");
 assert.match(directory,/if \(rosterTurmaId && rosterYearId\) \{\s*url.searchParams.set\("turma_id", rosterTurmaId\);\s*url.searchParams.set\("ano_letivo_id", rosterYearId\);\s*url.searchParams.set\("status_matricula", "ativo"\);/);
 assert.match(directory,/academicYearId=\{rosterYearId\|\|filtros.ano_letivo_id\|\|undefined\}/);
 const workspace=fs.readFileSync(path.join(root,"components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx"),"utf8");
 assert.match(workspace,/area==="turmas"&&turma&&classStudentScope&&\(classStudentScope.available\?/);
 assert.match(workspace,/fixedAcademicRoster=\{\{turmaId:turma.id,yearId\}\}/);
 const route=fs.readFileSync(path.join(root,"app/escola/[id]/direccao/page.tsx"),"utf8");
 assert.match(route,/classStudentScope=\{exactPedagogical\?\{userId:authority.userId,available:academicSearch\}:undefined\}/);
});
