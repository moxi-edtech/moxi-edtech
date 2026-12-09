import assert from "node:assert/strict";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||"playwright");
const origin=process.env.CRM_FIXTURE_ORIGIN||"http://127.0.0.1:6006";
const browser=await chromium.launch({headless:true});
try {
 for(const viewport of [{width:390,height:844},{width:1280,height:900}]){
  const page=await browser.newPage({viewport});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(origin+"/institutional-access.html",{waitUntil:"domcontentloaded",timeout:60000});
  page.setDefaultTimeout(15000);
  const nav=page.getByRole("navigation",{name:viewport.width<768?"Navegação mobile institucional":"Menus do portal"});
  const select=page.getByLabel("Perfil de demonstração");
  const main=page.locator("main");
  for(const role of ["director_geral","assessor","director_escola","pedagogico","chefe_secretaria","auxiliar_administrativo","recursos_humanos","financeiro"]){
   await select.selectOption(role);
   await nav.getByText("Dashboard",{exact:true}).waitFor();
   assert.ok(await main.locator("h1").isVisible(),role);
   if(["pedagogico","recursos_humanos","auxiliar_administrativo"].includes(role)){
    assert.equal(await main.getByText("Recebimentos do mês",{exact:true}).count(),0,role);
    assert.equal(await nav.getByText("Financeiro",{exact:true}).count(),0,role);
   }
   if(role==="pedagogico")await main.getByText("Provas por rever",{exact:true}).waitFor();
   if(role==="recursos_humanos")await main.getByText("Carga horária docente",{exact:true}).waitFor();
   if(role==="assessor")await main.getByText("Recebimentos do mês",{exact:true}).waitFor();
   if(role==="financeiro")await main.getByText("Comprovativos pendentes",{exact:true}).waitFor();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),role+" overflow "+viewport.width);
  }
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log("Institutional access fixtures: 8 profiles × 2 viewports passed");
} finally {await browser.close();}
