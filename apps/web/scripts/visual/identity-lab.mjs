import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||"playwright");
const origin=process.env.IDENTITY_FIXTURE_ORIGIN||"http://127.0.0.1:6006";
const evidence=process.env.IDENTITY_VISUAL_EVIDENCE;
if(evidence)await mkdir(evidence,{recursive:true});
const browser=await chromium.launch({headless:true});
try{
 for(const viewport of [{width:390,height:844},{width:1440,height:900}]){
  const page=await browser.newPage({viewport,colorScheme:"light"});
  const errors=[],external=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("request",r=>{if(!r.url().startsWith(origin+"/")&&!r.url().startsWith("data:"))external.push(r.url())});
  await page.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
  await page.goto(origin+"/identity-lab.html");
  await page.getByRole("button",{name:"Gerir identidade"}).click();
  await page.getByLabel("Nome completo").waitFor();
  for(const tab of ["Perfil","Papéis e acessos","Vínculos","Segurança","Histórico"]){
   await page.getByRole("button",{name:tab,exact:true}).click();
   if(tab==="Papéis e acessos")await page.getByText("Toda a escola",{exact:true}).first().waitFor();
   if(tab==="Vínculos")await page.getByText("Escola de demonstração B",{exact:true}).waitFor();
   if(tab==="Segurança")await page.getByText("Sessões registadas não expiradas").waitFor();
   if(tab==="Histórico")await page.getByText("Actividade administrativa").waitFor();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tab+" overflow");
   if(evidence)await page.screenshot({path:evidence+"/"+viewport.width+"-"+tab.replace(/[^a-z]/gi,"_")+".png",fullPage:true});
  }
  await page.getByRole("button",{name:"Perfil",exact:true}).click();
  await page.getByLabel("Nome completo").fill("Perfil de teste actualizado");
  await page.getByRole("button",{name:"Guardar perfil"}).click();
  await page.getByText("Dados pessoais actualizados.").waitFor();
  await page.getByRole("button",{name:"Segurança",exact:true}).click();
  await page.getByRole("button",{name:"Enviar link de recuperação"}).click();
  await page.getByText("Envio desactivado no laboratório visual.").waitFor();
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await page.close();
 }
 console.log("Identity visual lab: five real editor tabs, two widths, simulated save, blocked recovery, no external network");
}finally{await browser.close()}
