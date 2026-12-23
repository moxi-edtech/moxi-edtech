import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const base=process.env.PEDAGOGICAL_BASE_URL||"http://127.0.0.1:4178";
// A página recarrega depois de gravar; ler durante a navegação não é uma falha.
async function pedidos(page,total){
 for(let i=0;i<50;i++){
  const rows=await page.evaluate(()=>JSON.parse(sessionStorage.getItem("varias")??"null")?.pedidos??[]).catch(error=>{
   if(/context was destroyed|navigation/i.test(error.message))return [];throw error;});
  if(rows.length>=total)return rows;
  await page.waitForTimeout(100);
 }
 throw new Error(`Esperados ${total} pedidos.`);
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
 for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:width===390?844:1000},deviceScaleFactor:process.env.EVIDENCE_DIR?2:1});
  page.setDefaultTimeout(10000);
  await page.goto(base+"/?module=turmas&role=academic&q=teste&joint=varias");
  await page.getByRole("button",{name:"Horário de 10.ª A",exact:true}).click();
  const editor=page.getByRole("dialog"),slot=editor.locator("[data-timetable-slot]").first();
  await slot.waitFor();
  const menu=slot.getByRole("button",{name:/^Acções da aula/});
  if(await menu.count())await menu.click();
  await editor.getByRole("button",{name:"Juntar com outra turma",exact:true}).first().click();
  const panel=editor.getByRole("region",{name:"Juntar com outra turma"});
  // Cursos diferentes do mesmo ano; a que não pode diz porquê.
  await panel.getByRole("checkbox",{name:/Ciências Humanas/}).check();
  await panel.getByRole("checkbox",{name:/Ciências Económicas/}).check();
  assert.match(await panel.locator("[data-joint-blocked-peers]").innerText(),/Artes Visuais[\s\S]*Professor diferente/);
  const room=panel.getByRole("combobox",{name:"Sala"});
  assert.equal(await room.inputValue(),"Sala 1");
  await room.fill("Pavilhão B");
  assert.ok(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1),"sem corte horizontal");
  if(process.env.EVIDENCE_DIR)await page.screenshot({path:`${process.env.EVIDENCE_DIR}/juntar-turmas-${width}.png`});
  await panel.getByRole("button",{name:"Juntar 2 turmas"}).click();
  await panel.waitFor({state:"hidden"});
  const requests=await pedidos(page,4);
  assert.deepEqual(requests.map(([path,body])=>[path,body.acao??null]),[["salas",null],["aulas-partilhadas","join"],["aulas-partilhadas","join"],["aulas-partilhadas","edit"]]);
  assert.equal(requests[0][1].nome,"Pavilhão B");
  assert.notEqual(requests[1][1].turma_par_id,requests[2][1].turma_par_id);
  assert.equal(requests[3][1].sala_id,"00000000-0000-4000-8000-000000000012");
  assert.equal(Object.keys(requests[3][1].revisoes).length,3,"a sala muda nas três turmas");
  // O quadro relido mostra as duas turmas juntas.
  if(!await editor.isVisible())await page.getByRole("button",{name:"Horário de 10.ª A",exact:true}).click();
  const cell=editor.locator("[data-timetable-slot]").first();
  await cell.getByText(/Aula conjunta/).first().waitFor();
  assert.match(await cell.innerText(),/10.ª B[\s\S]*10.ª C/);
  if(process.env.EVIDENCE_DIR)await page.screenshot({path:`${process.env.EVIDENCE_DIR}/juntas-${width}.png`});
  // Mudar a sala depois, também pelo nome: uma edição para as três turmas.
  const again=cell.getByRole("button",{name:/^Acções da aula/});
  if(await again.count()){
   await again.click();
   await editor.getByRole("button",{name:"Editar em todas as turmas",exact:true}).click();
   const edit=editor.getByRole("region",{name:"Editar em todas as turmas"});
   assert.equal(await edit.getByRole("combobox",{name:"Sala"}).inputValue(),"Pavilhão B");
   await edit.getByRole("combobox",{name:"Sala"}).fill("auditório");
   await edit.getByRole("button",{name:"Continuar"}).click();
   await edit.getByRole("button",{name:"Confirmar edição"}).click();
   const last=(await pedidos(page,5)).at(-1);
   assert.equal(last[1].acao,"edit");assert.equal(last[1].sala_id,"00000000-0000-4000-8000-000000000003","reutiliza a sala que já existe");
  }
  console.log("timetable-join-turmas",width,"PASS");
  await page.close();
 }
}finally{await browser.close();}
