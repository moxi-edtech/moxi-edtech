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
// Aqui, gravar recarrega a página inteira: se apanhar essa recarga a meio, repete.
async function recarregarCom(page,chave){
 for(let i=0;;i++)try{
  await page.evaluate(key=>sessionStorage.setItem(key,"1"),chave);
  await page.waitForTimeout(400);await page.reload();return;
 }catch(error){if(i>=5||!/context was destroyed|navigation|ERR_ABORTED/i.test(error.message))throw error;await page.waitForLoadState();}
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
   assert.equal(await panel.getByText(/Artes Visuais/).count(),0,"turmas incompatíveis não aparecem");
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
  await page.close();
  // Horário novo: juntar logo depois de pôr a aula guarda primeiro, sem beco sem saída.
  const novo=await browser.newPage({viewport:{width,height:width===390?844:1000}});novo.setDefaultTimeout(10000);
  await novo.addInitScript(()=>sessionStorage.setItem("horario-novo","1"));
  await novo.goto(base+"/?module=turmas&role=academic&q=teste&joint=rascunho");
  const quadro=novo.getByRole("dialog").first(),tempo=quadro.locator("[data-timetable-slot]").first();
  const abrirNovo=async()=>{await novo.getByRole("button",{name:"Horário de 10.ª A",exact:true}).click();await tempo.waitFor();};
  await abrirNovo();
  if(width===390)await tempo.locator("select").first().selectOption({label:"Matemática"});
  else{await quadro.locator("[data-discipline-card]",{hasText:"Matemática"}).click();await tempo.click();await novo.keyboard.press("Escape");}
  await tempo.getByRole("button",{name:/^Acções da aula|^Juntar com outra turma/}).first().waitFor();
  const accoes=tempo.getByRole("button",{name:/^Acções da aula/});if(await accoes.count())await accoes.click();
  await quadro.getByRole("button",{name:"Juntar com outra turma"}).first().click();
  const painel=quadro.getByRole("region",{name:"Juntar com outra turma"});
  await painel.getByRole("checkbox",{name:/Ciências Humanas/}).check();
  await painel.getByRole("button",{name:"Juntar",exact:true}).click();
  const gravados=await pedidos(novo,2);
  assert.deepEqual([gravados[0][0],gravados[1][1].acao],["quadro","rascunho_juntar"],"guarda e só depois junta");
  // A leitura das turmas juntas falha ao abrir: nunca publicar esta turma sozinha.
  await recarregarCom(novo,"leitura-falha");await abrirNovo();
  await tempo.getByRole("button",{name:/^Acções da aula|^Juntar com outra turma/}).first().waitFor();
  const antes=(await pedidos(novo,2)).length,publicar=quadro.getByRole("button",{name:"Publicar horário",exact:true});
  await publicar.click();await novo.getByText("Não foi possível consultar as turmas juntas.").first().waitFor();
  assert.equal((await pedidos(novo,antes)).length,antes,"não publica às cegas");
  await novo.evaluate(()=>sessionStorage.removeItem("leitura-falha"));await publicar.click();
  const confirmar=novo.getByRole("dialog").filter({hasText:"Publicar horário?"}).last();
  await confirmar.getByText(/10.ª B[^\n]*: só Matemática/).first().waitFor();
  await confirmar.getByRole("button",{name:"Publicar horário",exact:true}).click();
  assert.equal((await pedidos(novo,antes+1)).at(-1)[1].acao,"rascunho_publicar");
  await novo.close();
  // Juntou, mas a releitura falhou: o painel sai e o quadro pode ser recuperado.
  const falha=await browser.newPage({viewport:{width,height:width===390?844:1000},hasTouch:width===390});falha.setDefaultTimeout(10000);
  await falha.goto(base+"/?module=quadro&role=academic&q=teste&joint=rascunho&turmaId=00000000-0000-4000-8000-000000000001");
  const aula=falha.locator("[data-timetable-slot]").first();await aula.waitFor();
  const menuAula=aula.getByRole("button",{name:/^Acções da aula/});if(await menuAula.count())await menuAula.click();
  await falha.getByRole("button",{name:"Juntar com outra turma"}).first().click();
  const preso=falha.getByRole("region",{name:"Juntar com outra turma"});
  await preso.getByRole("checkbox",{name:/Ciências Humanas/}).check();
  await falha.evaluate(()=>sessionStorage.setItem("quadro-falha","1"));
  await preso.getByRole("button",{name:"Juntar",exact:true}).click();
  await falha.getByText("Quadro indisponível.").first().waitFor();await preso.waitFor({state:"hidden"});
  await falha.evaluate(()=>sessionStorage.removeItem("quadro-falha"));
  const recuperar=falha.getByRole("button",{name:"Recuperar alterações"}).first();
  if(!await recuperar.isVisible())await falha.getByText("Ferramentas",{exact:true}).first().click();
  await recuperar.click();await aula.getByText(/Aula conjunta/).first().waitFor();
  console.log("timetable-join-drafts",width,"PASS");
  await falha.close();
 }
}finally{await browser.close();}
