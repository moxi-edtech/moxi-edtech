import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const url=(process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006")+"/timetable-week-cell.html?vazio&ocupacao";
const turmaA="Ciências Económico-Jurídicas — 11ª Classe — Turma A (Manhã)",turmaB="Ciências Humanas — 11ª Classe — Turma C (Manhã)";
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:process.env.EVIDENCE_DIR?2:1});
 page.setDefaultTimeout(10000);
 const shot=name=>process.env.EVIDENCE_DIR?page.screenshot({path:`${process.env.EVIDENCE_DIR}/${name}.png`}):null;
 await page.goto(url);
 const slot=key=>page.locator(`[data-timetable-slot="${key}"]`);
 const grid=async()=>JSON.parse(await page.getByTestId("grid").textContent());
 const card=i=>page.locator("[data-discipline-card]").nth(i);
 const busy=page.locator("[data-teacher-busy]");
 await slot("Segunda-tempo-1").waitFor();
 assert.equal(await busy.count(),0,"sem disciplina na mão o quadro fica limpo");

 // Outra disciplina: os tempos do professor ficam vazios e apagados, sem texto à vista.
 const notice=page.locator("[data-teacher-notice]");
 await card(0).click();
 assert.equal(await busy.count(),2);assert.equal(await slot("Segunda-tempo-1").getByRole("button").count(),0,"não oferece colocar");
 assert.equal(await notice.count(),0,"sem tentativa não há aviso");
 await shot("ocupado");
 // Preencher salta os tempos ocupados.
 await page.getByRole("button",{name:/^Preencher tempos livres/}).click();
 await page.getByRole("button",{name:/^Aplicar/}).click();
 const filled=await grid();
 assert.ok(Object.values(filled).includes("d0"));
 assert.ok(!filled["Segunda-tempo-1"]&&!filled["Terça-tempo-1"],"preenchimento não cria choque");

 // Tentar por qualquer caminho avisa, não coloca, e a disciplina continua na mão.
 const said=async(day,why)=>{await notice.waitFor();assert.match(await notice.textContent(),new RegExp("já dá aula à 11ª Turma A"+day+", neste horário\\."),why);assert.equal(await notice.count(),1);};
 await page.goto(url);await card(0).click();
 await slot("Terça-tempo-1").click();await said("Terça","clique");
 assert.ok(!(await grid())["Terça-tempo-1"]);assert.equal(await card(0).getAttribute("aria-pressed"),"true");
 const inside=await notice.evaluate(node=>{const b=node.getBoundingClientRect(),c=document.querySelector('[data-timetable-slot="Terça-tempo-1"]').getBoundingClientRect();return b.left>=c.left&&b.right<=c.right&&b.top>=c.top-14&&b.bottom<=c.bottom+14&&node.scrollWidth<=node.clientWidth;});
 assert.ok(inside,"o aviso cabe na hora tentada e não tapa as outras");
 await shot("aviso");
 await page.keyboard.press("Escape");assert.equal(await notice.count(),0);assert.equal(await card(0).getAttribute("aria-pressed"),"true","Esc fecha só o aviso");
 await slot("Terça-tempo-1").focus();await page.keyboard.press("Enter");await said("Terça","teclado");
 // Outra hora livre: fecha o aviso e coloca no mesmo clique.
 await slot("Terça-tempo-2").getByRole("button",{name:/^Colocar/}).click();
 assert.equal(await notice.count(),0);assert.equal((await grid())["Terça-tempo-2"],"d0");
 // Arrastar da lista e mover uma aula já colocada.
 await page.keyboard.press("Escape");
 const drag=async(from,key)=>{const a=await from.boundingBox(),b=await slot(key).boundingBox();
  await page.mouse.move(a.x+20,a.y+12);await page.mouse.down();await page.mouse.move(b.x+b.width/2,b.y+30,{steps:12});await page.waitForTimeout(80);await page.mouse.up();};
 const before=await grid();
 await drag(card(0),"Segunda-tempo-1");await said("Segunda","arrastar");assert.deepEqual(await grid(),before);
 await page.waitForTimeout(400);
 await drag(slot("Terça-tempo-2").locator("[aria-roledescription=draggable]"),"Segunda-tempo-1");await said("Segunda","mover");assert.deepEqual(await grid(),before);
 await page.waitForTimeout(400);
 // Por dia, no telemóvel: a mesma regra e o mesmo texto.
 await page.setViewportSize({width:390,height:844});await page.getByRole("button",{name:"Por dia"}).click();await page.getByRole("button",{name:"Segunda",exact:true}).click();
 await slot("Segunda-tempo-1").locator("select").selectOption("d0");await said("Segunda","por dia");
 assert.equal(await slot("Segunda-tempo-1").locator("select").inputValue(),"");
 await shot("aviso-telemovel");
 await page.setViewportSize({width:1440,height:1000});

 // Um choque que já estava no quadro: contorno e ícone; o texto lê-se ao abrir a aula e a linha não cresce.
 await page.goto(url+"&choque");
 const clash=slot("Terça-tempo-1");await clash.getByLabel("Conflito").waitFor();
 assert.equal(await clash.getByText("já dá aula").count(),0);
 const heights=await Promise.all(["Terça-tempo-1","Terça-tempo-2"].map(key=>slot(key).evaluate(node=>Math.round(node.getBoundingClientRect().height))));
 assert.equal(heights[0],heights[1],"o choque não estica a linha");
 await clash.getByRole("button",{name:/^Acções da aula/}).click();
 assert.match(await page.locator("[data-lesson-conflict]").textContent(),/já dá aula à 11ª Turma A\. Terça, neste horário\./);
 await shot("choque");

 // Mesma disciplina: juntar, num só clique.
 await page.goto(url);await card(1).click();
 assert.equal(await busy.count(),0);
 const join=slot("Segunda-tempo-1").getByRole("button",{name:"Juntar com "+turmaB});
 await join.waitFor();
 assert.ok(await join.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&node.scrollHeight<=node.clientHeight+1),"nome completo sem corte");
 await shot("juntar");
 await join.click();
 assert.equal((await grid())["Segunda-tempo-1"],"d1");
 assert.equal(await slot("Segunda-tempo-1").getByLabel("Conflito").count(),0,"ligada deixa de ser choque");
 await shot("juntada");

 // A lista de escrita diz o mesmo.
 await page.goto(url);await slot("Segunda-tempo-1").focus();await page.keyboard.type("m");
 await page.locator("[role=option]").filter({hasText:"Matemática"}).getByText("Juntar com "+turmaB).waitFor();
 await shot("lista");
 await page.keyboard.press("Enter");
 assert.equal((await grid())["Segunda-tempo-1"],"d1");
 console.log("timetable-teacher-busy PASS");
}finally{await browser.close();}
