import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const read=(p:string)=>readFileSync(join(process.cwd(),p),"utf8");
test("identity visible on mobile and account switch confirms",()=>{
 const topbar=read("src/components/layout/klasse/Topbar.tsx");
 assert.doesNotMatch(topbar,/hidden text-left leading-4 sm:block/);
 assert.match(topbar,/userName \|\| portalTitle/);
 assert.match(topbar,/Não é você\? Trocar de conta/);
 assert.match(topbar,/Sessão activa neste dispositivo/);
 const signOut=read("src/components/auth/SignOutButton.tsx");
 assert.match(signOut,/confirmMessage/);
 assert.match(signOut,/clearOfflineData/);
});
