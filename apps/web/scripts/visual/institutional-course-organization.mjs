import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const fixture="http://127.0.0.1:6006/course-organization.html";
const ids=Array.from({length:8},(_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,"0")}`);
const [school,student,year,matricula,source,target,courseA,courseB]=ids;
const revision="a".repeat(32);
const base={ok:true,matricula_id:matricula,turma_atual_id:source,ano_letivo_id:year,ano_letivo:2026};
const plan={...base,target_turma_id:target,allow:true,revision,requer_confirmacao_historico:true,avisos:["Preservar o histórico"],vagas_restantes:62,lotada:false,mudanca_turno:false,
 course_reconciliation:{session_id:year,revision,equivalent_count:14,history_only_count:4,finance_count:11,conclusions_count:10,grades:[{discipline_name:"Português",component:"MAC",disposition:"equivalent"}]}};
const item=(id,nome,curso_nome,kind)=>({id,nome,turma_codigo:null,turno:"T",ano_letivo:2026,curso_nome,classe_nome:"11.ª Classe",classe_num:11,vagas:62,kind});
(async()=>{
const browser=await chromium.launch({headless:true});
try{
for(const width of [390,1280]){
 const page=await browser.newPage({viewport:{width,height:844}}); const errors=[],writes=[]; let destinationReads=0;
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/api/escolas/**",async r=>{
  const url=new URL(r.request().url()); const q=url.searchParams;let body;
  if(r.request().method()==="POST"){writes.push(r.request().postDataJSON());body={ok:true,transferred:1,matricula_id:matricula,target_turma_id:target};}
  else if(q.get("ready")==="1")body={ok:true,ready:true,course_ready:true};
  else if(q.get("history")==="1")body={ok:true,has_more:false,items:[]};
  else if(q.get("kind")==="course"&&q.get("target")===target)body=width===390?plan:{...plan,course_reconciliation:{...plan.course_reconciliation,equivalent_count:0,history_only_count:0,grades:[]}};
  else if(q.get("kind")==="correction"&&!q.has("target")){destinationReads++;body={...base,items:[item(source,"CIE-11-T-A","Ciências","current"),item(target,"HUM-11-T-B","Humanidades","course")]};}
  else assert.fail("Unintended academic API "+url.pathname);
  await r.fulfill({json:body});
 });
 await page.goto(fixture);
 await page.getByRole("button",{name:"Corrigir matrícula",exact:true}).click();
 const dialog=page.getByRole("dialog",{name:"Corrigir matrícula"});
 await dialog.waitFor();await dialog.locator("option[value='"+target+"']").waitFor({state:"attached"});
 await dialog.getByLabel("Turma certa").selectOption(target);
 const option=await dialog.locator("option[value='"+target+"']").innerText();
 assert.match(option,/Humanidades/);assert.equal(option.match(/Tarde/g)?.length,1);
 await dialog.getByText(width===390?"14 notas passam para o novo curso e 4 ficam no histórico do aluno.":"0 notas passam para o novo curso e 0 ficam no histórico do aluno.",{exact:true}).waitFor();
 await dialog.getByLabel("Motivo").fill("Correcção da matrícula");
 const save=dialog.getByRole("button",{name:"Corrigir matrícula",exact:true});
 assert.equal(await save.isEnabled(),false);assert.equal(writes.length,0);
 await dialog.getByLabel(/Confirmo a mudança/).check();
 await save.click();
 await page.getByText("Matrícula corrigida.",{exact:true}).waitFor();
 assert.deepEqual(writes,[{action:"transfer",year,student,source,target,kind:"course",revision,reason:"Correcção da matrícula",confirm:true}]);
 assert.equal(destinationReads,1,"one destination list per opened modal");
 assert.deepEqual(errors,[]);
 await page.close();console.log("PASS mock transport, real components and confirmation, viewport",width);
}
 const page=await browser.newPage();const writes=[];await page.route("**/api/escolas/**",r=>{
  const q=new URL(r.request().url()).searchParams;if(r.request().method()==="POST")writes.push(1);
  return r.fulfill({json:q.has("kind")?{...base,items:[item(source,"CIE-11-T-A","Ciências","current"),item(target,"HUM-11-T-B","Humanidades","course_denied")]}:{ok:true,ready:true,course_ready:false}});
 });
 await page.goto(fixture); await page.getByRole("button",{name:"Corrigir matrícula",exact:true}).click();
 const dialog=page.getByRole("dialog",{name:"Corrigir matrícula"});
 await dialog.getByLabel("Turma certa").selectOption(target);
 await dialog.getByText(/é feita pela Direcção/).waitFor();
 assert.equal(await dialog.getByRole("button",{name:"Corrigir matrícula",exact:true}).isEnabled(),false);assert.equal(writes.length,0);
 console.log("PASS course action unavailable for unauthorised role");
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
