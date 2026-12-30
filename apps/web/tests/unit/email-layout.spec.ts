import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Todos os e-mails saem com o mesmo layout KLASSE do reset Auth:
// cartão 560px, marca verde, acção dourada, rodapé comum. HTML cru
// (<p>texto</p>) foi o defeito do digest de prazos de notas.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const mailer = read("../../src/lib/mailer.ts");
const outbox = read("../../src/app/api/jobs/outbox/route.ts");
const signature = read("../../../../packages/design-tokens/src/email-signature.ts");

test("layout comum tem os tokens do template Auth", () => {
  assert.match(mailer, /export function buildKlasseEmailHtml/);
  assert.match(mailer, /max-width:560px/);
  assert.match(mailer, /#1F6B3B/);
  assert.match(mailer, /background:#E3B23C/);
  // O rodapé original foi substituído pela assinatura aprovada, partilhada com Auth.
  assert.match(mailer, /\$\{KLASSE_SIGNATURE_BLOCK\}/);
  assert.match(signature, /Sistema de gestão escolar/);
  assert.match(signature, /https:\/\/app\.klasse\.ao\/logo-klasse-ui\.png/);
  assert.match(signature, /tel:\+244933349106/);
  assert.match(signature, /mailto:contato@klasse\.ao/);
});

test("builders inline usam o layout comum, sem cartão duplicado", () => {
  assert.ok((mailer.match(/buildKlasseEmailHtml\(\{/g) ?? []).length >= 6);
  assert.doesNotMatch(mailer, /max-width:465px/);
});

test("outbox nunca envia HTML cru", () => {
  assert.doesNotMatch(outbox, /html:"<p>"|html:'<p>/);
  assert.match(outbox, /buildKlasseEmailHtml\(\{title:subject\.replace/);
});
