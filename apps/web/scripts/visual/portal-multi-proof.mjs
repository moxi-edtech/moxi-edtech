import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { contrastRatio } from "./color-contrast.mjs";
const mod = process.env.PLAYWRIGHT_MODULE || "playwright";
const { chromium } = await import(mod.startsWith("/") ? pathToFileURL(mod).href : mod);
const browser = await chromium.launch({headless:true});
const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const calls=[];
const pdf=Buffer.from("%PDF-1.4 synthetic proof A");
const pdfFile={name:"proof.pdf",mimeType:"application/pdf",buffer:pdf};
const ids=["401","403","404"].map(suffix=>"00000000-0000-4000-8000-000000000"+suffix);
let failOnce=true;
try {
  await page.route("**/api/aluno/financeiro/comprovativo",async route=>{
    const form=await new Response(route.request().postDataBuffer(),{headers:{"content-type":route.request().headers()["content-type"]}}).formData();
    const file=form.get("file");
    const row={ids:form.getAll("mensalidadeIds"),size:file.size,type:file.type,bytes:Buffer.from(await file.arrayBuffer())};
    calls.push(row);
    if(row.ids.includes(ids[2])&&failOnce){failOnce=false;await route.fulfill({status:503,json:{ok:false,error:"Falha temporária"}});return;}
    await route.fulfill({json:{ok:true}});
  });
  await page.goto((process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006")+"/?story=portal-payment-sheet");
  await page.getByRole("button",{name:"Pagar propinas"}).click();
  const sheet=page.getByRole("dialog",{name:"Pagar propinas"});
  await sheet.getByRole("radio",{name:"Transferências separadas"}).check();
  assert.equal(await sheet.locator('input[type="file"]').count(),3);
  await sheet.getByLabel("Comprovativo de Dezembro de 2026").selectOption("0");
  assert.equal(await sheet.locator('input[type="file"]').count(),2);
  const first=sheet.getByRole("region",{name:"Comprovativo 1"});
  const second=sheet.getByRole("region",{name:"Comprovativo 3"});
  await first.locator('input[type="file"]').setInputFiles(pdfFile);
  await second.locator('input[type="file"]').setInputFiles(pdfFile);
  await sheet.getByRole("button",{name:"Enviar comprovativos",exact:true}).click();
  await second.getByRole("alert").getByText("Este ficheiro já foi associado a outro comprovativo.").waitFor();
  assert.equal(calls.length,0,"duplicate files must be blocked before uploads");
  const image=await page.evaluate(()=>{
    const canvas=document.createElement("canvas");canvas.width=2200;canvas.height=3000;
    const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,2200,3000);ctx.font="48px sans-serif";ctx.fillStyle="#111";
    for(let y=60;y<3000;y+=75)ctx.fillText("Comprovativo sintético 1234567890 — 5.000 Kz",45,y);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await second.locator('input[type="file"]').setInputFiles({name:"proof.png",mimeType:"image/png",buffer:Buffer.from(image,"base64")});
  await sheet.getByRole("button",{name:"Enviar comprovativos",exact:true}).click();
  await second.getByRole("alert").getByText("Falha temporária").waitFor();
  await first.getByText("Enviado",{exact:true}).waitFor();
  assert.equal(await first.locator('input[type="file"]').count(),0);
  await first.getByText("proof.pdf",{exact:true}).waitFor();
  await second.getByText("proof.png",{exact:true}).waitFor();
  await second.getByText("Não enviado",{exact:true}).waitFor();
  await sheet.getByText("1 de 2 comprovativos enviados",{exact:true}).waitFor();
  async function checkTextContrast(locator, label) {
    const pair=await locator.evaluate(el => {
      let surface=el;
      while (surface && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface=surface.parentElement;
      return [getComputedStyle(el).color,getComputedStyle(surface || document.body).backgroundColor];
    });
    assert.ok(contrastRatio(...pair)>=4.5, label+": "+pair.join(" on "));
  }
  for (const dark of [false,true]) {
    await page.evaluate(dark => document.documentElement.classList.toggle("dark",dark),dark);
    await checkTextContrast(first.getByText("proof.pdf",{exact:true}),"Nome enviado");
    await checkTextContrast(first.getByText("Enviado",{exact:true}),"Estado enviado");
    await checkTextContrast(second.getByText("Não enviado",{exact:true}),"Estado de falha");
    await checkTextContrast(second.getByRole("alert"),"Mensagem de falha");
    await checkTextContrast(second.getByRole("button",{name:"Reenviar este"}),"Acção de reenvio");
  }
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0].ids,ids.slice(0,2));
  assert.deepEqual(calls[0].bytes,pdf,"PDF bytes must be preserved");
  assert.deepEqual(calls[1].ids,[ids[2]]);
  assert.ok(calls[1].size<=1024*1024);
  assert.match(calls[1].type,/image\/(webp|jpeg)/);
  const decoded=await page.evaluate(async data=>{
    const bytes=Uint8Array.from(atob(data.bytes),c=>c.charCodeAt(0));
    const bitmap=await createImageBitmap(new Blob([bytes],{type:data.type}));
    const dimensions=[bitmap.width,bitmap.height];bitmap.close();return dimensions;
  },{bytes:calls[1].bytes.toString("base64"),type:calls[1].type});
  assert.equal(Math.max(...decoded),1600);
  await second.getByRole("button",{name:"Reenviar este",exact:true}).click();
  await sheet.getByText("2 de 2 comprovativos enviados",{exact:true}).waitFor();
  await first.getByText("proof.pdf",{exact:true}).waitFor();
  await second.getByText("Enviado",{exact:true}).waitFor();
  await sheet.getByRole("button",{name:"Concluir",exact:true}).click();
  await sheet.waitFor({state:"hidden"});
  assert.equal(calls.length,3,"retry should not resubmit successful groups");
  assert.deepEqual(calls[2].ids,[ids[2]]);
  console.log(JSON.stringify({passed:true,groups:[calls[0].ids.length,calls[1].ids.length],originalImageBytes:Buffer.from(image,"base64").length,optimizedBytes:calls[1].size,optimizedDimensions:decoded,requests:calls.length}));
} finally {await browser.close();}
