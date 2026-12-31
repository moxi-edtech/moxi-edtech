// No remote requests, accounts, cookies or credentials. Reproduce Playwright
// selector semantics against a static contextual workspace in Chromium.
import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {fiscalPanelLocators,fiscalSchoolSelect} from "./homologacao_fiscal_985.mjs";
const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs")).href);
const browser=await chromium.launch({headless:true});
try{
 const context=await browser.newContext({serviceWorkers:"block"});
 await context.route("**/*",r=>r.abort("blockedbyclient"));
 const page=await context.newPage();
 await page.setContent('<main><section><h2>Central fiscal</h2></section><div data-workspace-path="/super-admin/health"><section><h2>Central fiscal</h2><label>Escola<select><option value="">Seleccionar escola</option><option value="qa-alfa">Alfa</option></select></label><label>Fornecedor<select><option value="">Escolher fornecedor</option><option value="mock">Mock</option></select></label></section><section><h2>Módulo fiscal da escola</h2></section></div></main>');
 const workspace=page.locator('[data-workspace-path="/super-admin/health"]');
 const old=workspace.locator("section").filter({has:workspace.getByRole("heading",{name:"Central fiscal",exact:true})});
 assert.equal(await old.count(),0,"Old nested locator must reproduce the timeout condition");
 const {central,module}=fiscalPanelLocators(page,workspace);
 assert.equal(await central.count(),1);assert.equal(await module.count(),1);
 assert.equal(await central.getByRole("heading",{name:"Central fiscal",exact:true}).isVisible(),true);
 assert.equal(await module.getByRole("heading",{name:"Módulo fiscal da escola",exact:true}).isVisible(),true);
 assert.equal(await central.getByLabel("Escola",{exact:true}).locator("option").evaluateAll((options,wanted)=>options.some(o=>o.value===wanted),"qa-alfa"),false);
 const school=fiscalSchoolSelect(page,central);
 assert.equal(await school.count(),1);
 assert.ok(await school.locator("option").evaluateAll((options,wanted)=>options.some(o=>o.value===wanted),"qa-alfa"));
 await school.selectOption("qa-alfa");
 assert.equal(await school.evaluate(e=>e.value),"qa-alfa");
 console.log("QA_BROWSER_SELECTOR_PROOF old=0 central=1 module=1");
 await context.close();
}finally{await browser.close();}
