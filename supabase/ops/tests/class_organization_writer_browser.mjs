// Disposable real browser with actual Next route, middleware, GoTrue cookie,
// PostgREST and production components. No mocked transfer response.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {join} from "node:path";
const chunks=[];
for await(const c of process.stdin)chunks.push(c);
const input=JSON.parse(Buffer.concat(chunks).toString("utf8"));
const {app,school,student,year,source,dest,matricula,cookie,mode,count,role}=input;
assert.equal(app,"http://localhost:3100");
assert.equal(process.env.CI,"true");
for(const id of [school,year,source,dest,...(mode==="batch"?[]:[student,matricula])])assert.match(id,/^[a-f0-9-]{36}$/);
const require=createRequire(join(process.env.RUNNER_TEMP,"class-browser","package.json"));
const {chromium}=require("playwright");
const browser=await chromium.launch({headless:true});
try{
 const context=await browser.newContext({viewport:role==="diretor_pedagogico"?{width:390,height:844}:{width:1280,height:900}});
 await context.addCookies(cookie.split("; ").map(part=>{
  const i=part.indexOf("=");assert(i>0);
  return {name:part.slice(0,i),value:part.slice(i+1),url:app,httpOnly:true,sameSite:"Lax"};
 }));
 const page=await context.newPage(), writes=[];
 const path="/api/escolas/"+school+"/academico/organizacao-turmas";
 page.on("response",r=>{
   const p=new URL(r.url()).pathname;
   if(p===path&&r.request().method()==="POST")writes.push(r.status());
 });
 page.on("pageerror",e=>console.error("Browser exception:",e.message.slice(0,200)));
 const query=new URLSearchParams({school,year,source,student:student??"",matricula:matricula??"",mode});
 await page.goto(app+"/qa-class-organization?"+query,{waitUntil:"domcontentloaded",timeout:120000});
 await page.getByRole("heading",{name:"Organização académica QA"}).waitFor({timeout:60000});
 let response;
 if(mode==="individual"){
  await page.getByRole("button",{name:"Corrigir matrícula",exact:true}).click({timeout:60000});
  const dialog=page.getByRole("dialog",{name:"Corrigir matrícula"});
  await dialog.locator("option[value='"+dest+"']").waitFor({state:"attached",timeout:60000});
  await dialog.getByLabel("Turma certa").selectOption(dest);
  await dialog.getByText(new RegExp(count+" notas passam com o aluno")).waitFor({timeout:60000});
  await dialog.getByLabel("Motivo").fill("QA transferência pelo formulário");
  const save=dialog.getByRole("button",{name:"Corrigir matrícula",exact:true});
  assert.equal(await save.isEnabled(),false,"confirmation is mandatory");
  await dialog.getByLabel(/Confirmo a mudança/).check();
  assert.equal(writes.length,0,"preview is read-only");
  [response]=await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==="POST",{timeout:60000}),
    save.click()
  ]);
 }else{
  if(mode==="batch")await page.getByRole("button",{name:"Transferir turma",exact:true}).click({timeout:60000});
  const select=page.getByLabel("Nova Turma");
  await page.locator("option[value='"+dest+"']").waitFor({state:"attached",timeout:60000});
  await select.selectOption(dest);
  await page.getByText(new RegExp(count+" notas a manter")).waitFor({timeout:60000});
  await page.getByPlaceholder("Explique o motivo (mínimo 10 caracteres)").fill("QA transferência pelo formulário");
  const review=page.getByRole("button",{name:"Rever transferência",exact:true});
  assert.equal(await review.isEnabled(),false,"history confirmation is mandatory");
  await page.getByLabel("Confirmo transferir as notas equivalentes, preservar os originais e revalidar as mini-pautas.").check();
  await review.click({timeout:60000});
  assert.equal(writes.length,0,"review is read-only");
  [response]=await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==="POST",{timeout:60000}),
    page.getByRole("button",{name:"Aplicar transferência",exact:true}).click()
  ]);
 }
 assert.equal(response.status(),200,"actual authenticated Next writer");
 const body=await response.json();
 assert.equal(body.ok,true);assert.equal(body.target_turma_id,dest);
 if(mode==="batch")await page.getByText(body.transferred+" matrículas transferidas.",{exact:true}).waitFor({timeout:60000});
 else{
   await page.getByText(mode==="legacy"?"Matrícula actualizada.":"Matrícula corrigida.",{exact:true}).waitFor({timeout:60000});
   await page.getByText("Histórico de alterações de turma",{exact:true}).click();
   await page.getByText("18 notas originais preservadas",{exact:false}).first().waitFor({timeout:60000});
 }
 assert.deepEqual(writes,[200],"one confirmed HTTP write only");
 console.log("PASS real signed browser, confirmation/write/readback",role,mode);
}finally{await browser.close();}
