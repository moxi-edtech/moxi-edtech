import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { formatDocumentoIdentificacao } from "../../src/lib/aluno/documento-identificacao";

test("documento oficial tem precedência e nunca expõe o número integral", () => {
  assert.equal(formatDocumentoIdentificacao({tipo_documento: "Passaporte", numero_documento: "P12345678", bi_numero: "BI99999"}), "Passaporte: ••••5678");
  assert.equal(formatDocumentoIdentificacao({bi_numero: "000123456LA042"}), "BI: ••••A042");
  assert.equal(formatDocumentoIdentificacao({numero_documento: "1234"}), "Documento: ••••");
});

test("identificação vazia ou nula é uma pendência, e BI legado é reaproveitado", () => {
  assert.equal(formatDocumentoIdentificacao({}), null);
  assert.equal(formatDocumentoIdentificacao({numero_documento: "  ", bi_numero: "  "}), null);
  assert.equal(formatDocumentoIdentificacao({numero_documento: " ", bi_numero: " 123456 "}), "BI: ••••3456");
});

test("Direção e Secretaria mostram o mesmo documento desde a primeira página, com a autorização da pesquisa", () => {
  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const direction = read("app/escola/[id]/(portal)/operacoes/alunos/page.tsx");
  const shared = read("app/escola/[id]/(portal)/secretaria/(portal-secretaria)/alunos/page.tsx");
  const search = read("app/api/escolas/[id]/admin/alunos/route.ts");
  const ui = read("components/escola-admin/AlunosListClient.tsx");
  assert.match(direction, /export \{ default \} from ".+secretaria\/\(portal-secretaria\)\/alunos\/page"/);
  assert.match(shared, /guard\.requireRoleInSchool\(\{\s*escolaId: resolvedEscolaId,\s*roles: \[\.\.\.K12_ADMIN_SECRETARIA_ROLE_GROUP\],[\s\S]+listAlunos\([\s\S]+includeDocumento: !documentoRoleError/);
  assert.match(search, /authorizePedagogicalOperation\(s, resolvedEscolaId, user.id, "students.read", K12_ADMIN_SECRETARIA_ROLE_GROUP\)/);
  assert.match(search, /if \(operation.pedagogical\)[\s\S]+academicOnly: true[\s\S]+return NextResponse.json/);
  assert.match(search, /includeDocumento: true/);
  assert.match(ui, /aluno\.documento_identificacao === null[\s\S]+Sem documento[\s\S]+Documento indisponível/);
});
