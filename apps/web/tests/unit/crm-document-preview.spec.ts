import test from "node:test";
import assert from "node:assert/strict";
import {documentPreviewKind,safeDocumentMediaType,documentPending} from "../../src/lib/crm/document-preview";
test("document preview supports isolated media and read-only spreadsheets, not executable formats",()=>{
 assert.equal(documentPreviewKind("request/file.PDF"),"media");
 assert.equal(documentPreviewKind("request/list.xlsx"),"sheet");
 assert.equal(documentPreviewKind("request/list.csv"),"sheet");
 assert.equal(documentPreviewKind("request/file.docx"),null);
 assert.equal(documentPreviewKind("request/file.svg"),null);
 assert.equal(documentPreviewKind("request/file.html"),null);
});
test("inline media requires matching path, declared content type and magic",()=>{
 const pdf=new TextEncoder().encode("%PDF-1.7");
 assert.equal(safeDocumentMediaType(pdf,"application/pdf","file.pdf"),"application/pdf");
 assert.equal(safeDocumentMediaType(pdf,"text/html","file.pdf"),null);
 assert.equal(safeDocumentMediaType(pdf,"application/pdf","file.png"),null);
 assert.equal(safeDocumentMediaType(new TextEncoder().encode("<html>"),"application/pdf","file.pdf"),null);
 assert.equal(safeDocumentMediaType(Uint8Array.from([137,80,78,71,13,10,26,10]),"image/png","file.png"),"image/png");
});
test("new document badge counts reviewable pending states, not resolved returns",()=>{
 assert.equal(documentPending("pendente"),true);
 assert.equal(documentPending("pronto_para_klasse"),true);
 assert.equal(documentPending("aprovado"),false);
 assert.equal(documentPending("rejeitado"),false);
 assert.equal(documentPending("pendencia_cliente"),false);
});
