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
  else if(q.get("kind")==="course"){destinationReads++;body={...base,items:[{id:source,nome:"CIE-11-T-A",curso_id:courseA,curso_nome:"Ciências",turno:"T"},{id:target,nome:"HUM-11-T-B",curso_id:courseB,curso_nome:"Humanidades",turno:"T"}]};}
  else assert.fail("Unintended academic API "+url.pathname);
  await r.fulfill({json:body});
 });
 await page.goto(fixture);
 await page.getByRole("button",{name:"Mudar curso",exact:true}).click();
 const dialog=page.getByRole("dialog",{name:"Mudar curso"});
 await dialog.waitFor();await dialog.locator("option[value='"+target+"']").waitFor({state:"attached"});
 await dialog.getByLabel("Nova Turma").selectOption(target);
 assert.match(await dialog.locator("option[value='"+target+"']").innerText(),/Humanidades/);
 await dialog.getByText(width===390?"14 avaliações aproveitadas · 4 preservadas no histórico":"0 avaliações aproveitadas · 0 preservadas no histórico",{exact:true}).waitFor();
 assert.equal(await dialog.getByText("Histórico académico por conciliar",{exact:true}).count(),0);
 assert.equal((await dialog.locator("option[value='"+target+"']").innerText()).match(/Tarde/g)?.length,1);
 await dialog.getByPlaceholder("Explique o motivo (mínimo 10 caracteres)").fill("Correcção da matrícula");
 const review=dialog.getByRole("button",{name:"Rever mudança de curso",exact:true});
 assert.equal(await review.isEnabled(),false);
 await dialog.getByLabel("Confirmo aproveitar as notas equivalentes, preservar as restantes no histórico e manter as mensalidades.").check();
 await review.click();assert.equal(writes.length,0);
 await dialog.getByRole("button",{name:"Confirmar mudança de curso",exact:true}).click();
 await page.getByText("Matrícula actualizada.",{exact:true}).waitFor();
 assert.deepEqual(writes,[{action:"transfer",year,student,source,target,kind:"course",revision,reason:"Correcção da matrícula",confirm:true}]);
 assert.equal(destinationReads,1,"one destination list per opened modal");
 assert.deepEqual(errors,[]);
 await page.close();console.log("PASS mock transport, real components and confirmation, viewport",width);
}
 const page=await browser.newPage();await page.route("**/api/escolas/**",r=>r.fulfill({json:{ok:true,ready:true,course_ready:false}}));
 await page.goto(fixture); await page.getByRole("button",{name:"Alterar turma",exact:true}).waitFor();
 assert.equal(await page.getByRole("button",{name:"Mudar curso",exact:true}).count(),0);
 console.log("PASS course action unavailable for unauthorised role");
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
