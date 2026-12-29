// CI-only: real portal navigation with genuine GoTrue session cookie from the
// isolated fixture. No mocked requests, no service role or hosted credentials.
import assert from "node:assert/strict";
import {checkContextualGrades} from "./pauta_queue_e2e_contextual.mjs";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
const chunks=[];
for await(const chunk of process.stdin) chunks.push(chunk);
const input=JSON.parse(Buffer.concat(chunks).toString("utf8"));
const {app,school,slug,year,period,turma,label,cookie}=input;
assert.match(slug,/^pauta-qa-[a-f0-9]{12}$/);
assert.equal(new URL(app).origin,"http://localhost:3100","disposable app only");
for(const id of [school,year,period,turma]) assert.match(id,/^[a-f0-9-]{36}$/);
assert(process.env.RUNNER_TEMP,"CI-only browser");
const require=createRequire(join(process.env.RUNNER_TEMP,"pauta-browser","package.json"));
const {chromium}=require("playwright");
const browser=await chromium.launch({headless:true});
let context;
try{
 context=await browser.newContext({acceptDownloads:true,viewport:{width:1280,height:900}});
 await context.addCookies(cookie.split("; ").map(part=>{
  const i=part.indexOf("=");
  assert(i>0);
  return {name:part.slice(0,i),value:part.slice(i+1),url:app,httpOnly:true,sameSite:"Lax"};
 }));
 const page=await context.newPage();
 const requests=[];
 let popup=0;
 page.on("popup",()=>popup++);
 page.on("response",r=>{
  const u=new URL(r.url());
  if(u.origin===app && u.pathname.startsWith("/api/")) requests.push([u.pathname,r.status()]);
 });
 const href=app+"/escola/"+slug+"/direccao?"+new URLSearchParams({area:"documentos",ano_letivo_id:year});
 try{
  const res=await page.goto(href,{waitUntil:"domcontentloaded",timeout:120000});
  assert.equal(res?.status(),200,"Director portal must load");
  const row=page.getByRole("row").filter({has:page.getByText(label,{exact:true})});
  const periodSelect=page.locator("select").filter({has:page.locator("option[value='"+period+"']")});
  await periodSelect.waitFor({state:"visible",timeout:60000});
  await periodSelect.selectOption(period);
  await row.waitFor({state:"visible",timeout:90000});
  assert.equal(await row.count(),1,"own class exactly once for the selected trimester");
  assert.equal(await row.locator("p.font-bold").innerText(),label,"official register must use the human class name as the primary title");
  assert.equal(await row.getByRole("checkbox",{name:"Selecionar "+label,exact:true}).count(),1);
  await row.getByRole("button",{name:"Conferência",exact:true}).waitFor({state:"visible",timeout:60000});
  assert.equal(await page.getByRole("group",{name:"Filtrar turmas por estado"}).getByRole("button",{name:/Todas/}).getAttribute("aria-pressed"),"true");
  const search=page.getByRole("searchbox",{name:"Pesquisar turma ou curso"});
  await search.fill("___turma_inexistente___");
  await row.waitFor({state:"hidden"});
  await search.fill("");
  await row.waitFor({state:"visible"});
  assert(await row.getByRole("checkbox").isEnabled(),"quarterly official selection accepts pending students");
  async function getPdf(button,mode){
   const locator=row.getByRole("button",{name:button,exact:true});
   assert(await locator.isEnabled(),button+" must be enabled even if marks incomplete");
   const [download]=await Promise.all([page.waitForEvent("download",{timeout:90000}),locator.click()]);
   const f=await download.path();
   assert(f,"browser returned download path");
   const bytes=await readFile(f);
   assert.equal(bytes.subarray(0,5).toString(),"%PDF-");
   const pdf=execFileSync("pdftotext",["-layout","-","-"],{input:bytes}).toString("utf8");
   assert(pdf.includes("NÃO OFICIAL"),"conference/model cannot appear official");
   if(mode==="model"){assert(!pdf.includes("Aluno QA Alfa") && !pdf.includes("Aluno QA Beta"),"model includes student");}
   else{
     assert(pdf.includes("Aluno QA Alfa")&&!pdf.includes("Aluno QA Beta"),"wrong roster");
     const rowText=pdf.split("\n").find(line=>line.includes("Aluno QA Alfa"));
     const marks=(rowText?.split("Aluno QA Alfa")[1]?.match(/(?<!\d)\d{1,2}(?!\d)/g)||[]).map(Number);
     assert.deepEqual(marks.slice(-5),[12,18,15,12,6],"partial UI PDF must not invent NPT/MT");
     assert(rowText?.includes("-"),"missing marks must be explicit");
   }
   console.log("PASS real DP browser",mode,"PDF, nonofficial and correctly scoped");
  }
  await getPdf("Conferência","conference");
  await getPdf("Modelo","model");
  assert.equal(popup,0,"the download should not open a popup");
  assert.equal(new URL(page.url()).pathname,new URL(href).pathname,"the director stays in the document screen");
  console.log("PASS browser download keeps context with no popup");
  await checkContextualGrades(page,row,{app,school,year,period,turma,href,label});
  assert.equal(popup,0,"launching or saving contextual grades must not open a popup");
 }catch(error){
  // Only paths/status and generic UI evidence from synthetic data.
  console.error("QA failed on",new URL(page.url()).pathname,"API statuses",JSON.stringify(requests));
  console.error("Visible text:",(await page.locator("body").innerText().catch(()=>"")).slice(0,1200));
  throw error;
 }
}finally{await context?.close();await browser.close();}
