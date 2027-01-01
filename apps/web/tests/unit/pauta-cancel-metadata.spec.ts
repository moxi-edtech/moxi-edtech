import assert from "node:assert/strict";
import {test} from "node:test";
import {existsSync,readFileSync} from "node:fs";
import ts from "typescript";
const appRoot=existsSync("apps/web/src")?"apps/web/":"";
const repoRoot=appRoot?"":"../../";
const read=(path:string)=>readFileSync(appRoot+path,"utf8");
const route="src/app/api/secretaria/documentos-oficiais/lote/";
test("scoped cancellation metadata is additive and retry rejects cancellation before dispatch",()=>{
 const sql=readFileSync(repoRoot+"supabase/ops/candidates/pedagogical_document_cancel_metadata_v1.sql","utf8");
 assert.match(sql,/md5\(d\) IS DISTINCT FROM '9742b156898e12c4320de00e77a9affb'/);
 assert.match(sql,/fragment:=\$s\$'periodo_letivo_id',j.periodo_letivo_id,'status',j.status,/);
 assert.match(sql,/'cancel_requested_at',j.cancel_requested_at,/);
 assert.match(sql,/length\(fragment\)<>2/);
 assert.match(sql,/p.proacl IS NOT DISTINCT FROM baseline_acl/);
 assert.doesNotMatch(sql,/GRANT\s|ALTER TABLE|error_message/);
 const list=read(route+"route.ts");
 assert.match(list,/cancel_requested_at:j.cancel_requested_at\?\?null/);
 const retry=read(route+"reprocess/route.ts");
 const cancelled=retry.indexOf("if(original.data.job.cancel_requested_at)");
 const claim=retry.indexOf("await checkDirectRetry(escolaId,parsed.data.job_id");
 assert.ok(cancelled>0&&claim>cancelled,"DP cancellation must be rejected before claiming or dispatching");
 assert.match(retry,/if\(original.data.job.cancel_requested_at\).*status:409/);
});
test("cancelled is only FAILED plus authoritative cancelled timestamp, never genuine failure or success",()=>{
 const ui=read("src/components/secretaria/DocumentosOficiaisBatchClient.tsx");
 const start=ui.indexOf("const jobDisplayStatus =");
 const end=ui.indexOf("type ToastState",start);
 assert.ok(start>0&&end>start);
 const js=ts.transpileModule(ui.slice(start,end)+"\nreturn jobDisplayStatus;",{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 const display=new Function(js)();
 for(const [status,cancel_requested_at,expected] of [
  ["FAILED","2026-12-30","CANCELLED"],["FAILED",null,"FAILED"],
  ["PROCESSING","2026-12-30","CANCEL_REQUESTED"],["PROCESSING",null,"PROCESSING"],
  ["SUCCESS",null,"SUCCESS"],["SUCCESS","2026-12-30","SUCCESS"]
 ])assert.equal(display({status,cancel_requested_at}),expected);
 assert.match(ui,/latestStatus === "CANCELLED" \? "CANCELLED"/);
 assert.match(ui,/effectiveStatus === "CANCELLED"\s*\? "Lote cancelado\."/);
 assert.match(ui,/jobDisplayStatus\(job\) === "CANCELLED" \? "bg-muted text-muted-foreground"/);
 assert.match(ui,/jobDisplayStatus\(job\) === "CANCELLED" \? "Não concluídas" : "Falhas"/);
 assert.match(ui,/canIssue && job.status === "FAILED" && !job.cancel_requested_at/);
 assert.match(ui,/\{job.status === "FAILED" && !job.cancel_requested_at && \(/);
});
