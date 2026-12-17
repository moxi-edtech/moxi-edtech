import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const mod=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(mod.startsWith("/")?pathToFileURL(mod).href:mod);
const base=process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006";
const dir="apps/web/visual-evidence/academic-redesign";
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({headless:true});
try {
 for(const width of [320,390,1280]){
  for(const dark of [false,true]){
   const page=await browser.newPage({viewport:{width,height:844}});
   const errors=[];page.on("pageerror",e=>errors.push(e.message));
   let schedules=0;
   await page.addInitScript(()=>{window.__academicFetches=[];const original=window.fetch.bind(window);window.fetch=(input,init)=>{window.__academicFetches.push(String(input));return original(input,init)}});
   const theme=async()=>{await page.evaluate(d=>document.documentElement.classList.toggle("dark",d),dark);};
   const check=async(name)=>{
     await page.evaluate(()=>document.fonts.ready);
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+" overflow at "+width);
     assert.deepEqual(errors,[]);
     await page.screenshot({path:dir+"/"+name+"-"+width+"-"+(dark?"dark":"light")+".png",fullPage:true});
   };
   await page.goto(base+"/?story=grade-paid");await theme();
   const grid=page.getByTestId("aluno-boletim-grid");
   await grid.getByText("16",{exact:true}).waitFor();
   await check("notes");
   await grid.getByRole("button",{name:"Ver detalhes de Matemática"}).click();
   let sheet=page.getByRole("dialog",{name:"Matemática",exact:true});
   await sheet.getByText("Prova trimestral",{exact:true}).waitFor();
   await sheet.getByRole("button",{name:"2.º trimestre",exact:true}).click();
   await sheet.getByText("Exame do período",{exact:true}).waitFor();
   await check("note-detail");
   await page.keyboard.press("Escape");await sheet.waitFor({state:"hidden"});
   await page.goto(base+"/?story=academic-tabs");await theme();
   await page.getByRole("tab",{name:"Disciplinas",exact:true}).click();
   const subjects=page.getByTestId("aluno-disciplinas");
   await subjects.getByRole("button",{name:"Matemática",exact:true}).waitFor();
   schedules=await page.evaluate(()=>window.__academicFetches.filter(u=>u.startsWith("/api/aluno/horario")).length);
   assert.equal(schedules,0,"eager timetable query");
   await check("subjects");
   await subjects.getByRole("textbox",{name:"Pesquisar disciplina"}).fill("matematica");
   assert.equal(await subjects.getByRole("button",{name:"Biologia",exact:true}).count(),0);
   await subjects.getByRole("button",{name:"Matemática",exact:true}).click();
   sheet=page.getByRole("dialog",{name:"Matemática",exact:true});
   await sheet.getByText("Professor: Professor sintético").waitFor();
   await sheet.getByText("08:00–08:45").waitFor();
   await check("subject-detail");
   await page.keyboard.press("Escape");await sheet.waitFor({state:"hidden"});
   await page.getByRole("tab",{name:"Faltas",exact:true}).click();
   const absence=page.getByTestId("aluno-faltas");
   await absence.getByRole("group",{name:"Filtrar faltas"}).waitFor();
   await check("absences");
   await absence.getByRole("button",{name:"Por justificar",exact:true}).click();
   assert.equal(await absence.getByRole("button",{name:/Física/}).count(),0);
   await absence.getByRole("button",{name:/Matemática/}).click();
   sheet=page.getByRole("dialog",{name:"Matemática",exact:true});
   await sheet.getByRole("textbox",{name:"Motivo da ausência"}).fill("Motivo de teste sintético.");
   assert.equal(await sheet.getByRole("button",{name:"Enviar justificação"}).isDisabled(),false);
   await sheet.getByRole("textbox",{name:"Motivo da ausência"}).fill("");
   await check("absence-detail");
   await page.keyboard.press("Escape");await sheet.waitFor({state:"hidden"});
   await page.getByRole("tab",{name:"Documentos",exact:true}).click();
   await page.getByRole("button",{name:"Meus pedidos",exact:true}).waitFor();
   await check("documents");
   await page.getByRole("button",{name:"Serviços",exact:true}).click();
   await check("services");
   await page.getByRole("button",{name:/Boletim de notas trimestral/}).click();
   sheet=page.getByRole("dialog",{name:"Boletim de notas trimestral",exact:true});
   await sheet.getByText("A aguardar validação da escola.",{exact:true}).waitFor();
   await check("document-detail");
   await page.close();
   console.log("PASS",width,dark?"dark":"light");
  }
 }
}finally{await browser.close()}
