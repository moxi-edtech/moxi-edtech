import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const dir=await mkdtemp(join(tmpdir(),"klasse-window-prep-"));
const origin=process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006";
let context;
async function launch(viewport){context=await chromium.launchPersistentContext(dir,{headless:true,viewport,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});}
async function chooseSubject(page){
 const card=page.locator("[data-discipline-card]").first();
 if(await card.isVisible().catch(()=>false)){await card.focus();await card.press("Enter");return;}
 const details=page.locator("details",{hasText:"Disciplinas e tempos programados"});
 if(await details.count())await details.locator("summary").click();
 await page.getByRole("button",{name:"Colocar"}).first().click();
}
async function runScenario(page,scenario){
 await page.goto(origin+"/timetable-window-preparation.html?scenario="+scenario);
 await page.waitForFunction((want)=>document.querySelector('[data-testid="scenario"]')?.textContent===want,scenario);
 await chooseSubject(page);
 await page.getByText(/ainda não há tempos nesta janela/).waitFor();
 const label=scenario==="sabado"?"Preparar tempos de sábado":"Preparar tempos da tarde";
 await page.getByRole("button",{name:label}).click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="prepared"]')?.textContent==="prepared");
 if(scenario==="sabado"){
  const dayTab=page.getByRole("button",{name:"Sábado",exact:true});
  if(await dayTab.isVisible().catch(()=>false))await dayTab.first().click();
 }
 await page.getByText(/escolha um dos tempos assinalados/).waitFor();
 const target=page.locator('[data-window-target]').first();
 await target.waitFor();
 assert.ok(!(await page.getByRole("button",{name:"Preparar tempos da tarde"}).isVisible().catch(()=>false)));
 await target.focus(); await target.press("Enter");
 const expected=scenario==="sabado"?"Sábado-1":"Segunda-janela-tarde-1";
 await page.waitForFunction(key=>JSON.parse(document.querySelector('[data-testid="grid"]')?.textContent||"{}")[key]==="ef",expected);
 const grid=JSON.parse(await page.getByTestId("grid").textContent());
 assert.equal(grid[expected],"ef");
}
try{
 await launch({width:1180,height:900});
 let page=await context.newPage();
 await runScenario(page,"opposite");
 await page.goto(origin+"/timetable-window-preparation.html?scenario=sabado");
 await page.waitForFunction(()=>document.querySelector('[data-testid="scenario"]')?.textContent==="sabado");
 await chooseSubject(page);
 await page.getByRole("button",{name:"Preparar tempos de sábado"}).click();
 await page.getByText(/escolha um dos tempos assinalados/).waitFor();
 await page.locator('[data-window-target]').first().focus(); await page.locator('[data-window-target]').first().press("Enter");
 await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid="grid"]')?.textContent||"{}")["Sábado-1"]==="ef");
 console.log("PASS EF opposite shift target prepared and placed");
 await context.close();
 await launch({width:390,height:844});
 page=await context.newPage();
 await runScenario(page,"opposite");
 console.log("PASS EF opposite shift target prepared and placed on mobile day layout");
}finally{await context?.close().catch(()=>{});await rm(dir,{recursive:true,force:true});}
