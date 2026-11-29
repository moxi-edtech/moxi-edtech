#!/usr/bin/env node
/** Synthetic visual QA for operational KLASSE semantic tokens (no real school data). */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { contrastRatio } from "./color-contrast.mjs";

const moduleUrl = process.env.PLAYWRIGHT_MODULE || "playwright";
const { chromium } = await import(moduleUrl.startsWith("/") ? pathToFileURL(moduleUrl).href : moduleUrl);
const url = (process.env.STORYBOOK_BASE_URL || "http://127.0.0.1:6006") + "/?story=theme-switcher";
const evidence = "apps/web/visual-evidence/theme-operational";
const viewports = [[390,844], [768,1024], [1280,800], [1920,1080]];
const zooms = [1,1.25,1.5];
const palettes = ["light","dark","system"];
const testIds = ["operations-card","operations-muted","operations-stat","operations-overdue",
  "operations-success","operations-table-card","operations-table"];
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch({ headless: true });
const errors = [];
const results = [];

async function checkContrast(page, id, context) {
  const pair = await page.getByTestId(id).evaluate(el => {
    const s = getComputedStyle(el);
    return { foreground:s.color, background:s.backgroundColor };
  });
  const ratio = contrastRatio(pair.foreground, pair.background);
  assert.ok(ratio >= 4.5, id + " contrast " + ratio.toFixed(2) + " in " + context);
}

