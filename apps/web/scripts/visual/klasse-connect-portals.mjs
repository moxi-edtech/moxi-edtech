import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { mkdir } from "node:fs/promises";
const mod=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(mod.startsWith("/")?pathToFileURL(mod).href:mod);
const base=process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006";
const out="apps/web/visual-evidence";
await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true});
try {
 for(const width of [320,390,768,1440]){
  for(const portal of ["super-admin","school"]){
   const page=await browser.newPage({viewport:{width,height:844}});
   const errors=[];
   page.on("pageerror",e=>errors.push(e.message));
   let writes=0;
   await page.route("**/api/super-admin/diagnostics?*",route=>{
    const view=new URL(route.request().url()).searchParams.get("view");
    return route.fulfill({json:view==="sms-summary"?{ok:true,sms:{schools_bound:0,schools_online:0,messages_24h:{}}}:{ok:true,schools:[],next_cursor:null}});
   });
   await page.route("**/api/escola/fixture/admin/comunicacao/sms",route=>{
    if(route.request().method()!=="GET")writes++;
    return route.fulfill({json:{ok:true,data:{items:[],queue:[],modem_bound:false,test_enabled:false,manual_enabled:false,as_of:"2026-12-01T00:00:00Z",windows_release:{version:"0.1.1",url:"https://downloads.klasse.ao/connect/0.1.1/KLASSE-Connect-Setup.exe",sha256:"a".repeat(64)},metrics_24h:{},automations:{pilot_enabled:false,events:[],daily_limit:null,daily_ceiling:null,used_today:0}}}});
   });
   await page.goto(base+"/?story=connect-"+portal);
   await page.getByRole("heading",{name:"KLASSE Connect",exact:true}).waitFor();
   if(portal==="school"){
    await page.getByRole("button",{name:"Configurar SMS"}).waitFor();
    assert.equal(await page.getByRole("link",{name:"Enviar SMS",exact:true}).count(),0);
    await page.getByRole("button",{name:"Configurar SMS"}).click();
    await page.getByRole("dialog").waitFor();
    const link=page.getByRole("link",{name:"Descarregar para Windows"});
    await link.waitFor();
    assert.match(await link.getAttribute("href"),/0\.1\.1\/KLASSE-Connect-Setup\.exe$/);
   }else{
    await page.getByText("Escolas associadas",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Diagnóstico por escola"}).click();
    await page.getByText("Nenhuma escola associada nesta página.").waitFor();
   }
   const box=await page.getByRole("dialog").boundingBox();
   assert.ok(box&&box.x>=-1&&box.x+box.width<=width+1,"dialog overflow "+portal+" "+width);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"page overflow");
   assert.equal(writes,0);
   assert.deepEqual(errors,[]);
   await page.screenshot({path:out+"/connect-"+portal+"-"+width+".png",fullPage:true});
   await page.close();
  }
 }
 console.log("Connect portals: 2 portals x 4 viewports, no automatic mutation.");
}finally{await browser.close();}
