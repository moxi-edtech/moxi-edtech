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

 // Outra disciplina: apagado com a turma onde o professor está.
 await card(0).click();
 assert.equal(await busy.count(),2);assert.equal((await busy.first().textContent()).trim(),"Na "+turmaA);
 await shot("ocupado");
 // Preencher salta os tempos ocupados.
 await page.getByRole("button",{name:/^Preencher tempos livres/}).click();
 await page.getByRole("button",{name:/^Aplicar/}).click();
 const filled=await grid();
 assert.ok(Object.values(filled).includes("d0"));
 assert.ok(!filled["Segunda-tempo-1"]&&!filled["Terça-tempo-1"],"preenchimento não cria choque");

 // Continua a ser possível colocar (os dados podem estar desactualizados), mas o choque vê-se logo.
 await page.goto(url);await card(0).click();
 await slot("Terça-tempo-1").click({position:{x:5,y:5}});
 assert.equal((await grid())["Terça-tempo-1"],"d0");
 await slot("Terça-tempo-1").getByText("Professor na "+turmaA).waitFor();

 // Mesma disciplina: juntar, num só clique.
 await page.goto(url);await card(1).click();
 assert.equal(await busy.count(),0);
 const join=slot("Segunda-tempo-1").getByRole("button",{name:"Juntar com "+turmaB});
 await join.waitFor();
 assert.ok(await join.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&node.scrollHeight<=node.clientHeight+1),"nome completo sem corte");
 await shot("juntar");
 await join.click();
 assert.equal((await grid())["Segunda-tempo-1"],"d1");
 assert.equal(await slot("Segunda-tempo-1").getByText("Professor na").count(),0,"ligada deixa de ser choque");
 await shot("juntada");

 // A lista de escrita diz o mesmo.
 await page.goto(url);await slot("Segunda-tempo-1").focus();await page.keyboard.type("m");
 await page.locator("[role=option]").filter({hasText:"Matemática"}).getByText("Juntar com "+turmaB).waitFor();
 await shot("lista");
 await page.keyboard.press("Enter");
 assert.equal((await grid())["Segunda-tempo-1"],"d1");
 console.log("timetable-teacher-busy PASS");
}finally{await browser.close();}
