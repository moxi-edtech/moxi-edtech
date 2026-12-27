import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// O schedule diário dos prazos de notas chama o outbox limitado ao tópico
// do digest; essa execução nunca pode tocar outros tópicos/filas.
const route = readFileSync(
  new URL("../../src/app/api/jobs/outbox/route.ts", import.meta.url),
  "utf8",
);

test("topic limitado só aceita os quatro tópicos declarados", () => {
  assert.match(route, /topicParam !== "grade_deadline_digest_email" && topicParam !== "saas_billing_whatsapp" && topicParam !== "grade_deadline_whatsapp" && topicParam !== "director_whatsapp_notice"/);
  assert.match(route, /topic_not_allowed/);
});

test("ramo limitado retorna antes dos outros processadores", () => {
  const scoped = route.indexOf('searchParams.get("topic")');
  const billing = route.indexOf("saas_billing_queue_reminders");
  const whatsapp = route.indexOf("processWhatsappNotifications(admin)");
  assert.ok(scoped > -1 && billing > scoped && whatsapp > scoped);
  const branch = route.slice(scoped, billing);
  assert.match(branch, /processTopic\("grade_deadline_digest_email"/);
  assert.doesNotMatch(branch, /auth_provision_student|processWhatsappNotifications|processCommunicationOutbox/);
});

test("piloto desligado não reclama tópico académico WhatsApp",()=>{assert.match(route,/topicParam === "grade_deadline_whatsapp" && !isAcademicWhatsappReady\(\)/);assert.match(route,/isAcademicWhatsappReady\(\) \? await processTopic\("grade_deadline_whatsapp"/);});

test("pilot director disabled never claims topic",()=>{assert.match(route,/topicParam==="director_whatsapp_notice"&&!isDirectorWhatsappReady\(\)/);assert.match(route,/isDirectorWhatsappReady\(\)\?await processTopic\("director_whatsapp_notice"/);});
