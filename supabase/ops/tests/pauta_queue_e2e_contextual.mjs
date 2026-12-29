// Browser integration on the disposable, signed-DP document register.
// Only grade-entry transport is simulated here (the reduced document fixture
// does not contain the full grade writer schema). Its real writer/RPC contract
// is exercised independently by pedagogical-grade-period.yml.
import assert from "node:assert/strict";

export async function checkContextualGrades(page,row,{app,school,year,period,turma,href,label}){
 const startingUrl=page.url();
 assert.equal(new URL(startingUrl).pathname,new URL(href).pathname);
 const pendingPath="/api/secretaria/documentos-oficiais/turmas/"+turma+"/pendencias";
 const query=new URLSearchParams({ano_letivo_id:year,trimestre:"1"});
 const pendingResponse=await page.request.get(app+pendingPath+"?"+query);
 assert.equal(pendingResponse.status(),200);
 const pending=(await pendingResponse.json()).items;
 assert.equal(pending.length,1);
 const subject=pending[0].disciplina_id,offering=pending[0].turma_disciplina_id,title=pending[0].disciplina_nome;
 assert.equal(pending[0].trimestre,1);
 for(const id of [subject,offering])assert.match(id,/^[a-f0-9-]{36}$/);
 const student="a0000000-0000-4000-8000-000000000001",enrolment="b0000000-0000-4000-8000-000000000001";
 const edition=(value,id)=>({id,updated_at:"2026-12-20T09:00:00Z",valor:value,is_isento:false});
 const versions={MAC:edition(12,"test-mac"),NPP:edition(6,"test-npp"),NPT:null};
 const meta={codes:{MAC:"MAC",NPP:"NPP",NPT:"NPT"},componentes_ativos:["MAC","NPP","NPT"],peso_por_tipo:{MAC:1,NPP:1,NPT:1},media_modo:"legacy",read_only:false,nota_maxima:20,nota_corte:10,escala:"0_20"};
 const reads=[],posts=[],errors=[];
 let fail=true,saved=null,closedTerm=false;
 const handler=async route=>{
  const req=route.request(),url=new URL(req.url());
  try{
   if(req.method()==="POST"){
    const body=req.postDataJSON();posts.push(body);
    assert.equal(body.pedagogical_school_id,school);
    assert.equal(body.ano_letivo_id,year);assert.equal(body.turma_id,turma);assert.equal(body.disciplina_id,subject);
    assert.equal(body.turma_disciplina_id,offering);assert.equal(body.trimestre,1);
    assert.equal(body.tipo_avaliacao,"NPT");
    assert(req.headers()["idempotency-key"]);
    assert.deepEqual(body.notas,[{aluno_id:student,matricula_id:enrolment,valor:16,expected:null}]);
    if(fail)return await route.fulfill({status:409,json:{ok:false,error:"Revisão da nota indisponível para guardar."}});
    saved=edition(16,"test-npt");
    return await route.fulfill({status:200,json:{ok:true,data:{ok:true,versions:{[enrolment]:saved}}}});
   }
   const q=url.searchParams,mode=q.get("mode");reads.push(mode);
   assert.equal(q.get("school_id"),school);assert.equal(q.get("ano_letivo_id"),year);assert.equal(q.get("turma_id"),turma);
   if(mode==="subjects"){
    const item={id:offering,disciplina:{id:subject,nome:title},meta:{periodos_ativos:[1]}};
    // A pending row must keep its exact offer even when a subject identity
    // is ambiguous. The subsequent generic classroom launch has one offer.
    const items=closedTerm?[item]:[{...item,id:"99999999-9999-4999-8999-999999999999"},item];
    return await route.fulfill({status:200,json:{ok:true,items,periodos:[{id:period,numero:1}]}});
   }
   assert.equal(mode,"roster","context cannot request the general class list");
   assert.equal(q.get("disciplina_id"),subject);assert.equal(q.get("turma_disciplina_id"),offering);assert.equal(q.get("trimestre"),"1");assert.equal(q.get("offset"),"0");
   return await route.fulfill({status:200,json:{ok:true,items:[{aluno_id:student,matricula_id:enrolment,nome:"Aluno QA Alfa",numero_chamada:1,mac:12,npp:6,npt:saved?.valor??null,mt:null,versions:{...versions,NPT:saved}}],has_more:false,meta:{...meta,read_only:closedTerm}}});
  }catch(e){errors.push(String(e));return await route.fulfill({status:500,json:{ok:false,error:"Contrato sintético inválido"}});}
 };
 // No request interception of document context, school authority, or pending
 // read: these still reach the actual authenticated local application.
 const pattern=u=>u.origin===app&&u.pathname==="/api/secretaria/notas";
 await page.route(pattern,handler);
 try{
  await row.getByRole("button",{name:"Ver pendências de "+label,exact:true}).click();
  const details=page.getByRole("dialog",{name:"Pendências da "+label,exact:true});
  await details.waitFor();
  const subjectRow=details.locator("div.rounded-xl.border").filter({hasText:title}).filter({hasText:/NPT • Trimestre 1/});
  await subjectRow.waitFor({state:"visible"});
  assert.equal(await subjectRow.count(),1,"one pending subject row");
  await subjectRow.getByRole("button",{name:"Lançar notas",exact:true}).click();
  const grid=page.getByRole("dialog",{name:"Lançar notas · "+label,exact:true});
  await grid.waitFor({timeout:60000});
  assert.equal(page.url(),startingUrl,"opening grades must preserve the document route");
  assert.equal(await grid.getByLabel("Turma da pauta",{exact:true}).innerText(),label);
  await grid.getByText("Aluno QA Alfa",{exact:true}).filter({visible:true}).first().waitFor({timeout:60000});
  assert.equal(await grid.getByLabel("Disciplina",{exact:true}).inputValue(),subject);
  assert(await grid.getByLabel("Disciplina",{exact:true}).isDisabled(),"specific pending discipline stays scoped");
  assert.equal(await grid.getByLabel("Trimestre",{exact:true}).inputValue(),"1");
  assert(await grid.getByLabel("Trimestre",{exact:true}).isDisabled(),"specific pending trimester stays scoped");
  const input=grid.getByPlaceholder("Em falta",{exact:true}).filter({visible:true});
  await input.fill("16");
  await grid.getByRole("button",{name:"Voltar à pauta"}).click();
  await grid.getByRole("alert").filter({hasText:/Revisão da nota/}).first().waitFor({timeout:60000});
  assert(await grid.isVisible(),"failed save cannot close the context");
  fail=false;
  const reloadedPending=page.waitForResponse(r=>new URL(r.url()).pathname===pendingPath&&r.status()===200,{timeout:60000});
  const reloadedClasses=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/secretaria/documentos-oficiais/turmas"&&r.status()===200,{timeout:60000});
  await grid.getByRole("button",{name:"Voltar à pauta"}).click();
  await Promise.all([reloadedPending,reloadedClasses]);
  await details.waitFor({state:"visible",timeout:60000});
  assert.equal(page.url(),startingUrl);
  await grid.waitFor({state:"hidden"});
  assert.equal(saved.valor,16);assert(posts.length>=2);
  assert(reads.includes("subjects")&&reads.includes("roster"));
  assert.deepEqual(errors,[]);
  await details.getByRole("button",{name:"Fechar",exact:true}).click();
  // Re-open from the class itself at mobile width: still the same route,
  // locked class/selected trimester; no discipline should be assumed.
  closedTerm=true;
  await page.setViewportSize({width:390,height:844});
  await row.getByRole("button",{name:"Lançar notas",exact:true}).click();
  await grid.waitFor({timeout:60000});
  await grid.getByLabel("Disciplina",{exact:true}).selectOption(subject);
  await grid.getByText("Aluno QA Alfa",{exact:true}).filter({visible:true}).first().waitFor({timeout:60000});
  assert.equal(page.url(),startingUrl);
  assert.equal(await grid.getByLabel("Trimestre",{exact:true}).inputValue(),"1");
  assert.equal(await grid.getByPlaceholder("Em falta",{exact:true}).filter({visible:true}).count(),0);
  await grid.getByText(/Período em consulta/).waitFor();
  assert(await grid.locator('input[inputmode="decimal"]').filter({visible:true}).first().isDisabled(),"closed term remains read-only");
  assert.deepEqual(errors,[]);
  await grid.getByRole("button",{name:"Voltar à pauta"}).click();
  await grid.waitFor({state:"hidden"});
  console.log("PASS signed DP browser contextual flow: scoped class/subject/term, failed save stays open, confirmed simulated save and real pending/class refresh, mobile re-open; grade transport simulated");
 }finally{
  await page.unroute(pattern,handler);
  await page.setViewportSize({width:1280,height:900});
 }
}
