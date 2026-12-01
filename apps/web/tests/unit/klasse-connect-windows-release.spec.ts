import test from "node:test";
import assert from "node:assert/strict";
import { approvedWindowsRelease } from "../../src/lib/klasse-connect/windows-release";
const base="https://downloads.klasse.ao/connect/1.0.0/KLASSE-Connect-Setup.exe";
const hash="a".repeat(64);
test("accepts only approved versioned EXE, never ZIP or untrusted origin",()=>{
  assert.deepEqual(approvedWindowsRelease(base,hash,"1.0.0"),{url:base,sha256:hash,version:"1.0.0"});
  for(const url of [base.replace("Setup.exe","Windows.zip"),base.replace("downloads.klasse.ao","evil.example"),base+"?redirect=x",base+"#x",base.replace("/1.0.0/","/2.0.0/"),base.replace("https:","http:")]) assert.equal(approvedWindowsRelease(url,hash,"1.0.0"),null);
  assert.equal(approvedWindowsRelease(base,"invalid","1.0.0"),null);
  assert.equal(approvedWindowsRelease(base,hash,undefined),null);
});
