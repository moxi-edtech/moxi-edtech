import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const base=process.env.PEDAGOGICAL_BASE_URL||"http://127.0.0.1:4178";
const url=name=>`${base}/?module=${name}&role=academic&q=teste&joint=rascunho`;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
 for(const width of [1440,390]){
  const vistos={};
  const entradas={
   // Lista de turmas da página "Quadro": a lista fica montada por baixo.
   quadro:async page=>{await page.goto(url("quadro"));await page.getByRole("button",{name:"Continuar"}).first().click();},
   "quadro directo":page=>page.goto(url("quadro")+"&turmaId=00000000-0000-4000-8000-000000000001"),
   secretaria:page=>page.goto(url("horario-secretaria")),
   turmas:async page=>{await page.goto(url("turmas"));await page.getByRole("button",{name:"Horário de 10.ª A",exact:true}).click();},
   pendentes:async page=>{await page.goto(url("horarios-pendentes"));await page.getByRole("button",{name:"Continuar"}).first().click();},
  };
  await Promise.all(Object.entries(entradas).map(async([nome,abrir])=>{
   const page=await browser.newPage({viewport:{width,height:width===390?844:1000}});
   page.setDefaultTimeout(12000);
   const erros=[];page.on("pageerror",error=>erros.push(error.message));
   await abrir(page);
   const slots=page.locator("[data-timetable-slot]");await slots.first().waitFor();
   assert.equal(await page.locator("fieldset:has([data-timetable-slot])").count(),1,nome+": um só quadro");
   await page.getByRole("button",{name:/^Publicar/}).first().waitFor();
   assert.equal(await page.getByText(/Fixture sem contrato/).count(),0,nome);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),nome+": sem corte horizontal");
   if(process.env.EVIDENCE_DIR)await page.screenshot({path:`${process.env.EVIDENCE_DIR}/entrada-${nome.replace(" ","-")}-${width}.png`});
   vistos[nome]=await slots.evaluateAll(nodes=>nodes.map(node=>node.dataset.timetableSlot).sort());
   assert.deepEqual(erros,[],nome);
   await page.close();
  }));
  for(const nome of Object.keys(entradas))assert.deepEqual(vistos[nome],vistos.quadro,nome+": o mesmo quadro");
  console.log(`timetable-single-builder ${width} PASS`);
 }
}finally{await browser.close();}
