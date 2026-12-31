import React from "react";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import PautaValidationCard from "../../src/app/documentos/pauta/[publicId]/PautaValidationCard";
import type { PublicPautaResult } from "../../src/lib/pedagogico/public-pauta-validation";

// Next preserves JSX; tsx can lower imported components to classic JSX.
// Supply React only in this standalone harness, never the application.
Object.assign(globalThis,{React});
async function main() {
  const out=process.argv[2];
  const playwrightModule=process.env.QR_PLAYWRIGHT_MODULE;
  assert.ok(out && playwrightModule);
  mkdirSync(out,{recursive:true});
  // Real component, real CSS. No external network, credentials or pupil data.
  // Server verifier is deliberately replaced by an explicit synthetic result.
  const css=await postcss([tailwind({base:process.cwd()})]).process(readFileSync("src/app/globals.css","utf8"),{from:"src/app/globals.css",to:join(out,"mobile.css")});
  writeFileSync(join(out,"mobile.css"),css.css);
  const responses:Record<string,PublicPautaResult>={
    valid:{status:"valid",pauta:{tipo:"trimestral",estado:"parcial",escola:"ESCOLA DE DEMONSTRAÇÃO - QA "+"A".repeat(90),turma:"10.º A - "+"T".repeat(70),ano:"2026/2027",trimestre:1,emitido_em:"2026-12-30T12:00:00Z",checksum_sha256:"a".repeat(64),publicado_para_alunos:false}},
    official:{status:"valid",pauta:{tipo:"trimestral",estado:"oficial",escola:"Escola de Demonstração",turma:"10.º A",ano:"2026/2027",trimestre:1,emitido_em:"2026-12-30T12:00:00Z",checksum_sha256:"a".repeat(64),publicado_para_alunos:true}},
    invalid:{status:"invalid"},unavailable:{status:"unavailable"},
  };
  const {chromium}=createRequire(import.meta.url)(playwrightModule);
  const browser=await chromium.launch({headless:true});
  try {
    for(const [state,result] of Object.entries(responses)) {
      const path=join(out,state+".html");
      writeFileSync(path,'<!doctype html><html lang="pt"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="mobile.css"></head><body>'+renderToStaticMarkup(<PautaValidationCard result={result}/> )+'</body></html>');
      for(const width of [320,360,390]){
        const page=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
        await page.route("https://**/*",(route:any)=>route.abort());
        await page.route("http://**/*",(route:any)=>route.abort());
        await page.goto(pathToFileURL(path).href);
        const measured=await page.evaluate(()=>({width:window.innerWidth,doc:document.documentElement.scrollWidth,body:document.body.scrollWidth,padding:getComputedStyle(document.querySelector("section")!).padding}));
        assert.equal(measured.width,width);
        assert.ok(measured.doc<=width && measured.body<=width,JSON.stringify({state,width,measured}));
        assert.equal(measured.padding,"24px","actual Tailwind CSS must be applied");
        assert.equal(await page.locator("input[type=file]").count(),0);
        assert.equal(await page.getByText(/Escolher PDF|Conferir PDF/i).count(),0);
        assert.ok(await page.getByRole("heading",{name:"Validar pauta"}).count());
        assert.equal(await page.getByText(/SHA-256|As notas dos alunos são privadas|cadastro actual/i).count(),0);
        assert.equal(await page.getByText("KLASSE",{exact:true}).evaluate(el=>getComputedStyle(el).color),"rgb(31, 107, 59)");
        if(result.status==="valid") assert.equal(await page.getByRole("status").evaluate(el=>getComputedStyle(el).backgroundColor),result.pauta.estado==="parcial"?"rgb(255, 247, 224)":"rgb(236, 245, 239)");
        console.log(state,width,JSON.stringify(measured));
        if(width===390||width===320) await page.screenshot({path:join(out,state+"-"+width+".png"),fullPage:true});
        await page.close();
      }
    }
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exit(1)});
