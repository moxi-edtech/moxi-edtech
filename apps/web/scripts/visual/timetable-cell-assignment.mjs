import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
const root=process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006";
const out=new URL("../../visual-evidence/",import.meta.url);
await mkdir(out,{recursive:true});
try{
 for(const theme of ["light","dark"])for(const width of [390,1440]){
  const page=await browser.newPage({viewport:{width,height:850},colorScheme:theme});
  const candidates=Array.from({length:24},(_,i)=>({professorId:"p"+i,profileId:"u"+i,name:"Docente "+i}));
  await page.route("**/api/escola/school/admin/setup/teacher-proposals?**",r=>r.fulfill({json:{ok:true,turmaId:"class",yearId:"year",items:[{matrixId:"m0",subject:"Física",weeklyPeriods:4,candidates}],assignedItems:[{matrixId:"m1",subject:"Introdução à Profissão, Ética e Deontologia",currentProfessorId:"existing",candidates}]}}));
  await page.goto(root+"/timetable-assignment.html?theme="+theme);
  await page.getByRole("dialog",{name:"Quadro de horários"}).waitFor();
  if(width===1440)await page.getByRole("button",{name:"Semana",exact:true}).click();
  else await page.getByRole("button",{name:"Por dia",exact:true}).click();
  const cell=page.locator('[data-timetable-slot="Segunda-t1"]:visible');
  const other=width===1440?page.locator('[data-timetable-slot="Terça-t1"]:visible'):page.locator('[data-timetable-slot="Segunda-t2"]:visible');
  await cell.getByRole("button",{name:"Atribuir professor",exact:true}).waitFor();
  const before=await Promise.all([cell.boundingBox(),other.boundingBox()]);
  await cell.getByRole("button",{name:"Atribuir professor",exact:true}).click();
  const panel=page.locator("[data-timetable-teacher-popover]:popover-open");
  const teacherSelect=panel.getByLabel("Professor",{exact:true});
  await teacherSelect.waitFor();
  assert.equal(await teacherSelect.locator("option").count(),25,"eligible teachers must not depend on a separate search");
  await teacherSelect.selectOption("u23");
  assert.equal(await teacherSelect.inputValue(),"u23");
  assert.equal(await panel.getByRole("button",{name:"Atribuir professor",exact:true}).isEnabled(),true);
  assert.equal(await panel.locator('input').count(),0,"context does not repeat search");
  assert.equal(await cell.locator("[data-timetable-teacher-popover]").count(),0,"popup participates in the cell layout");
  const after=await Promise.all([cell.boundingBox(),other.boundingBox()]);
  assert.deepEqual(after.map(x=>[x.width,x.height]),before.map(x=>[x.width,x.height]),"opening assignment changed row dimensions");
  const popupBox=await panel.boundingBox();
  assert.ok(popupBox.x>=0&&popupBox.x+popupBox.width<=width&&popupBox.y>=0&&popupBox.y+popupBox.height<=850,"popup outside viewport");
  if(width===1440){
   const sidebar=await page.locator('[aria-label^="Introdução à Profissão, Ética e Deontologia,"]').evaluate(el=>({h:el.getBoundingClientRect().height,child:el.lastElementChild.getBoundingClientRect().bottom,end:el.getBoundingClientRect().bottom}));
   assert.ok(sidebar.h>=44&&sidebar.child<=sidebar.end,"long subject label escapes its row");
  }
  await page.screenshot({path:new URL("timetable-assignment-"+theme+"-"+width+".png",out).pathname});
  await panel.getByRole("button",{name:"Cancelar",exact:true}).click();
  await panel.waitFor({state:"hidden"});
  if(width===1440){
   await other.getByRole("button",{name:"Trocar professor",exact:true}).click();
   await panel.getByRole("heading",{name:"Trocar professor"}).waitFor();
  }
  await page.close();
 }
 console.log("PASS timetable cell assignment: 2 themes, 2 widths, natural discipline rows and stable grid");
}finally{await browser.close();}
