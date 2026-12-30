import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

/**
 * PDFs gerados no servidor têm de usar pdf-lib: o renderToBuffer /
 * renderToStream / pdf().toBlob() do @react-pdf/renderer falha no
 * runtime do Worker (Cloudflare), embora funcione em Node.
 *
 * Excluído de propósito: services/klasse-native — processador Node
 * isolado (não corre no Worker) e desactivado em produção; não é
 * um caminho de geração no servidor da aplicação.
 * Templates React-PDF de browser (mini-pauta, pauta trimestral,
 * mapa, useOfficialDocs) também ficam fora: correm no cliente.
 */
const FICHEIROS_SERVIDOR = [
  "../../src/lib/pedagogico/pauta-geral.ts",
  "../../src/lib/pedagogico/pauta-anual.ts",
  "../../src/lib/documentos/oficiaisBatchServer.tsx",
  "../../src/app/api/fiscal/documentos/[documentoId]/pdf/route.ts",
  "../../src/app/api/secretaria/admissoes/save_for_later/route.ts",
  "../../src/lib/operacoes/renderAulaRelatorioPdf.tsx",
  "../../../formacao/app/api/formacao/inscricoes/[id]/comprovativo/route.ts",
  "../../src/lib/horarios/renderHorarioTurmaPdf.tsx",
] as const;

test("geradores de PDF no servidor não importam @react-pdf/renderer", () => {
  for (const ficheiro of FICHEIROS_SERVIDOR) {
    // Comentários podem mencionar o React-PDF (histórico da migração);
    // o que interessa é código: import e chamadas de renderização.
    const fonte = readFileSync(new URL(ficheiro, import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    assert.ok(
      !/(?:from\s+|import\s*\(|require\s*\()\s*["']@react-pdf\/renderer["']/.test(fonte),
      `${ficheiro} importa @react-pdf/renderer — gerar com pdf-lib no servidor`,
    );
    assert.ok(
      !/\brenderTo(?:Buffer|Stream)\b|\.toBlob\s*\(/.test(fonte),
      `${ficheiro} usa renderToBuffer/renderToStream/toBlob do React-PDF`,
    );
  }
});
