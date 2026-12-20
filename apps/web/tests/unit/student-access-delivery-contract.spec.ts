import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

test("print is a local preparation, not a notification or premature release",()=>{
 const source=read("../../../../supabase/migrations/20280129063500_student_access_delivery_contract.sql");
 const start=source.indexOf("IF p_canal = 'print' THEN");
 const stop=source.indexOf("  FOR v_student IN",start);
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
 assert.match(route,/gerarCredenciais && canal === "print"/);
 assert.doesNotMatch(route,/sendMail\(/);
 assert.match(route,/provisionStudentAccessForOperator\(s, user.id, escolaId, row.aluno_id, false\)/);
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

test("new invitations are scoped, time limited and worker-owned",()=>{
 const route=read("../../src/app/api/jobs/outbox/route.ts");
 const auth=read("../../src/app/api/alunos/ativar-acesso/route.ts");
 const claim=read("../../../../supabase/migrations/20280204064500_student_access_invitation_without_bi.sql");
 assert.match(route,/payload.delivery_contract === 2/);
 assert.match(route,/student-access-delivery:/);
 assert.match(route,/deliverStudentAccessInvitation/);
 const delivery=read("../../src/lib/student-integrity/deliver-access-invitation.ts");
 assert.match(delivery,/if\(!sent.ok\) throw new Error\("STUDENT_ACCESS_EMAIL_FAILED"\)/);
 assert.match(auth,/verifyActivationToken\(body.data.token\)/);
 assert.match(auth,/context.purpose!=="student_invitation"/);
 assert.match(auth,/consume_student_access_invitation_v1/);
 assert.match(claim,/n.status IS DISTINCT FROM 'sent'/);
 assert.match(claim,/n.destino IS DISTINCT FROM target/);
 assert.match(claim,/n.payload->>'token_hash' IS DISTINCT FROM p_token_hash/);
 assert.match(claim,/activation_consumed_at/);
 assert.match(claim,/internal.student_identity_fence\(p_escola_id\)/);
 assert.match(claim,/GRANT EXECUTE ON FUNCTION public.consume_student_access_invitation_v1\(uuid,uuid,uuid,text\) TO service_role/);
 assert.doesNotMatch(auth,/callAuthAdminJob|body\.data\.bi/);
 assert.doesNotMatch(delivery,/bi_numero|Confirme o BI/);
});

test("printing is isolated and uses text nodes, not the full student list",()=>{
 const source=read("../../src/components/secretaria/AcessoPortalManager.tsx");
 const print=read("../../src/lib/client/student-access-print.ts");
 assert.match(source,/printStudentAccessCredentials\(liberados\)/);
 assert.match(source,/printStudentAccessCredentials\(\[item\]\)/);
 assert.doesNotMatch(source,/window\.print\(\)/);
 assert.match(print,/el\.textContent = value/);
 assert.doesNotMatch(print,/innerHTML|document\.write|localStorage|sessionStorage/);
});
test("activation token rejects tampering and expiry and preserves exact delivery ID",async()=>{
 const previous=process.env.ACTIVATION_LINK_SECRET;
 process.env.ACTIVATION_LINK_SECRET="fixture-only-token-secret";
 try {
  const {createActivationToken,verifyActivationToken}=await import(new URL("../../src/lib/activationLink.ts",import.meta.url).href);
  const payload={escola_id:"fixture-school",escola_nome:"Fixture",delivery_id:"fixture-delivery",exp:Math.floor(Date.now()/1000)+60};
  const token=createActivationToken(payload);
  assert.ok(token);
  assert.equal(verifyActivationToken(token)?.delivery_id,payload.delivery_id);
  assert.equal(verifyActivationToken(token+".extra"),null);
  assert.equal(verifyActivationToken(token.slice(0,-1)+(token.endsWith("A")?"B":"A")),null);
  const expired=createActivationToken({...payload,exp:Math.floor(Date.now()/1000)-60});
  assert.equal(verifyActivationToken(expired!),null);
 } finally {
  if(previous===undefined) delete process.env.ACTIVATION_LINK_SECRET;
  else process.env.ACTIVATION_LINK_SECRET=previous;
 }
});


test("digital access queues both available channels independently with honest partial results",()=>{
 const route=read("../../src/app/api/secretaria/alunos/liberar-acesso/route.ts");
 const ui=read("../../src/components/secretaria/AcessoPortalManager.tsx");
 assert.match(route,/canal === "digital" \? \["whatsapp", "email"\]/);
 assert.match(route,/p_canal: deliveryChannel/);
 assert.match(route,/channelErrors\.push\(deliveryChannel\)/);
 assert.match(route,/channelErrors\.length > 0 \|\| activationFailed/);
 assert.match(route,/const returned = new Set\(detalhes\.map\(d => d\.id\)\)/);
 assert.match(ui,/Envio digital \(recomendado\)/);
});
