import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const base=process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006",shots=process.env.QUICK_ENTRY_EVIDENCE_DIR;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 const page=await context.newPage();page.setDefaultTimeout(8000);
 const errors=[];page.on("pageerror",error=>errors.push(error.message));
 const slot=key=>page.locator(`[data-timetable-slot="${key}"]`),entry=page.locator("[data-subject-entry] input");
 const grid=async()=>JSON.parse(await page.getByTestId("grid").textContent());
 const shot=async name=>{if(shots)await page.screenshot({path:`${shots}/${name}.png`});};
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

 // Sem botão a mais: escrever na célula chega.
 assert.equal(await page.getByRole("button",{name:/Colar/}).count(),0);
 assert.deepEqual(errors,[]);
 console.log("PASS quick entry: 30 aulas só com teclado, lista, setas e Tab, conjunta preservada");
}finally{await browser.close();}
