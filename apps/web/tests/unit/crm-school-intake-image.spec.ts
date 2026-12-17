import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {intakeLogoPath,normalizeIntakeLogo,MAX_LOGO_BYTES} from "../../src/lib/crm/school-intake-image";
import {schoolIntakeCommand} from "../../src/lib/crm/school-intake";

const id="c9609aab-6a90-46db-bf40-136de9053c48";
const other="c9609aab-6a90-46db-bf40-136de9053c49";
const name="3a8b9d17-0dcf-4543-867d-0a443e09693c.png";
const fixture=()=>sharp({create:{width:1200,height:600,channels:4,background:{r:3,g:100,b:40,alpha:0.5}}}).png().toBuffer();
test("normalizes and bounds a real logo, preserving transparency",async()=>{
 const input=await fixture();
 const bytes=await normalizeIntakeLogo(new File([new Uint8Array(input)],"logo.png",{type:"image/png"}));
 const result=await sharp(bytes).metadata();
 assert.equal(result.format,"png");assert.equal(result.width,1024);assert.equal(result.height,512);assert.equal(result.hasAlpha,true);
 assert.ok(bytes.length<=MAX_LOGO_BYTES);
});
test("rejects forged MIME, invalid images, SVG and oversized uploads",async()=>{
 const input=await fixture();
 for(const file of [
 new File([new Uint8Array(input)],"logo.jpg",{type:"image/jpeg"}),
 new File(["invalid"],"logo.png",{type:"image/png"}),
 new File(["<svg/>"],"logo.svg",{type:"image/svg+xml"}),
 new File([new Uint8Array(MAX_LOGO_BYTES+1)],"logo.png",{type:"image/png"}),
 ])await assert.rejects(()=>normalizeIntakeLogo(file));
});
test("logo pointer is scoped to the exact request and cannot traverse paths",()=>{
 assert.equal(intakeLogoPath({logo_path:id+"/logo/"+name},id),id+"/logo/"+name);
 for(const logo_path of [other+"/logo/"+name,id+"/logo/../"+name,id+"/logo/https://example.com",id+"/logo/"+name+".svg"])assert.equal(intakeLogoPath({logo_path},id),null);
});
test("client JSON cannot inject a storage pointer",()=>{
 const data={escola_nome:"QA",escola_nif:"123456789",escola_provincia:"Benguela",escola_municipio:"Benguela",escola_morada:"Rua QA",escola_email:"escola@test.invalid",escola_tel:"923000000",director_nome:"Director QA",director_tel:"923000001",logo_path:id+"/logo/"+name};
 assert.equal(schoolIntakeCommand.safeParse({section:"instituicao",revision:0,data}).success,false);
});
