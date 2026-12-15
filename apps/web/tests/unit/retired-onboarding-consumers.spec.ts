import test from "node:test";
import {execFileSync} from "node:child_process";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
const script=fileURLToPath(new URL("../../../../scripts/ci/check-retired-onboarding-consumers.mjs",import.meta.url));
test("retired onboarding has an enumerated git inventory and no unreviewed path consumers",{skip:!existsSync(script)},()=>{
 const result=execFileSync(process.execPath,[script],{encoding:"utf8"});
 const evidence=JSON.parse(result);
 if(evidence.unreviewedReferences.length||evidence.trackedFiles.length!==5)throw Error("Backup proof incomplete");
 console.log(result.trim());
});
