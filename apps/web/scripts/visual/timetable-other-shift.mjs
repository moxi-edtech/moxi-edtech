import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const base=process.env.PEDAGOGICAL_BASE_URL||"http://127.0.0.1:4178";
const url=(extra="")=>`${base}/?module=quadro&role=academic&q=teste&joint=outro-turno&turmaId=00000000-0000-4000-8000-000000000001${extra}`;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
const outro=/^Aula fora do horário$/;
try{
 // Intervalo: uma linha baixa; a hora só se repete no dia em que é diferente.
 {const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(12000);await page.goto(url("&intervalo"));
  const pausa=dia=>page.getByRole("button",{name:new RegExp("^Mover intervalo de "+dia)});await pausa("Segunda").waitFor();
  assert.deepEqual(await Promise.all(["Segunda","Sexta"].map(async dia=>(await pausa(dia).textContent()).trim())),["Intervalo","09:30–09:45 · Intervalo"]);
  const linha=await pausa("Segunda").evaluate(node=>{const cell=node.closest(".border-r"),handle=cell.querySelector("button");return{cell:cell.scrollWidth<=cell.clientWidth,lado:Math.abs(handle.getBoundingClientRect().top-node.getBoundingClientRect().top)<2};});
  assert.deepEqual(linha,{cell:true,lado:true});
  if(process.env.EVIDENCE_DIR)await page.screenshot({path:process.env.EVIDENCE_DIR+"/intervalo.png"});await page.close();}
 await Promise.all([1440,390].map(async width=>{
  const page=await browser.newPage({viewport:{width,height:width===390?844:1000},hasTouch:width===390});
  page.setDefaultTimeout(12000);const erros=[];page.on("pageerror",e=>erros.push(e.message));
  const shot=name=>process.env.EVIDENCE_DIR?page.screenshot({path:`${process.env.EVIDENCE_DIR}/outro-turno-${name}-${width}.png`,fullPage:true}):null;
  const estado=()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem("outro")??"null"));
  const cell=key=>page.locator(`[data-timetable-slot="${key}"]`);
  const dia=async nome=>{if(width===390)await page.getByRole("button",{name:nome,exact:true}).click();};
  const guardado=slot=>page.waitForFunction(id=>JSON.parse(sessionStorage.getItem("outro")??"null")?.items.some(i=>i.slot_id===id),slot);
  await page.goto(url());await cell("Segunda-tempo-1").waitFor();
  const pegar=async nome=>page.getByRole("button",{name:new RegExp("^"+nome)}).first().click();
  // Em repouso só existe a manhã da turma.
  assert.equal(await page.locator("[data-shift-section]").count(),0);assert.equal(await page.getByRole("button",{name:outro}).count(),width===390?1:0);
  // Matemática, uma disciplina comum: a aula da manhã fica e outra vai para a tarde.
  const math="00000000-0000-4000-8000-000000000004",telemovel=width===390;
  const colocar=async(diaNome,key,slot)=>{
   if(!telemovel&&!await page.locator('[data-discipline-card][aria-pressed="true"]').count())await pegar("Matemática");
   if(await page.getByRole("button",{name:outro}).count())await page.getByRole("button",{name:outro}).click();
   await dia(diaNome);await cell(key).waitFor();
   if(telemovel)await cell(key).locator("select").selectOption(math);else await cell(key).getByRole("button").first().click();
   await guardado(slot);
  };
  await colocar("Quarta","Quarta-tarde-13:00-13:45",`novo-3-13:00-${math}`);
  await page.locator("[data-shift-section]",{hasText:"Tarde"}).waitFor();await shot("aberto");
  let e=await estado();
  assert.deepEqual(e.pedidos.map(p=>[p.subjectId,p.day,p.start,p.end,p.shift]),[[math,3,"13:00","13:45","tarde"]]);
  assert.ok(e.items.some(i=>i.slot_id==="m1a"&&i.disciplina_id===math),"a aula da manhã fica");
  if(telemovel){
   const caixas=await cell("Quarta-tarde-13:00-13:45").locator("[data-day-actions] button").evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height};}));
   assert.equal(caixas.length,2);const [m,j]=caixas;
   assert.equal(m.h,j.h,"botões com a mesma altura");assert.ok(m.h>=44);
   assert.ok(m.y===j.y?j.x-(m.x+m.w)>=8:j.y-(m.y+m.h)>=8,"botões com espaço entre si");
  }
  // Ao sábado, com as horas da própria turma.
  await colocar("Sábado","Sábado-tempo-1",`novo-6-08:00-${math}`);
  e=await estado();assert.equal(e.pedidos.length,2);assert.equal(e.items.length,3);
  // Largada a disciplina, ficam só as linhas com aula.
  if(telemovel)await page.reload();else{
   // Depois de gravar, o foco volta à disciplina na mão e o Esc larga-a.
   await page.waitForFunction(()=>document.activeElement?.matches('[data-discipline-card][aria-pressed="true"]'));
   await page.keyboard.press("Escape");await page.locator('[data-timetable-slot*="-tarde-13:45"]').first().waitFor({state:"detached"});
  }await dia("Quarta");
  await page.locator("[data-shift-section]").waitFor();
  assert.equal(await page.locator('[data-timetable-slot*="-tarde-13:45"]').count(),0);
  assert.equal(await cell("Quarta-tarde-13:00-13:45").count(),1);await shot("repouso");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"sem corte horizontal");
  // Reabrir mostra o mesmo quadro.
  await page.reload();await cell("Segunda-tempo-1").waitFor();await dia("Quarta");await page.locator('[data-timetable-slot="Quarta-tarde-13:00-13:45"][aria-label*="Matemática"]').waitFor();
  assert.deepEqual(erros,[]);await page.close();
  // Recusa do servidor: diz porquê e não deixa aula fantasma.
  const recusa=await browser.newPage({viewport:{width:1440,height:1000}});recusa.setDefaultTimeout(12000);
  await recusa.goto(url("&falha=1"));await recusa.locator('[data-timetable-slot="Segunda-tempo-1"]').waitFor();
  await recusa.getByRole("button",{name:/^Matemática/}).first().click();await recusa.getByRole("button",{name:outro}).click();
  await recusa.locator('[data-timetable-slot="Segunda-tarde-13:00-13:45"]').getByRole("button").first().click();
  await recusa.getByText("O quadro está a ser alterado. Tente novamente.").waitFor();
  assert.equal((await recusa.evaluate(()=>JSON.parse(sessionStorage.getItem("outro")))).items.length,1);
  await recusa.close();
  // Por demanda: a escola nunca configurou a tarde e a hora é escrita no momento.
  const livre=await browser.newPage({viewport:{width,height:width===390?844:1000},hasTouch:width===390});livre.setDefaultTimeout(12000);
  await livre.goto(url("&sem-tarde=1"));await livre.locator('[data-timetable-slot="Segunda-tempo-1"]').waitFor();
  const ef="00000000-0000-4000-8000-000000000003",form=livre.locator("[data-outside-time]");
  const itens=()=>livre.evaluate(()=>JSON.parse(sessionStorage.getItem("outro")??"null"));
  assert.equal(await form.count(),0);
  if(!telemovel)await livre.locator("[data-discipline-card]",{hasText:"Educação Física"}).click();
  await livre.getByRole("button",{name:outro}).click();await form.waitFor();
  if(telemovel)await form.getByLabel("Disciplina").selectOption(ef);else assert.equal(await form.getByLabel("Disciplina").count(),0,"já está na mão");
  assert.equal(await livre.locator("[data-window-target]").count(),0,"sem contornos quando todos os tempos servem");
  const larguras=await form.locator('input[type="time"]').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().width));
  assert.ok(larguras.every(w=>w>=(telemovel?140:100)),"a hora lê-se inteira");
  // Em cima de uma aula da turma: diz qual e não pede nada ao servidor.
  await form.getByLabel("Dia").selectOption("1");await form.getByLabel("Início").fill("08:15");
  assert.equal(await form.getByLabel("Fim").inputValue(),"09:00","sugere a duração habitual");
  await form.getByRole("button",{name:"Colocar"}).click();await form.getByText("A turma já tem Matemática às 08:00.").waitFor();
  assert.equal((await itens())?.pedidos.length??0,0);
  await form.getByLabel("Dia").selectOption("5");await form.getByLabel("Início").fill("15:30");await form.getByLabel("Fim").fill("20:00");
  await form.getByText("Uma aula pode ter até 4 horas.").waitFor();assert.ok(await form.getByRole("button",{name:"Colocar"}).isDisabled());
  await form.getByLabel("Fim").fill("17:00");
  if(process.env.EVIDENCE_DIR){await form.scrollIntoViewIfNeeded();await livre.screenshot({path:`${process.env.EVIDENCE_DIR}/fora-do-horario-${width}.png`});}
  await form.getByRole("button",{name:"Colocar"}).click();
  await livre.waitForFunction(()=>JSON.parse(sessionStorage.getItem("outro")??"null")?.items.some(i=>i.slot_id.startsWith("novo-5-15:30")));
  const criado=await itens();
  assert.deepEqual(criado.pedidos.map(p=>[p.subjectId,p.day,p.start,p.end,p.shift]),[[ef,5,"15:30","17:00","tarde"]]);
  assert.equal(criado.items.length,2,"a aula da manhã fica");
  if(telemovel)await livre.getByRole("button",{name:"Sexta",exact:true}).click();
  await livre.locator('[data-timetable-slot="Sexta-tarde-15:30-17:00"][aria-label*="Educação Física"]').waitFor();
  await livre.getByText("2/11 tempos",{exact:true}).first().waitFor();
  assert.ok(await livre.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"sem corte horizontal");
  await livre.close();
  console.log(`timetable-other-shift ${width} PASS`);
 }));
}finally{await browser.close();}
