import React from "react";
import assert from "node:assert/strict";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {renderToStaticMarkup} from "react-dom/server";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import StudentPautaCard from "../../src/app/documentos/pauta/[publicId]/notas/StudentPautaCard";
import PautaValidationCard from "../../src/app/documentos/pauta/[publicId]/PautaValidationCard";
import type {StudentPautaResult} from "../../src/lib/pedagogico/pauta-aluno-snapshot";
import type {PublicPautaSummary} from "../../src/lib/pedagogico/pauta-validation";

Object.assign(globalThis,{React});
async function main(){
 const out=process.argv[2],playwrightModule=process.env.QR_PLAYWRIGHT_MODULE;
 assert.ok(out&&playwrightModule);mkdirSync(out,{recursive:true});
 const css=await postcss([tailwind({base:process.cwd()})]).process(readFileSync("src/app/globals.css","utf8"),{from:"src/app/globals.css",to:join(out,"mobile.css")});
 writeFileSync(join(out,"mobile.css"),css.css);
 const pauta:PublicPautaSummary={tipo:"trimestral",estado:"oficial",escola:"ESCOLA DE DEMONSTRAÇÃO - QA",turma:"10.º A",ano:"2026/2027",trimestre:1,emitido_em:"2026-12-30T12:00:00Z",checksum_sha256:"a".repeat(64),publicado_para_alunos:true};
 const partial:PublicPautaSummary={...pauta,estado:"parcial"};
 const href="/documentos/pauta/o-11111111-1111-4111-8111-111111111111/notas?v="+"a".repeat(64);
 const partialHref=href.replace("o-","p-");
 const cases:Record<string,StudentPautaResult>={
  partial:{status:"available",disciplinas:[{nome:"Matemática",componentes:[{codigo:"MAC",valor:0},{codigo:"NPT",valor:null},{codigo:"MT",valor:null}]}]},
  available:{status:"available",disciplinas:[{nome:"Matemática",componentes:[{codigo:"MAC",valor:0},{codigo:"NPT",valor:14},{codigo:"MT",valor:7}]},{nome:"Física",componentes:[{codigo:"MAC",valor:12},{codigo:"NPP",valor:13},{codigo:"NPT",valor:14},{codigo:"MT",valor:13}]},{nome:"Língua Portuguesa",componentes:[{codigo:"MAC",valor:15},{codigo:"NPT",valor:16},{codigo:"MT",valor:16}]},{nome:"História",componentes:[{codigo:"MAC",valor:14},{codigo:"NPT",valor:15},{codigo:"MT",valor:15}]},{nome:"Educação Física",componentes:[{codigo:"MAC",valor:18},{codigo:"NPT",valor:17},{codigo:"MT",valor:18}]}]},
  stress:{status:"available",disciplinas:[{nome:"Disciplina com nome muito comprido "+"D".repeat(80),componentes:[{codigo:"MAC",valor:0},{codigo:"NPT",valor:14},{codigo:"MT",valor:7}]}]},
  absent:{status:"absent"},unknown:{status:"unknown"},denied:{status:"denied"},unavailable:{status:"unavailable"},
 };
 const {chromium}=createRequire(import.meta.url)(playwrightModule);
 const browser=await chromium.launch({headless:true});
 try {
   const targets=Object.entries(cases).map(([state,result])=>[state,renderToStaticMarkup(<StudentPautaCard result={result} pauta={state==="partial"?partial:pauta} backHref={null}/>)] as const);
   targets.push(["cta",renderToStaticMarkup(<PautaValidationCard result={{status:"valid",pauta}} consultationUrl={href}/>)] as const);
   targets.push(["cta-partial",renderToStaticMarkup(<PautaValidationCard result={{status:"valid",pauta:partial}} consultationUrl={partialHref}/>)] as const);
   targets.push(["no-cta-batch",renderToStaticMarkup(<PautaValidationCard result={{status:"valid",pauta:{...partial,publicado_para_alunos:false}}} consultationUrl={partialHref}/>)] as const);
   targets.push(["no-cta-annual",renderToStaticMarkup(<PautaValidationCard result={{status:"valid",pauta:{...pauta,tipo:"anual",trimestre:null,publicado_para_alunos:false}}} consultationUrl={href}/>)] as const);
   for(const [state,html] of targets){
     const path=join(out,state+".html");
     writeFileSync(path,'<!doctype html><html lang="pt"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="mobile.css"></head><body>'+html+'</body></html>');
     for(const width of [320,390]){
       const page=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
       await page.route("https://**/*",(route:any)=>route.abort());await page.route("http://**/*",(route:any)=>route.abort());
       await page.goto(pathToFileURL(path).href);
       const measured=await page.evaluate(()=>({width:window.innerWidth,doc:document.documentElement.scrollWidth,body:document.body.scrollWidth,padding:getComputedStyle(document.querySelector("section")!).padding}));
       assert.equal(measured.width,width);assert.ok(measured.doc<=width&&measured.body<=width,JSON.stringify({state,width,measured}));
       assert.equal(measured.padding,state==="cta"||state==="cta-partial"||state.startsWith("no-cta")?"24px":"16px","actual Tailwind CSS must apply");
       assert.equal(await page.locator("nav").count(),0);
       assert.equal(await page.locator("input[type=file]").count(),0);
       assert.equal(await page.getByText("KLASSE",{exact:true}).evaluate(el=>getComputedStyle(el).color),"rgb(31, 107, 59)");
       assert.equal(await page.getByText(/SHA-256|As notas dos alunos são privadas|cadastro actual/i).count(),0);
       if(state==="cta"||state==="cta-partial"){
         const cta=page.getByRole("link",{name:"Consultar as minhas notas"});
         assert.equal(await cta.getAttribute("href"),state==="cta"?href:partialHref);
         assert.equal(await cta.evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(31, 107, 59)");
         assert.ok((await cta.boundingBox())!.y<844,"CTA visible before scrolling");
       }
       else if(state.startsWith("no-cta")){
        assert.equal(await page.getByRole("link",{name:"Consultar as minhas notas"}).count(),0);
       }
       else {
        assert.ok(await page.getByRole("heading",{name:"As minhas notas"}).count());
        assert.equal(await page.locator("tbody tr").count(),state==="available"?5:state==="stress"||state==="partial"?1:0);
        assert.equal(await page.locator("table").count(),state==="available"||state==="stress"||state==="partial"?1:0);
        if(state==="partial"){
          assert.equal(await page.getByText("Pauta com pendências",{exact:true}).count(),1);
          assert.equal(await page.getByRole("cell",{name:"—",exact:true}).count(),2);
          assert.equal(await page.getByRole("cell",{name:"0",exact:true}).count(),1);
        }
        if(state==="available"||state==="stress"){
          assert.equal(await page.getByRole("columnheader",{name:"Disciplina"}).count(),1);
          assert.equal(await page.getByRole("columnheader",{name:"NPP"}).count(),state==="available"?1:0);
          assert.equal(await page.getByRole("cell",{name:"0",exact:true}).count(),1);
          assert.equal(await page.getByRole("columnheader",{name:"MT",exact:true}).evaluate(el=>getComputedStyle(el).color),"rgb(18, 67, 41)");
          assert.equal(await page.locator("tbody tr td:last-child > span").first().evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(209, 231, 218)");
          assert.ok(await page.locator("tbody tr th").first().evaluate(el=>Number(getComputedStyle(el).fontWeight)>=600));
        }
        assert.equal(await page.getByText(/pagamento|propina|finança/i).count(),0);
       }
       console.log(state,width,JSON.stringify(measured));
       await page.screenshot({path:join(out,state+"-"+width+".png"),fullPage:true});
       await page.close();
     }
   }
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exit(1)});
