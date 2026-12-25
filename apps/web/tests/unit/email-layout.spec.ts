import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";

// Todos os e-mails saem com o mesmo layout KLASSE do reset Auth:
// cartão 560px, marca verde, acção dourada, rodapé comum. HTML cru
// (<p>texto</p>) foi o defeito do digest de prazos de notas.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const shell = read("../../src/lib/email-layout.ts");
const mailer = read("../../src/lib/mailer.ts");
const outbox = read("../../src/app/api/jobs/outbox/route.ts");

test("layout comum tem os tokens do template Auth", () => {
  assert.match(shell, /export function buildKlasseEmailHtml/);
  assert.match(shell, /max-width:560px/);
  assert.match(shell, /#1F6B3B/);
  assert.match(shell, /background:#E3B23C/);
  assert.match(shell, /KLASSE · Plataforma de Gestão Escolar/);
  // mailer re-exporta o shell: uma só fonte, API existente intacta.
  assert.match(mailer, /export \{ buildKlasseEmailHtml \}/);
  assert.doesNotMatch(mailer, /export function buildKlasseEmailHtml/);
});

test("builders inline usam o layout comum, sem cartão duplicado", () => {
  assert.ok((mailer.match(/buildKlasseEmailHtml\(\{/g) ?? []).length >= 6);
  assert.doesNotMatch(mailer, /max-width:465px/);
  assert.doesNotMatch(shell, /max-width:465px/);
});

test("outbox nunca envia HTML cru", () => {
  assert.doesNotMatch(outbox, /html:"<p>"|html:'<p>/);
  assert.match(outbox, /buildKlasseEmailHtml\(\{title:subject\.replace/);
});

// Varredura de remetentes: todo o ficheiro que chama sendMail/sendEmail
// constrói o HTML pelo shell ou por um builder build*Email do mailer
// (que por sua vez usa o shell/react-email KLASSE). Um remetente novo
// sem builder falha aqui em vez de sair cru em produção.
const SRC = new URL("../../src/", import.meta.url).pathname;
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

test("guard varre sendMail: nenhum remetente com HTML cru ou passthrough", () => {
  const senders = sourceFiles(SRC)
    .map((path) => ({ path: relative(SRC, path), source: readFileSync(path, "utf8") }))
    .filter(({ source }) => /\bsendMail\(|\bsendEmail\(/.test(source))
    .filter(({ path }) => path !== "lib/mailer.ts");
  assert.ok(senders.length >= 15, `remetentes encontrados: ${senders.length}`);
  for (const { path, source } of senders) {
    assert.match(source, /buildKlasseEmailHtml|build\w*Email/, `${path}: sem builder do shell`);
    assert.doesNotMatch(source, /html:\s*[`"']</, `${path}: HTML cru inline`);
    assert.doesNotMatch(source, /html:\s*isHtml/, `${path}: passthrough isHtml`);
    assert.doesNotMatch(source, /\bhtml:\s*message\b/, `${path}: passthrough da mensagem`);
  }
  const paths = senders.map(({ path }) => path);
  assert.ok(paths.includes("lib/student-integrity/deliver-access-invitation.ts"));
  assert.ok(paths.includes("app/api/super-admin/mailer/send/route.ts"));
});
