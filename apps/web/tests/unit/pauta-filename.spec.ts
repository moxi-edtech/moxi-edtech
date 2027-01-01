import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";
import { execFileSync } from "node:child_process";
import archiver from "archiver";
import { PDFDocument } from "pdf-lib";
import { pautaFilename, pautaContentDisposition, pautaZipFilenames, directPartialPautaTurma } from "../../src/lib/documentos/pauta-filename";
import { readPautaFilename } from "../../src/lib/documentos/pauta-filename.server";
import { downloadFilenameFromDisposition } from "../../src/lib/documentos/nominalExportOptions";

test("display name wins over both legacy aliases; UUID never becomes the main name", () => {
 assert.equal(pautaFilename({nome:"12.ª B – Ciências Humanas",turma_codigo:"CH-12B",turma_code:"other"}), "Pauta - 12.ª B – Ciências Humanas.pdf");
 assert.equal(pautaFilename({nome:" ",turma_codigo:"CH-12B",turma_code:"other"}), "Pauta - CH-12B.pdf");
 assert.equal(pautaFilename({nome:" ",turma_code:"old-code"}),"Pauta - old-code.pdf");
 assert.equal(pautaFilename(undefined),"Pauta - Turma.pdf");
 assert.equal(pautaFilename({nome:"CCH-10-T-I",turma_codigo:"CCH-10-T-I"}),"Pauta - Ciências Humanas — 10ª Classe — Turma I (Tarde).pdf");
 assert.equal(pautaFilename({nome:"Sem Nome",turma_codigo:"CH-12B"}),"Pauta - CH-12B.pdf");
});
test("header roundtrip is UTF-8, safe from malicious file names and bounded in bytes", () => {
 const name=pautaFilename({nome:"../Ciências\\A\r\n\"X: <test> \u202e"});
 assert.equal(name,"Pauta - Ciências A X test.pdf");
 const header=pautaContentDisposition(name);
 assert.equal(downloadFilenameFromDisposition(header),name);
 assert.doesNotMatch(header,/[\r\n]/);
 const long=pautaFilename({nome:"😀".repeat(500)});
 assert.ok(Buffer.byteLength(long)<230);
 assert.equal(downloadFilenameFromDisposition(pautaContentDisposition(long)), long);
});
test("case/normalization aliases, real suffix names and repeated generation have unique stable files", () => {
 const names=new Map([["a",{nome:"12ª A"}],["b",{nome:"12ª a"}],["c",{nome:"12ª A (2)"}],["d",{nome:"../12ª A"}]]);
 const items=["d","c","b","a"].map(turmaId=>({turmaId}));
 const files=pautaZipFilenames(items,names);
 assert.deepEqual(files,pautaZipFilenames([...items].reverse(),names));
 assert.equal(files.get("a"),"Pauta - 12ª A.pdf");
 assert.equal(files.get("b"),"Pauta - 12ª a (3).pdf");
 assert.equal(files.get("c"),"Pauta - 12ª A (2).pdf");
 assert.equal(files.get("d"),"Pauta - 12ª A (4).pdf");
 assert.throws(()=>pautaZipFilenames([{turmaId:"a"},{turmaId:"a"}],names));
});
test("authenticated filename lookup scopes both school and class; read failure preserves download", async () => {
 const filters:unknown[][]=[];
 const query={select(fields:string){filters.push(["select",fields]);return this},eq(field:string,value:string){filters.push([field,value]);return this},async maybeSingle(){return {data:{nome:"Turma A"},error:null}}};
 const db={from(table:string){filters.push(["from",table]);return query}};
 assert.equal(await readPautaFilename(db as any,"school","turma","year"),"Pauta - Turma A.pdf");
 assert.deepEqual(filters.slice(-3),[["escola_id","school"],["id","turma"],["session_id","year"]]);
 assert.equal(await readPautaFilename({from(){throw Error("RLS")}} as any,"school","turma"),"Pauta - Turma.pdf");
 const school="11111111-1111-4111-8111-111111111111", turma="22222222-2222-4222-8222-222222222222", period="33333333-3333-4333-8333-333333333333";
 const path=[school,turma,period,"balcao",period,period+".pdf"].join("/");
 assert.equal(directPartialPautaTurma(path,school),turma);
 assert.equal(directPartialPautaTurma(path,"foreign"),null);
 assert.equal(directPartialPautaTurma(path+"/extra",school),null);
});
test("actual PDF and ZIP members use identical names and SHA-256 manifest", async () => {
 const dir=mkdtempSync(join(tmpdir(),"pauta-filename-"));
 try {
  const items=[{turmaId:"a"},{turmaId:"b"},{turmaId:"c"}];
  const names=new Map([["a",{nome:"Ciências A"}],["b",{nome:"Ciências A"}],["c",{nome:"../Ciências\\A"}]]);
  const filenames=pautaZipFilenames(items,names);
  const archive=archiver("zip"), output=createWriteStream(join(dir,"pautas.zip"));
  archive.on("error",(error:Error)=>output.destroy(error));archive.pipe(output);
  const files=[];
  for (const item of items) {
   const document=await PDFDocument.create();document.addPage();
   const pdf=Buffer.from(await document.save());
   const filename=filenames.get(item.turmaId)!;
   files.push({turma_id:item.turmaId,filename,pdf_path:"unchanged/"+item.turmaId+".pdf",checksum_sha256:createHash("sha256").update(pdf).digest("hex")});
   archive.append(pdf,{name:filename});
  }
  archive.append(JSON.stringify({files}),{name:"manifest.json"});
  await Promise.all([finished(output),archive.finalize()]);
  const result=execFileSync("python3",["-c",`import zipfile,sys,json,hashlib
with zipfile.ZipFile(sys.argv[1]) as z:
 m=json.loads(z.read("manifest.json"))
 assert z.testzip() is None and len(z.namelist()) == len(set(z.namelist())) == 4
 for f in m["files"]:
  data=z.read(f["filename"])
  assert data.startswith(b"%PDF-") and hashlib.sha256(data).hexdigest()==f["checksum_sha256"]
 print("3 real PDF members, manifest and SHA-256 verified")`,join(dir,"pautas.zip")],{encoding:"utf8"});
  assert.match(result,/3 real PDF members/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test("worker manifest and archive use the same assigned names; no change to protected path",()=>{
 const worker=readFileSync(new URL("../../src/inngest/functions/pautas-lote.ts",import.meta.url),"utf8");
 assert.match(worker,/filename: namedPautas\.get\(item\.turmaId\)/);
 assert.match(worker,/namedPautas\?\.get\(item\.turmaId\)/);
 assert.match(worker,/\.eq\("escola_id", escola_id\)\s*\.in\("id", group\)/);
 assert.match(worker,/previousTurmas\.some\(turma =>\s*turma\.session_id !== scopedYear/);
 assert.match(worker,/\.storage\.from\("pautas_oficiais_fechadas"\)\.download\(item\.pdfPath\)/);
});
