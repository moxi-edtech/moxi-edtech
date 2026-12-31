// Real signed DP browser, disposable fixture only. No mocked network, no write.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {join} from "node:path";
const chunks=[];
for await(const chunk of process.stdin)chunks.push(chunk);
const {app,school,slug,year,job,state,cookie}=JSON.parse(Buffer.concat(chunks).toString("utf8"));
assert.equal(new URL(app).origin,"http://localhost:3100");
assert.match(slug,/^pauta-qa-[a-f0-9]{12}$/);
for(const id of [school,year,job])assert.match(id,/^[a-f0-9-]{36}$/);
assert(["CANCELLED","CANCEL_REQUESTED"].includes(state));
assert(process.env.RUNNER_TEMP);
const require=createRequire(join(process.env.RUNNER_TEMP,"pauta-browser","package.json"));
const {chromium}=require("playwright");
const browser=await chromium.launch({headless:true});
try{
 const context=await browser.newContext({viewport:{width:1280,height:900}});
 await context.addCookies(cookie.split("; ").map(part=>{
  const i=part.indexOf("=");assert(i>0);
  return {name:part.slice(0,i),value:part.slice(i+1),url:app,httpOnly:true,sameSite:"Lax"};
 }));
 const page=await context.newPage();
 const href=app+"/escola/"+slug+"/direccao?"+new URLSearchParams({area:"documentos",ano_letivo_id:year});
 const res=await page.goto(href,{waitUntil:"domcontentloaded",timeout:120000});
 assert.equal(res?.status(),200);
 const row=page.locator('[data-batch-job-id="'+job+'"]');
 await row.waitFor({state:"visible",timeout:90000});
 assert.equal(await row.count(),1);
 if(state==="CANCELLED"){
  await page.getByRole("heading",{name:"Lote cancelado.",exact:true}).waitFor({state:"visible",timeout:60000});
  await row.getByText("Cancelado",{exact:true}).waitFor({state:"visible"});
  assert((await row.innerText()).includes("Não concluídas"));
  assert.equal(await row.getByText("Falhou",{exact:true}).count(),0);
  assert.equal(await row.getByText("Falha",{exact:true}).count(),0);
 }else{
  await row.getByText("Cancelamento solicitado",{exact:true}).first().waitFor({state:"visible"});
  await page.getByText("Cancelamento solicitado. A aguardar confirmação.",{exact:true}).waitFor({state:"visible"});
  assert.equal(await row.getByRole("button",{name:"Retomar geração",exact:true}).count(),0);
 }
 assert.equal(await row.getByRole("button",{name:"Reprocessar",exact:true}).count(),0);
 assert.equal(await row.getByRole("link",{name:"ZIP",exact:true}).count(),0);
 assert.equal(await page.getByRole("heading",{name:"Não foi possível concluir o lote.",exact:true}).count(),0);
 assert.equal(await page.getByText("Reprocesse o lote para tentar novamente.",{exact:true}).count(),0);
 console.log("PASS real signed DP browser cancellation state",state,"without failure, retry or ZIP");
 await context.close();
}finally{await browser.close();}
