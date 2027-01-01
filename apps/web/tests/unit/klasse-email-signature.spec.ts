import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { KLASSE_SIGNATURE_HTML, KLASSE_SIGNATURE_BLOCK, KLASSE_SIGNATURE_TEXT, hasKlasseSignature, withKlasseSignatureHtml, withKlasseSignatureText } from "../../../../packages/design-tokens/src/email-signature";
import { render } from "@react-email/render";
import { createElement } from "react";
import { KlasseWelcomeEmail } from "../../src/emails/KlasseWelcomeEmail";
import { BillingRenewalEmail } from "../../src/emails/BillingRenewalEmail";
import { KlasseLifecycleReminderEmail } from "../../src/emails/KlasseLifecycleReminderEmail";
import { sendMail as sendWebMail, buildKlasseEmailHtml, buildInviteEmail, buildResetPasswordEmail } from "../../src/lib/mailer";
import { sendMail as sendFormacaoMail, buildFormacaoCredentialsEmail, buildFormadorAccessEmail } from "../../../formacao/lib/mailer";

const marker = /data-klasse-signature="institutional-v1"/g;
const one = (html: string) => {
  assert.equal((html.match(marker) ?? []).length, 1);
  assert.ok(html.includes("https://app.klasse.ao/logo-klasse-ui.png"));
  assert.ok(html.includes("tel:+244933349106"));
  assert.ok(html.includes("mailto:contato@klasse.ao"));
  assert.ok(html.includes("#2B7D48"));
  assert.ok(html.includes("#E3B23C"));
  assert.equal(withKlasseSignatureHtml(html), html);
};

test("assinatura fiel ao ficheiro aprovado, única, sem JS nem tracking", () => {
  one(KLASSE_SIGNATURE_HTML);
  assert.doesNotMatch(KLASSE_SIGNATURE_HTML, /<script|<svg|<iframe|<form|https:\/\/.*[?&]utm_/i);
  assert.match(KLASSE_SIGNATURE_HTML, /alt="KLASSE"/);
  const fragment = withKlasseSignatureHtml("<p>Conteúdo original</p>");
  one(fragment);
  assert.ok(fragment.startsWith("<p>Conteúdo original</p>"));
  const full = withKlasseSignatureHtml("<html><body><p>Original</p></body></html>");
  one(full);
  assert.ok(full.endsWith(KLASSE_SIGNATURE_BLOCK + "</body></html>"));
  assert.ok(hasKlasseSignature(KLASSE_SIGNATURE_BLOCK));
  assert.equal(withKlasseSignatureText(KLASSE_SIGNATURE_TEXT), KLASSE_SIGNATURE_TEXT);
  assert.equal(withKlasseSignatureText(KLASSE_SIGNATURE_TEXT.replace(/ /g, "&nbsp;")), KLASSE_SIGNATURE_TEXT.replace(/ /g, "&nbsp;"));
  assert.equal(withKlasseSignatureText("Original"), "Original\n\n" + KLASSE_SIGNATURE_TEXT);
});

test("layout comum mantém nota, CTA e rodapé legal", () => {
  const html=buildKlasseEmailHtml({title:"Aviso",bodyHtml:"<p>Conteúdo</p>",footerNote:"Nota original",action:{label:"Abrir",url:"https://app.klasse.ao/login"}});
  one(html);
  for (const token of ["Nota original","Conteúdo","https://app.klasse.ao/login","Moxi Soluções"]) assert.ok(html.includes(token));
  one(buildInviteEmail({escolaNome:"Escola QA",onboardingUrl:"https://app.klasse.ao/login",convidadoEmail:"qa@example.invalid"}).html);
  one(buildResetPasswordEmail({resetUrl:"https://app.klasse.ao/reset-password"}).html);
});

test("três modelos React Email realmente renderizados", async () => {
  const entries = [
    createElement(KlasseWelcomeEmail, {}),
    createElement(BillingRenewalEmail, {escolaNome:"QA",plano:"Essencial",valor:"80000 Kz",dataRenovacao:"1 Janeiro",diasRestantes:3,referencia:"QA",linkPagamento:"https://app.klasse.ao/login"}),
    createElement(KlasseLifecycleReminderEmail, {title:"Aviso QA",previewText:"QA",centroNome:"Alfa",message:"Original",actionUrl:"https://app.klasse.ao/login"}),
  ];
  for (const entry of entries) {
    const html=await render(entry);
    one(html);
    const text=withKlasseSignatureText(await render(entry,{plainText:true}));
    assert.equal(withKlasseSignatureText(text),text);
    assert.ok(text.includes("contato@klasse.ao"));
  }
});

