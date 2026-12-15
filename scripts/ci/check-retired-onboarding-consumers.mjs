// Run inside a Git checkout before deleting the retired onboarding directory.
// The whole tracked tree, not the search index, is the source of evidence.
import {execFileSync} from "node:child_process";
const git=(args)=>execFileSync("git",args,{encoding:"utf8",maxBuffer:16*1024*1024});
const root=git(["rev-parse","--show-toplevel"]).trim();
const prefix="apps/web/src/components/escola/onboarding.bak/";
const list=git(["-C",root,"ls-files","-z","--",prefix]).split("\0").filter(Boolean);
if(!list.length)throw Error("No tracked backup files: inspect the deletion separately.");
const expected=["AcademicStep1.tsx","AcademicStep2.tsx","AcademicStep2Config.tsx","AcademicSetupWizard.tsx","academicSetupTypes.ts"].map(x=>prefix+"onboarding/"+x).sort();
if(JSON.stringify(list.sort())!==JSON.stringify(expected))throw Error("Unexpected backup inventory: "+JSON.stringify(list));
const allowed=new Set(["apps/web/tsconfig.json","scripts/check-klasse-operational-theme-scope.mjs","docs/product/KLASSE_THEME_P0_OPERACOES_20261122.md","docs/product/ACADEMIC_OPERATIONAL_PREFLIGHT.md","scripts/ci/check-retired-onboarding-consumers.mjs","apps/web/tests/unit/retired-onboarding-consumers.spec.ts"]);
let refs="";
try{refs=git(["-C",root,"grep","-I","-n","-F","onboarding.bak","--",".",":(exclude)"+prefix+"**"]);}catch(error){if(error.status!==1)throw error;}
const entries=refs.trim().split("\n").filter(Boolean);
const unexpected=entries.filter(line=>!allowed.has(line.slice(0,line.indexOf(":"))));
if(unexpected.length)throw Error("Backup consumer or unreviewed reference:\n"+unexpected.join("\n"));
console.log(JSON.stringify({trackedFiles:list,reviewedReferences:entries,unreviewedReferences:unexpected,proof:"tracked-tree static reference scan; follow with build after deletion"}));
