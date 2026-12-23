import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const base=process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006",shots=process.env.QUICK_ENTRY_EVIDENCE_DIR;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.grantPermissions(["clipboard-read","clipboard-write"],{origin:base});
 const page=await context.newPage();page.setDefaultTimeout(8000);
 const errors=[];page.on("pageerror",error=>errors.push(error.message));
 const slot=key=>page.locator(`[data-timetable-slot="${key}"]`),notice=page.locator("[data-timetable-change]"),unknown=page.locator("[data-paste-unknown]"),entry=page.locator("[data-subject-entry] input");
 const grid=async()=>JSON.parse(await page.getByTestId("grid").textContent());
 const shot=async name=>{if(shots)await page.screenshot({path:`${shots}/${name}.png`});};
 const copy=text=>page.evaluate(value=>navigator.clipboard.writeText(value),text);
 const focused=key=>page.waitForFunction(k=>document.activeElement?.getAttribute("data-timetable-slot")===k,key);

 // Uma semana inteira só com o teclado, sem pausas e sem perder letras.
 await page.goto(base+"/timetable-week-cell.html?vazio&sem-conjunta");await slot("Segunda-tempo-1").focus();
 const typed=["port","mat","inf","cont","ed f","emp"];
 for(let day=0;day<5;day++)for(const text of typed){await page.keyboard.type(text);await page.keyboard.press("Enter");}
 const full=await grid();
 assert.equal(Object.values(full).filter(Boolean).length,30);
 for(const day of ["Segunda","Sexta"])assert.deepEqual([1,2,3,4,5,6].map(n=>full[`${day}-tempo-${n}`]),["d0","d1","d2","d3","d4","d5"]);

 // Lista visível, setas, Tab para o lado, Esc não altera, nome inexistente não entra.
 await page.goto(base+"/timetable-week-cell.html");await slot("Quinta-tempo-6").focus();const initial=await grid();
 await page.keyboard.type("e");
 const options=page.locator("[data-subject-entry]").getByRole("option");assert.equal(await options.count(),2);
 const box=await page.getByRole("listbox").boundingBox();assert.ok(box.height>80&&box.y>=0&&box.y+box.height<=1000,"lista não recortada");
 await shot("escrever");
 await page.keyboard.press("Escape");await focused("Quinta-tempo-6");assert.deepEqual(await grid(),initial);
 await page.keyboard.type("quimica");await page.keyboard.press("Enter");assert.equal(await entry.count(),1);assert.deepEqual(await grid(),initial);await page.keyboard.press("Escape");
 await page.keyboard.type("e");await page.keyboard.press("ArrowDown");await page.keyboard.press("Tab");
 assert.equal((await grid())["Quinta-tempo-6"],"d5");await focused("Sexta-tempo-6");
 await slot("Sexta-tempo-6").getByRole("button",{name:/^Adicionar/}).click();await page.locator("[data-subject-entry]").getByRole("option",{name:/Matemática/}).click();
 assert.equal((await grid())["Sexta-tempo-6"],"d1");
 // Aula conjunta não abre para escrita.
 await slot("Quarta-tempo-1").focus();await page.keyboard.type("m");assert.equal(await entry.count(),0);assert.equal(await page.locator("[data-joint-blocked]").count(),1);

 // Tabela real de Excel: título, cabeçalho, horas, intervalo, abreviaturas e um nome por esclarecer.
 await page.goto(base+"/timetable-week-cell.html?vazio");await slot("Segunda-tempo-1").waitFor();
 await copy(["HORÁRIO 12.ª A\t\t\t\t\t","Horas\t2ª Feira\t3ª Feira\t4ª Feira\t5ª Feira\t6ª Feira","07h30-08h15\tL. Port.\tMat.\tInf. Gestão\tCont. Fin.\tEd. Física","08h15-09h00\tMat.\tT.I.C.\tMat.\tEmpreend.\tLP","09h00-09h15\tINTERVALO\t\t\t\t","09h15-10h00\tT.I.C.\tL. Port.\tEd. Física\tMat.\tCont. Fin."].join("\r\n"));
 await page.getByRole("button",{name:"Colar do Excel"}).click();
 await notice.waitFor();let now=await grid();
 assert.equal(now["Quarta-tempo-1"]??null,null,"aula conjunta preservada");
 assert.equal(now["Segunda-tempo-1"],"d0");assert.equal(now["Quinta-tempo-2"],"d5");assert.equal(now["Segunda-tempo-3"]??null,null);assert.equal(now["Terça-tempo-3"],"d0");
 assert.match(await unknown.textContent(),/T\.I\.C\..*2×/);await shot("colar");
 await unknown.locator("select").selectOption("d2");now=await grid();
 assert.equal(now["Terça-tempo-2"],"d2");assert.equal(now["Segunda-tempo-3"],"d2");assert.equal(await unknown.count(),0);await shot("colado");
 await notice.getByRole("button",{name:"Desfazer"}).click();await slot("Segunda-tempo-1").focus();await page.keyboard.press("Control+z");
 assert.equal(Object.values(await grid()).filter(Boolean).length,0,"desfazer completo");
 // Bloco sem cabeçalho na célula focada, e também com a célula em escrita.
 await copy("Mat\tLP\nInf\tMat");await slot("Terça-tempo-4").focus();await page.keyboard.press("Control+v");
 now=await grid();assert.deepEqual([now["Terça-tempo-4"],now["Quarta-tempo-4"],now["Terça-tempo-5"],now["Quarta-tempo-5"]],["d1","d0","d2","d1"]);
 await slot("Quinta-tempo-1").getByRole("button",{name:/^Adicionar/}).click();await page.keyboard.press("Control+v");assert.equal((await grid())["Sexta-tempo-2"],"d1");
 // Nunca rouba o colar de um campo de texto.
 await copy("Mat\tLP");const before=await grid(),search=page.getByPlaceholder("Pesquisar...");await search.focus();await page.keyboard.press("Control+v");assert.deepEqual(await grid(),before);
 assert.deepEqual(errors,[]);
 console.log("PASS quick entry: 30 aulas só com teclado, tabela de Excel colada, dúvidas resolvidas uma vez, conjunta preservada");
}finally{await browser.close();}