test("Formação: formandos e formadores têm assinatura e conservam o corpo", () => {
  const emails=[
    buildFormacaoCredentialsEmail({nome:"Nome QA",email:"qa@example.invalid",escolaNome:"Alfa",cursoNome:"Curso QA",cohortNome:"Turma QA"}),
    buildFormadorAccessEmail({nome:"Nome QA",email:"qa@example.invalid",escolaNome:"Alfa"}),
  ];
  for(const mail of emails) {
    one(mail.html);
    assert.ok(mail.html.includes("qa@example.invalid"));
    assert.ok(mail.text.includes("contato@klasse.ao"));
  }
});

test("13 candidatos Auth usam o mesmo HTML, preservam CTA/token e continuam draft", () => {
  const auth=JSON.parse(readFileSync(new URL("../../../../supabase/templates/klasse-auth-draft.json",import.meta.url),"utf8"));
  assert.equal(auth.status,"draft-not-applied");
  assert.equal(Object.keys(auth.templates).length,13);
  for(const [key,tem] of Object.entries(auth.templates) as [string,{subject:string,html:string}][]){
    one(tem.html);
    assert.ok(tem.html.includes(KLASSE_SIGNATURE_BLOCK),key);
    assert.ok(tem.subject.includes("KLASSE"));
  }
  for(const key of ["confirmation","invite","magic_link","email_change"]) assert.match(auth.templates[key].html,/\{\{ \.ConfirmationURL \}\}/);
  assert.match(auth.templates.recovery.html,/https:\/\/app\.klasse\.ao\/reset-password#token_hash=\{\{ \.TokenHash \}\}/);
  assert.match(auth.templates.reauthentication.html,/\{\{ \.Token \}\}/);
});

test("transportes Web/Formação: Resend simulado, assinatura única e chave original", async () => {
  const previousKey=process.env.RESEND_API_KEY, previousFrom=process.env.RESEND_FROM_EMAIL;
  const payloads: Array<{headers: Headers; body: {html:string;text:string;subject:string;to:string[]}}>=[];
  const originalFetch=globalThis.fetch;
  process.env.RESEND_API_KEY="re_test_signature_never_send";
  process.env.RESEND_FROM_EMAIL="KLASSE <qa@example.invalid>";
  globalThis.fetch=async (input, init) => {
    const request=new Request(input,init);
    assert.equal(new URL(request.url).hostname,"api.resend.com");
    payloads.push({headers:request.headers,body:await request.json()});
    return new Response(JSON.stringify({id:"mock-only"}),{status:200,headers:{"Content-Type":"application/json"}});
  };
  try{
    const mail={to:"qa@example.invalid",subject:"Original",html:"<p>Texto original</p>",text:"Texto original"};
    assert.ok((await sendWebMail({...mail,idempotencyKey:"original-key"})).ok);
    assert.ok((await sendFormacaoMail(mail)).ok);
    assert.ok((await sendWebMail({...mail,html:withKlasseSignatureHtml(mail.html),text:withKlasseSignatureText(mail.text),idempotencyKey:"second-key"})).ok);
    assert.equal(payloads.length,3);
    for(const {body} of payloads){
      one(body.html);
      assert.equal(body.text,withKlasseSignatureText(mail.text));
      assert.equal(body.subject,mail.subject);
      assert.deepEqual(body.to,[mail.to]);
    }
    assert.equal(payloads[0].headers.get("Idempotency-Key"),"original-key");
    assert.equal(payloads[2].headers.get("Idempotency-Key"),"second-key");
  }finally{
    globalThis.fetch=originalFetch;
    if(previousKey===undefined)delete process.env.RESEND_API_KEY;else process.env.RESEND_API_KEY=previousKey;
    if(previousFrom===undefined)delete process.env.RESEND_FROM_EMAIL;else process.env.RESEND_FROM_EMAIL=previousFrom;
  }
});
