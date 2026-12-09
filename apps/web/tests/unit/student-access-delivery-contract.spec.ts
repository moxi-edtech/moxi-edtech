import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

test("print is a local preparation, not a notification or premature release",()=>{
 const source=read("../../../../supabase/migration_candidates/student_access_print_delivery.sql");
 const start=source.indexOf("IF p_canal = 'print' THEN");
 const stop=source.indexOf("  FOR row IN",start);
 assert.ok(start>=0&&stop>start);
 const print=source.slice(start,stop);
 assert.match(print,/a\.escola_id=p_escola_id/);
 assert.match(print,/a\.acesso_bloqueado/);
 assert.match(print,/NULL::text, v_request_id, false/);
 assert.match(print,/RETURN;/);
 assert.doesNotMatch(print,/INSERT INTO|UPDATE public\.alunos|enqueue_outbox_event/);
 assert.match(source,/internal\.identity_school_authorize\(p_escola_id\)/);
 assert.match(source,/internal\.assert_student_access_capacity\(p_escola_id,v_additional\)/);
 assert.match(source,/internal\.assert_student_access_capacity\(p_escola_id,1\)/);
 assert.match(source,/REVOKE EXECUTE ON FUNCTION public\.liberar_acesso_alunos_v2/);
});

test("delivery respects selection and does not reset existing passwords",()=>{
 const route=read("../../src/app/api/secretaria/alunos/liberar-acesso/route.ts");
 assert.match(route,/if \(canal === "email"\)/);
 assert.match(route,/sent\.ok \? "email_accepted" : "delivery_failed"/);
 assert.match(route,/resetExistingPassword: false/);
 assert.match(route,/status: partial \? 207 : 200/);
 assert.match(route,/"Cache-Control": "no-store"/);
});

test("notification preparation does not rewrite another channel",()=>{
 const source=read("../../src/app/api/jobs/outbox/route.ts");
 const worker=source.slice(source.indexOf("async function provisionStudent("),source.indexOf("// Operational receipts"));
 assert.match(worker,/\.eq\("canal", canal\)/);
 assert.match(worker,/destino: canal === "whatsapp" \? telefone : aluno\.email/);
 assert.doesNotMatch(worker,/\.update\(\{\s*canal,/);
});

test("partial success preserves real printable credentials",()=>{
 const source=read("../../src/components/secretaria/AcessoPortalManager.tsx");
 assert.match(source,/hasReleaseResults/);
 assert.match(source,/item\.login && item\.senha/);
 assert.match(source,/requires_password_reset/);
 assert.doesNotMatch(source,/item\.senha \|\| "\*+"/);
});
