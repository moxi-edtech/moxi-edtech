import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import QRCode from "../../src/components/ui/DocumentQRCode";
import { ReciboPagamentoDuasVias } from "../../src/components/financeiro/ReciboPagamentoCompacto";

const validationUrl = "https://app.klasse.ao/documentos/test-document?hash=" + "a".repeat(64);

test("document QR renders SVG through native ESM SSR", () => {
  const html = renderToStaticMarkup(createElement(QRCode, { value: validationUrl, size: 60 }));
  assert.match(html, /<svg[^>]*height="60"[^>]*viewBox="0 0 \d+ \d+"/);
  assert.equal((html.match(/<path /g) ?? []).length, 2);
});

const props = {
  escolaNome: "Escola de teste", alunoNome: "Aluno de teste", alunoBi: "—",
  classeNome: "10.ª", cursoNome: "Teste", turmaNome: "10.ª A",
  referencia: "Dezembro/2026", metodo: "numerario", valorPago: 1000,
  dataPagamento: "09/12/2026", numero: "000001", publicId: "test-document",
  urlValidacao: validationUrl, logoUrl: null,
  itensDetalhados: [{ referencia: "Dezembro/2026", valor: 1000 }],
};

test("receipt renders both copies and both QR codes on the server", () => {
  const html = renderToStaticMarkup(createElement(ReciboPagamentoDuasVias, props));
  assert.match(html, /Via da Secretaria/);
  assert.match(html, /Via do Aluno\/Encarregado/);
  assert.equal((html.match(/<svg /g) ?? []).length, 2);
  assert.equal((html.match(/ID: test-document/g) ?? []).length, 2);
  assert.match(html, /000001/);
});

test("legacy receipt without validation URL still renders both copies", () => {
  const html = renderToStaticMarkup(createElement(ReciboPagamentoDuasVias, { ...props, urlValidacao: null }));
  assert.match(html, /Via da Secretaria/);
  assert.match(html, /Via do Aluno\/Encarregado/);
  assert.doesNotMatch(html, /<svg /);
});


test("document QR renders in React Server Components edge runtime", () => {
  const app = fileURLToPath(new URL("../../", import.meta.url));
  const script = `
    import { createElement } from "react";
    import { renderToReadableStream } from "react-server-dom-webpack/server.edge";
    import QRCode from "./src/components/ui/DocumentQRCode.ts";
    const stream = await renderToReadableStream(
      createElement(QRCode, { value: ${JSON.stringify(validationUrl)}, size: 60 }),
      {}, { onError: error => { console.error(error.message); process.exitCode = 1; } },
    );
    const body = await new Response(stream).text();
    if (!body.includes('"svg"') || !body.includes('"path"')) throw Error("RSC QR missing");
  `;
  execFileSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--input-type=module", "-e", script], {
    cwd: app, timeout: 15000, stdio: "pipe",
  });
});
