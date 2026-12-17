import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(p:string)=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
test("setup prepares missing curricula in one bounded request and leaves publication separate",()=>{
 const ui=read("src/components/escola/settings/PendingCurriculumResolution.tsx");
 const route=read("src/app/api/escolas/[id]/disciplinas/self-service/route.ts");
 const start=ui.indexOf("async function prepareBatch()");
 const end=ui.indexOf("return <section",start);
 const batch=ui.slice(start,end);
 assert.match(batch,/missing.slice\(0,20\)/);
 assert.match(batch,/action:"prepare-missing"/);
 assert.match(batch,/invalidateSetupStateCache\(escolaId\)/);
 assert.doesNotMatch(batch,/publishCurriculum|rebuildTurmas|autoGenerateTurmas/);
 assert.match(route,/rpc\("curriculo_prepare_missing_batch_v1"/);
 assert.match(route,/items.length!==scopes.length/);
 assert.match(route,/\.max\(20\)/);
 assert.match(ui,/closeGuardRef.current=guard/);
});
