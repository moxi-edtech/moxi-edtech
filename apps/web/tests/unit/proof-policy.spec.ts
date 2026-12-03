import assert from "node:assert/strict";
import { test } from "node:test";
import { proofGroups, scaledProofDimensions, proofSizeLimit, proofFileError, proofImageDimensions, MAX_PROOF_IMAGE_BYTES, MAX_PROOF_PDF_BYTES } from "../../src/lib/financeiro/proof-policy";

test("groups cover each selected month exactly once, including mixed transfers", () => {
  const items = [{id:"a"},{id:"b"},{id:"c"}];
  const groups = proofGroups(items,{a:0,b:0,c:2});
  assert.deepEqual(groups.map(group => group.rows.map(row => row.id)),[["a","b"],["c"]]);
  assert.deepEqual(proofGroups(items,{}).map(group=>group.rows.length),[3]);
  assert.deepEqual(proofGroups(items,{a:0,b:1,c:2}).map(group=>group.rows.length),[1,1,1]);
  assert.equal(proofGroups(items.slice().reverse(),{a:0,b:0,c:2})[0].key,groups[0].key);
});
test("both portrait and landscape are resized without enlarging small images", () => {
  assert.deepEqual(scaledProofDimensions(3000,4000),{width:1200,height:1600});
  assert.deepEqual(scaledProofDimensions(4000,3000),{width:1600,height:1200});
  assert.deepEqual(scaledProofDimensions(600,800),{width:600,height:800});
  assert.throws(()=>scaledProofDimensions(8000,8000));
  assert.throws(()=>scaledProofDimensions(0,100));
});
test("file size policy bounds server bodies and accepts raw images for client compression", () => {
  assert.equal(proofSizeLimit("application/pdf"),MAX_PROOF_PDF_BYTES);
  assert.equal(proofSizeLimit("image/webp"),MAX_PROOF_IMAGE_BYTES);
  assert.equal(proofFileError({type:"image/png",size:8*1024*1024}),null);
  assert.match(proofFileError({type:"application/pdf",size:MAX_PROOF_PDF_BYTES+1})!,/4 MB/);
  assert.ok(proofFileError({type:"image/png",size:21*1024*1024}));
  assert.ok(proofFileError({type:"image/png",size:0}));
  assert.ok(proofFileError({type:"text/html",size:1}));
});
test("dimension metadata supports PNG, JPEG and WebP before decoding", () => {
  const png=new Uint8Array(24);const view=new DataView(png.buffer);view.setUint32(16,1600);view.setUint32(20,1200);
  assert.deepEqual(proofImageDimensions("image/png",png),{width:1600,height:1200});
  const jpg=new Uint8Array([255,216,255,192,0,7,8,4,176,6,64]);
  assert.deepEqual(proofImageDimensions("image/jpeg",jpg),{width:1600,height:1200});
  const webp=new Uint8Array(30);webp.set([86,80,56,88],12);webp.set([63,6,0,175,4,0],24);
  assert.deepEqual(proofImageDimensions("image/webp",webp),{width:1600,height:1200});
  webp[20]=2;assert.throws(()=>proofImageDimensions("image/webp",webp));
  assert.throws(()=>proofImageDimensions("image/jpeg",new Uint8Array([255,216])));
});
