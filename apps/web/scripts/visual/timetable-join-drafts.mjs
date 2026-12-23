import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const base=process.env.PEDAGOGICAL_BASE_URL||"http://127.0.0.1:4178";
// Os pedidos sobrevivem à recarga; ler durante a navegação não é uma falha.
async function pedidos(page,total){
 for(let i=0;i<50;i++){
  const rows=await page.evaluate(()=>JSON.parse(sessionStorage.getItem("rascunho")??"null")?.pedidos??[]).catch(error=>{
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
  await page.goto(base+"/?module=turmas&role=academic&q=teste&joint=rascunho");
  const editor=page.getByRole("dialog").first(),cell=editor.locator("[data-timetable-slot]").first();
  const abrir=async()=>{if(!await editor.isVisible())await page.getByRole("button",{name:"Horário de 10.ª A",exact:true}).click();await cell.waitFor();};
  const accao=async name=>{const menu=cell.getByRole("button",{name:/^Acções da aula/});if(await menu.count())await menu.click();
   await editor.getByRole("button",{name}).first().click();};
  const juntar=async()=>{
   await accao("Juntar com outra turma");
   const panel=editor.getByRole("region",{name:"Juntar com outra turma"});
   // Nada publicado, e mesmo assim pode escolher. A que muda de hora diz para onde.
   await panel.getByRole("checkbox",{name:/Ciências Humanas/}).check();
   await panel.getByRole("checkbox",{name:/Ciências Económicas/}).check();
   assert.match(await panel.innerText(),/Quarta[\s\S]*→ Segunda/);
   assert.match(await panel.locator("[data-joint-blocked-peers]").innerText(),/Artes Visuais[\s\S]*Professor diferente/);
   assert.doesNotMatch(await panel.innerText(),/por publicar|Publique primeiro/i);
   await panel.getByRole("combobox",{name:"Sala"}).fill("Pavilhão B");
   assert.ok(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1),"sem corte horizontal");
   if(process.env.EVIDENCE_DIR)await page.screenshot({path:`${process.env.EVIDENCE_DIR}/rascunho-juntar-${width}.png`});
   await panel.getByRole("button",{name:"Juntar 2 turmas"}).click();
   await panel.waitFor({state:"hidden"});
  };
  await abrir();await juntar();
  const [sala,junta]=await pedidos(page,2);
  assert.equal(sala[0],"salas");
  assert.equal(junta[1].acao,"rascunho_juntar");
  assert.equal(junta[1].sala_id,"00000000-0000-4000-8000-000000000012");
  assert.deepEqual(junta[1].turmas.map(t=>t.from_slot_id),[null,"00000000-0000-4000-8000-000000000005"],"a segunda turma muda de hora");
  assert.equal(Object.keys(junta[1].revisoes).length,3,"cada turma vai com a revisão vista");
  await abrir();await cell.getByText(/Aula conjunta/).first().waitFor();
  // Uma aula conjunta não se move só nesta turma: o botão nem aparece.
  assert.equal(await cell.getByRole("button",{name:"Mover aula"}).count(),0);
  // Uma turma por linha; o turno só apareceria se fosse outro.
  await cell.locator("[data-joint-names] li",{hasText:"10.ª C"}).waitFor();
  assert.deepEqual(await cell.locator("[data-joint-names] li").allInnerTexts(),["10.ª B · Ciências Humanas","10.ª C · Ciências Económicas"]);
  // Mudar só a sala, no mesmo painel, sem escolher mais ninguém.
  const menu=cell.getByRole("button",{name:/^Acções da aula/});
  let feitos=2;
  if(await menu.count()){
   await accao("Editar em todas as turmas");
   const panel=editor.getByRole("region",{name:"Juntar com outra turma"});
   await panel.getByText(/Já juntas: 10.ª B/).waitFor();
   await panel.getByRole("combobox",{name:"Sala"}).fill("auditório");
   await panel.getByRole("button",{name:"Mudar sala"}).click();
   const [,body]=(await pedidos(page,++feitos)).at(-1);
   assert.deepEqual([body.acao,body.turmas,body.sala_id],["rascunho_juntar",[],"00000000-0000-4000-8000-000000000003"]);
   await panel.waitFor({state:"hidden"});await abrir();
  }
  // Separar é um toque, sem janela.
  await accao(/^Separar/);
  assert.equal((await pedidos(page,++feitos)).at(-1)[1].acao,"rascunho_separar");
  await abrir();await cell.getByText(/Aula conjunta/).first().waitFor({state:"hidden"});
  // Rede lenta: enquanto os nomes não chegam, nada de «Nome não definido», e a pergunta espera por eles.
  await page.evaluate(()=>sessionStorage.setItem("nomes-lentos","1"));
  await juntar();feitos=(await pedidos(page,feitos+1)).length;
  await abrir();await cell.getByText(/Aula conjunta/).first().waitFor();
  assert.doesNotMatch(await cell.innerText(),/Nome não definido/);
  // Publicar a turma: das outras sai só a disciplina junta, e isso é dito antes.
  await editor.getByRole("button",{name:"Publicar horário",exact:true}).click();
  const aviso=page.getByRole("dialog").filter({hasText:"Publicar horário?"}).last();
  await aviso.getByText(/Também sai/).waitFor();
  const texto=await aviso.innerText();
  assert.match(texto,/10.ª B[^\n]*: só Matemática/);assert.match(texto,/10.ª C[^\n]*: só Matemática/);
  if(process.env.EVIDENCE_DIR)await page.screenshot({path:`${process.env.EVIDENCE_DIR}/rascunho-publicar-${width}.png`});
  await aviso.getByRole("button",{name:"Publicar horário",exact:true}).click();
  const rows=await pedidos(page,feitos+1);
  assert.equal(rows.length,feitos+1,"uma só publicação");
  assert.equal(rows.at(-1)[1].acao,"rascunho_publicar");assert.equal(Object.keys(rows.at(-1)[1].revisoes).length,3);
  // Relido do servidor: publicado, e a aula continua junta.
  await page.waitForTimeout(500);await abrir();
  await cell.getByText(/Aula conjunta/).first().waitFor();
  assert.doesNotMatch(await editor.innerText(),/Nunca publicado|rascunho guardado/);
  console.log("timetable-join-drafts",width,"PASS");
  await page.close();
 }
}finally{await browser.close();}
