import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const base=(process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006")+"/timetable-week-cell.html";
const turmaB="Ciências Humanas — 11ª Classe — Turma C (Manhã)",hora=/\d{2}:\d{2}/;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:process.env.EVIDENCE_DIR?2:1});
 page.setDefaultTimeout(10000);
 const shot=name=>process.env.EVIDENCE_DIR?page.screenshot({path:`${process.env.EVIDENCE_DIR}/limpo-${name}.png`}):null;
 const slot=key=>page.locator(`[data-timetable-slot="${key}"]`),card=i=>page.locator("[data-discipline-card]").nth(i);
 const grid=async()=>JSON.parse(await page.getByTestId("grid").textContent()),log=()=>page.getByTestId("log").textContent();
 const tools=page.locator("[data-board-tools]"),remove=page.locator("[data-remove-zone]");
 const centro=async locator=>{const box=await locator.boundingBox();return [box.x+box.width/2,box.y+Math.min(box.height/2,20)];};
 const pegar=async(from,to)=>{await page.mouse.move(...await centro(from));await page.mouse.down();await page.mouse.move(...await centro(to),{steps:12});await page.waitForTimeout(100);};
 const largar=async()=>{await page.mouse.up();await page.waitForTimeout(400);};

 // As horas estão só na barra lateral.
 await page.goto(base);await slot("Segunda-tempo-1").waitFor();
 for(const text of await page.locator("[data-timetable-slot]").allInnerTexts())assert.doesNotMatch(text,hora);
 const lado=page.getByRole("button",{name:"Alterar horas: 07:30–08:15"});await lado.waitFor();
 assert.equal(await remove.count(),0,"retirar só durante o arrasto");
 await shot("semana");

 // Alterar a hora parte da barra lateral e pergunta só o dia; Esc fecha.
 await lado.click();const dias=page.locator("[data-time-days]");
 assert.equal(await dias.getByRole("button",{name:/^Editar tempo/}).count(),5);await shot("horas");
 await page.keyboard.press("Escape");assert.equal(await dias.count(),0);
 await lado.click();await dias.getByRole("button",{name:/Quarta/}).click();
 assert.equal(await log(),"time:Quarta-tempo-1");assert.equal(await dias.count(),0);

 // Um dia diferente mostra a sua hora na célula; os outros não.
 await page.goto(base+"?hora-diferente");
 assert.match(await slot("Quarta-tempo-1").innerText(),/08:00–08:45/);
 assert.doesNotMatch(await slot("Segunda-tempo-1").innerText(),hora);
 await page.getByRole("button",{name:"Alterar horas: 07:30–08:15"}).waitFor();

 // Pegar numa disciplina não move o quadro nem abre um vazio nas células.
 await page.goto(base+"?vazio&ocupacao");await slot("Quinta-tempo-3").waitFor();
 assert.equal(await tools.getByRole("button",{name:/Repetir|Preencher|que falta/}).count(),0,"nada para repetir ou preencher");
 const antes=await slot("Quinta-tempo-3").boundingBox();
 await card(2).click();
 assert.deepEqual(await slot("Quinta-tempo-3").boundingBox(),antes);
 await tools.getByRole("button",{name:/^Colocar os 5 que faltam$/}).waitFor();await shot("na-mao");
 await page.keyboard.press("Escape");

 // Sem nada na mão, o tempo livre fica vazio; "Adicionar" só com o rato ou o teclado na célula.
 const livre=slot("Quinta-tempo-3"),opacidade=()=>livre.getByRole("button").evaluate(node=>getComputedStyle(node).opacity);
 await page.mouse.move(2,2);await page.locator("h2").first().click();assert.equal(await opacidade(),"0");await shot("vazio");
 await livre.hover();assert.equal(await opacidade(),"1");await page.mouse.move(2,2);assert.equal(await opacidade(),"0");
 await livre.focus();assert.equal(await opacidade(),"1");
 await card(2).click();assert.equal(await slot("Sexta-tempo-2").getByRole("button").evaluate(node=>getComputedStyle(node).opacity),"1");await page.keyboard.press("Escape");
 // Ecrã táctil: não há rato, por isso fica visível.
 const toque=await browser.newPage({viewport:{width:1024,height:1000},hasTouch:true,isMobile:true});
 await toque.goto(base+"?vazio");await toque.getByRole("button",{name:"Semana"}).click();
 const botao=toque.locator('[data-timetable-slot="Quinta-tempo-3"]').getByRole("button");await botao.waitFor();
 assert.equal(await botao.evaluate(node=>getComputedStyle(node).opacity),"1");await toque.close();

 // Clicar e arrastar mostram as mesmas opções no mesmo tempo.
 const juntar=slot("Segunda-tempo-1").getByRole("button",{name:"Juntar com "+turmaB});
 await card(1).click();await juntar.waitFor();await page.keyboard.press("Escape");assert.equal(await juntar.count(),0);
 await pegar(card(1),slot("Segunda-tempo-1"));await juntar.waitFor();assert.equal(await remove.count(),0,"nada para retirar");await shot("arrastar");
 await largar();assert.equal((await grid())["Segunda-tempo-1"],"d1");
 assert.match(await slot("Segunda-tempo-1").innerText(),/Aula conjunta/);

 // Substituir diz o que saiu e desfaz na própria célula, das duas maneiras.
 for(const modo of ["clicar","arrastar"]){
  await page.goto(base+"?sem-conjunta");await slot("Segunda-tempo-1").waitFor();
  const inicial=await grid(),alvo=slot("Quinta-tempo-3");
  const novo=inicial["Quinta-tempo-3"]==="d3"?2:3;
  if(modo==="clicar"){await card(novo).click();await alvo.click({position:{x:4,y:4}});}else{await pegar(card(novo),alvo);await largar();}
  assert.equal((await grid())["Quinta-tempo-3"],"d"+novo,modo);
  const nota=alvo.locator("[data-placed-note]");await nota.waitFor();if(modo==="clicar")await shot("substituir");
  await nota.getByRole("button",{name:"Desfazer"}).click();assert.deepEqual(await grid(),inicial,modo);
 }

 // Retirar aparece com a aula a ser arrastada, sem empurrar o quadro.
 const inicial=await grid(),origem=slot("Quinta-tempo-3");
 const caixa=await origem.boundingBox();
 await pegar(origem.locator("[aria-roledescription=draggable]"),page.locator("[data-discipline-list]"));
 // Ao arrastar, os tempos livres dizem "Colocar aqui"; no resto, "Adicionar".
 assert.match(await slot("Sexta-tempo-6").innerText(),/Colocar aqui/);
 await remove.waitFor();assert.deepEqual(await origem.boundingBox(),caixa);await shot("retirar");
 await largar();assert.equal((await grid())["Quinta-tempo-3"],null);assert.equal(await remove.count(),0);
 await page.locator("[data-timetable-change]").getByRole("button",{name:"Desfazer"}).click();assert.deepEqual(await grid(),inicial);
 assert.match(await slot("Sexta-tempo-6").innerText(),/Adicionar/);
 console.log("timetable-clean-board PASS");
}finally{await browser.close();}
