import assert from "node:assert/strict";
import { mkdir,writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const mod=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(mod.startsWith("/")?pathToFileURL(mod).href:mod);
const base=process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006";
const dir="apps/web/visual-evidence";
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({headless:true});
const results=[];
const student="00000000-0000-4000-8000-000000000402";
const classroom="00000000-0000-4000-8000-000000000403";
const viewports=[{width:320,height:568},{width:390,height:844},{width:768,height:1024},{width:1440,height:900}];
async function geometry(page){
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"horizontal page overflow");
  const modal=page.getByRole("dialog");
  if(await modal.count()){
    const bounds=await modal.boundingBox();
    assert.ok(bounds&&bounds.x>=-1&&bounds.x+bounds.width<=await page.evaluate(()=>window.innerWidth)+1,"modal overflow");
  }
}
try{
 for(const viewport of viewports){
  for(const kind of ["student","classroom","class","course"]){
   const direct=kind==="student";
   const audience={student:"Aluno sintético",classroom:"Turma 10.ª A — Informática",class:"10.ª Classe",course:"Curso de Informática"}[kind];
   const page=await browser.newPage({viewport});
   const calls=[];
   let quota=0;
   const size=direct?1:850;
   let failOnce=true;
   await page.route("**/api/escola/fixture/admin/comunicacao/sms/manual",async route=>{
    const body=route.request().postDataJSON();calls.push(body);
    assert.ok(["search","preview","enqueue","history"].includes(body.action));
    if(body.action==="search"){
      assert.equal(body.kind,kind);
      await route.fulfill({json:{ok:true,data:{items:[{id:classroom,label:audience}]}}});
    }else if(body.action==="preview"){
      assert.equal(body.scope,direct?student:classroom);
      assert.equal(body.kind,kind);
      const total=size;
      await route.fulfill({json:{ok:true,data:{total,remaining:quota,preview:"a".repeat(64),body:"KLASSE: novo comunicado da escola. Consulte o portal.",can_send:quota===null||quota>=total}}});
    }else if(body.action==="enqueue"){
      assert.equal(body.scope,direct?student:classroom);
      if(failOnce){failOnce=false;await route.fulfill({status:503,json:{ok:false,error:"Sem confirmação. Repita o mesmo pedido."}});return;}
      await route.fulfill({json:{ok:true,data:{total:size,existing:true,id:"fixture-batch"}}});
    }else{
      await route.fulfill({json:{ok:true,data:{items:[{id:"fixture-batch",template_key:"notice",total:size,created_at:"2026-11-30T10:00:00Z",accepted:0,pending:size,uncertain:0,not_sent:0}]}}});
    }
   });
   const prefix=dir+"/sms-"+viewport.width+"-"+kind;
   await page.goto(base+"/?story=sms-composer"+(direct?"&student=1":""));
   await page.getByRole("heading",{name:"Enviar SMS",exact:true}).waitFor();
   assert.equal(calls.filter(x=>x.action==="enqueue").length,0,"no automatic enqueue");
   if(direct){
     await page.getByText("Aluno sintético com nome de teste longo",{exact:true}).waitFor();
     assert.equal(await page.getByRole("textbox",{name:"Pesquisar destinatários"}).count(),0);
   }else{
     await page.getByLabel("Destinatários",{exact:true}).selectOption(kind);
     await page.getByRole("textbox",{name:"Pesquisar destinatários"}).fill(audience);
     await page.getByRole("button",{name:"Pesquisar",exact:true}).click();
     await page.getByRole("button",{name:audience}).click();
   }
   const send=page.getByRole("button",{name:"Enviar SMS",exact:true});
   await page.getByText("O limite de consumo definido pela escola não permite este envio.",{exact:true}).waitFor();
   assert.equal(await send.isDisabled(),true);
   assert.equal(calls.filter(x=>x.action==="enqueue").length,0);
   assert.equal(await page.getByRole("dialog").count(),0);
   await geometry(page);
   await page.screenshot({path:prefix+"-quota.png",fullPage:true});
   quota=null;
   await page.getByRole("button",{name:"Actualizar disponibilidade",exact:true}).click();
   await page.getByText("KLASSE: novo comunicado da escola. Consulte o portal.",{exact:true}).waitFor();
   // Wait for the fresh, enabled estimate, rather than the old blocked one.
   await page.waitForFunction(()=>Array.from(document.querySelectorAll("button")).some(b=>b.textContent?.trim()==="Enviar SMS"&&!b.disabled));
   assert.equal(calls.filter(x=>x.action==="enqueue").length,0,"preview must never enqueue");
   assert.equal(await page.getByText("Limite da escola · restante",{exact:true}).count(),0);
   await page.getByText(size+" SMS",{exact:true}).waitFor();
   await geometry(page);
   await page.screenshot({path:prefix+"-compose.png",fullPage:true});
   assert.equal(await page.getByRole("button",{name:"Rever envio",exact:true}).count(),0);
   await send.click();
   await page.getByRole("alert").waitFor();
   assert.equal(await page.getByRole("dialog").count(),0,"no confirmation modal");
   await page.getByRole("button",{name:"Repetir pedido",exact:true}).click();
   await page.getByText(/SMS registado\(s\) na fila de processamento/).waitFor();
   const writes=calls.filter(x=>x.action==="enqueue");
   assert.equal(writes.length,2);
   assert.deepEqual(writes[0],writes[1],"retry lost immutable request identity");
   assert.equal(await page.getByRole("dialog").count(),0);
   await page.getByRole("button",{name:"Consultar histórico",exact:true}).click();
   await page.getByText(/SMS registados/).waitFor();
   await geometry(page);
   await page.screenshot({path:prefix+"-history.png",fullPage:true});
   results.push({viewport,scope:kind,requests:calls.map(x=>x.action),passed:true});
   await page.close();
  }
 }
 for(const viewport of [viewports[0],viewports[3]]){
   const page=await browser.newPage({viewport});
   let sends=0;
   await page.route("**/sms/manual",route=>{
     const {action}=route.request().postDataJSON();
     if(action==="enqueue")sends++;
     return route.fulfill({json:{ok:true,data:action==="preview"?{total:1,remaining:null,body:"Comunicado",can_send:true,preview:"a".repeat(64)}:{total:1}}});
   });
   await page.goto(base+"/?story=student-sms-dialog");
   const url=page.url();
   const trigger=page.getByRole("button",{name:"Enviar SMS",exact:true});
   await trigger.click();
   const dialog=page.getByRole("dialog");
   await dialog.getByText("Aluno sintético",{exact:true}).waitFor();
   await geometry(page);
   await dialog.getByRole("button",{name:"Enviar SMS",exact:true}).click();
   await page.getByText("SMS registado na fila.",{exact:true}).waitFor();
   await dialog.waitFor({state:"hidden"});
   await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==="Enviar SMS");
   assert.equal(page.url(),url);
   assert.equal(sends,1);
   await page.close();
 }
 await writeFile(dir+"/sms-composer-results.json",JSON.stringify(results,null,2)+"\n");
 console.log("PASS: "+results.length+" SMS composer scenarios; no overflow, one-click send, no confirmation modal, quota guard, stable retry, actor history.");
}finally{await browser.close();}