try {
  const context = await browser.newContext({ viewport:{width:1280,height:800},
    colorScheme:"light", reducedMotion:"reduce" });
  const page = await context.newPage();
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(url, {waitUntil:"domcontentloaded",timeout:90000});
  const chooser = page.getByRole("radiogroup", {name:"Aparência"});
  await chooser.waitFor({timeout:20000});
  if (process.env.AXE_CORE_FILE) await page.addScriptTag({path:process.env.AXE_CORE_FILE});

  for (const preference of palettes) {
    await page.emulateMedia({colorScheme:"light"});
    const label = preference==="light" ? "Claro" : preference==="dark" ? "Escuro" : "Sistema";
    await chooser.getByRole("radio",{name:label}).click();
    await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark,
      preference==="dark");
    assert.equal(await page.evaluate(() => localStorage.getItem("klasse-theme")), preference);
    const modes=preference==="system" ? ["light","dark"] : [preference];
    for (const scheme of modes) {
      if (preference==="system") {
        await page.emulateMedia({colorScheme:scheme});
        await page.waitForFunction(dark=>document.documentElement.classList.contains("dark")===dark,scheme==="dark");
      }
      for (const [width,height] of viewports) {
        await page.setViewportSize({width,height});
        for (const zoom of zooms) {
          await page.evaluate(z => {document.documentElement.style.zoom=String(z);},zoom);
          const scope=preference+"/"+scheme+"/"+width+"x"+height+"/"+zoom;
          const overflow=await page.evaluate(()=>Math.max(0,
            document.documentElement.scrollWidth-document.documentElement.clientWidth));
          assert.equal(overflow,0,"Document overflow: "+scope);
          assert.equal(await page.getByTestId("operations-table-scroll").isVisible(),true);
          for (const id of testIds) await checkContrast(page,id,scope);
          await checkContrast(page,"operations-open-modal",scope);
          if(width===390 && zoom===1) {
            await page.getByTestId("operations-open-modal").click();
            const modal=page.getByRole("dialog",{name:"Situação financeira"});
            assert.equal(await modal.isVisible(),true);
            for (const id of ["operations-modal","operations-modal-content"]) {
              await checkContrast(page,id,scope);
            }
            assert.equal(await page.evaluate(()=>Math.max(0,
              document.documentElement.scrollWidth-document.documentElement.clientWidth)),0,
              "Modal overflow: "+scope);
            await page.getByTestId("operations-close-modal").click();
            assert.equal(await modal.count(),0);
          }
          if (process.env.AXE_CORE_FILE && width===390 && zoom===1) {
            const violations=await page.evaluate(async ()=>{
              const a=await window.axe.run(document.querySelector("[data-testid=theme-surface]"),{
                runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa"]}
              });
              return a.violations.map(v=>({id:v.id,impact:v.impact,
                selectors:v.nodes.map(n=>n.target.join(" ")).slice(0,5)}));
            });
            assert.deepEqual(violations,[],"WCAG: "+scope+": "+JSON.stringify(violations));
          }
          results.push({preference,scheme,width,height,zoom});
        }
      }
      if(process.env.QA_CAPTURE==="1"){
        await page.setViewportSize({width:390,height:844});
        await page.evaluate(()=>{document.documentElement.style.zoom="1";});
        await page.screenshot({path:evidence+"/"+preference+"-"+scheme+"-mobile.png",fullPage:true});
      }
    }
  }
  await chooser.getByRole("radio",{name:"Escuro"}).click();
  await page.waitForFunction(()=>document.documentElement.classList.contains("dark"));
  await page.emulateMedia({media:"print"});
  assert.equal(await page.locator("html").evaluate(el=>getComputedStyle(el).colorScheme),"light");
  await page.emulateMedia({media:"screen"});
  // Real Super Admin surfaces, not a copy of the dashboard styles.
  await page.goto(url+"&portal=super-admin",{waitUntil:"domcontentloaded"});
  const superFrame=page.getByTestId("super-admin-theme-frame");
  await superFrame.waitFor();
  const superChooser=page.getByRole("radiogroup",{name:"Aparência"});
  let lightCard, darkCard;
  const superResults=[];
  for(const preference of palettes){
    await page.emulateMedia({colorScheme:"light"});
    await superChooser.getByRole("radio",{name:preference==="light"?"Claro":preference==="dark"?"Escuro":"Sistema"}).click();
    for(const scheme of preference==="system"?["light","dark"]:[preference]){
      if(preference==="system") await page.emulateMedia({colorScheme:scheme});
      await page.waitForFunction(dark=>document.documentElement.classList.contains("dark")===dark,scheme==="dark");
      for(const [width,height] of viewports){
        await page.setViewportSize({width,height});
        for(const zoom of zooms){
          await page.evaluate(z=>{document.documentElement.style.zoom=String(z)},zoom);
          const scope="super-admin/"+preference+"/"+scheme+"/"+width+"/"+zoom;
          assert.equal(await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)),0,scope+" overflow");
          const schoolTable=page.getByTestId("super-admin-school-table");
          const tableScroll=schoolTable.getByRole("region",{name:"Lista de escolas"});
          const tableGeometry=await tableScroll.evaluate(el=>{
            const th=el.querySelector("th"), td=el.querySelector("td");
            const r=el.getBoundingClientRect();
            return {header:getComputedStyle(th).paddingLeft,cell:getComputedStyle(td).paddingLeft,
              right:r.right,width:document.documentElement.clientWidth,
              actions:Array.from(el.querySelectorAll("tbody button")).every(b=>getComputedStyle(b.parentElement).opacity==="1")};
          });
          assert.equal(tableGeometry.header,tableGeometry.cell,scope+" header and cell inset");
          assert.ok(tableGeometry.actions,scope+" school actions must not require hover");
          assert.ok(tableGeometry.right<=tableGeometry.width+2,scope+" table scroll escapes page");
          const error=page.getByTestId("super-admin-chart-error").getByRole("alert");
          const metric=superFrame.getByRole("button",{name:/Utilizadores activos/});
          const colors=await error.evaluate(el=>{
            const s=getComputedStyle(el);
            return {bg:s.backgroundColor,fg:getComputedStyle(el.querySelector("p")).color};
          });
          const ratio=contrastRatio(colors.fg,colors.bg);
          assert.ok(ratio>=4.5,scope+" error contrast "+ratio);
          if(scheme==="light") lightCard=colors.bg; else darkCard=colors.bg;
          if(lightCard&&darkCard) assert.notEqual(lightCard,darkCard,"Error surface must follow selected theme");
          await metric.click();
          const dialog=page.getByRole("dialog",{name:"Utilização do produto",exact:true});
          await dialog.waitFor();
          const modal=await dialog.evaluate(el=>{
            const panel=el.querySelector(":scope > section");
            const card=panel.querySelector("dl > div");
            return {panel:getComputedStyle(panel).backgroundColor,card:getComputedStyle(card).backgroundColor,
              foreground:getComputedStyle(card.querySelector("dt")).color,portalled:!document.querySelector('[data-testid="super-admin-theme-frame"]').contains(el)};
          });
          assert.ok(modal.portalled,scope+" must use real portal");
          assert.equal(modal.panel,colors.bg,scope+" modal theme mismatch");
          assert.ok(contrastRatio(modal.foreground,modal.card)>=4.5,scope+" modal card contrast");
          await page.keyboard.press("Escape");
          await dialog.waitFor({state:"hidden"});
          superResults.push(scope);
        }
      }
    }
  }
  await superChooser.getByRole("radio",{name:"Escuro"}).click();
  await page.reload({waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.documentElement.classList.contains("dark")&&localStorage.getItem("klasse-theme")==="dark");
  await page.getByRole("radio",{name:"Escuro"}).waitFor();
  console.log("PASS: "+superResults.length+" Super Admin configurations; real error, metric, modal and persisted theme");
  assert.deepEqual(errors,[],"Client errors: "+errors.join("; "));
  console.log("PASS: "+results.length+" visual configurations; contrast, WCAG, mobile, modal, print");
} finally { await browser.close(); }
