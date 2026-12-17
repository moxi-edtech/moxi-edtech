import assert from "node:assert/strict";
import { test } from "node:test";
import { archiveReviewedDocument, archiveReviewedPapAct, documentarySha256, documentarySourcePath, documentaryMime, type DocumentaryArchiveIO } from "../../src/lib/academico/raa-documentary-archive";
import { documentaryBalcaoOperation, isDocumentaryBalcaoRole } from "../../src/lib/rematricula/raa-documentary-operation";

const ids = Array.from({length: 8}, (_, i) => "00000000-0000-4000-8000-" + String(i + 1).padStart(12, "0"));
const bytes = Buffer.from("%PDF-1.4\nsynthetic review fixture");
const c = { escolaId: ids[0], alunoId: ids[1], candidaturaId: ids[2], historicoId: ids[3],
  disciplinaId: ids[4], matriculaId: ids[5], expectedSha256: documentarySha256(bytes) };
function fixture() {
  let archived: Buffer | undefined;
  let path = "";
  let version = "v1";
  let writes = 0;
  const io: DocumentaryArchiveIO = {
    readSource: async () => new Blob([bytes]),
    uploadOnce: async (p, value) => { writes++; if (archived) throw new Error("duplicate"); path = p; archived = Buffer.from(value); },
    readArchive: async () => new Blob([archived ?? Buffer.alloc(0)]),
    getArchiveObject: async () => ({ id: ids[6], version, name: path }),
  };
  return { io, writes: () => writes, corrupt: () => { archived = Buffer.from("%PDF-1.4\nchanged"); },
    changeVersion: () => { version = "v2"; } };
}
test("archive preserves exact reviewed bytes, server digest, stable version and retry", async () => {
  const f = fixture();
  const first = await archiveReviewedDocument(c, f.io);
  const retry = await archiveReviewedDocument(c, f.io);
  assert.deepEqual(first, { objectId: ids[6], version: "v1", sha256: c.expectedSha256 });
  assert.deepEqual(retry, first);
  assert.equal(f.writes(), 2);
  f.corrupt();
  await assert.rejects(archiveReviewedDocument(c, f.io), /ARCHIVE_MISMATCH/);
});
test("changed document is rejected before any privileged write", async () => {
  const f = fixture();
  await assert.rejects(archiveReviewedDocument({...c, expectedSha256: "0".repeat(64)}, f.io), /CHANGED_REVIEW_REQUIRED/);
  assert.equal(f.writes(), 0);
});
test("metadata version change during readback is rejected", async () => {
  const f = fixture();
  const original = f.io.readArchive;
  f.io.readArchive = async () => { const b = await original(""); f.changeVersion(); return b; };
  await assert.rejects(archiveReviewedDocument(c, f.io), /ARCHIVE_MISMATCH/);
});
test("only the persisted school/candidate document path is accepted; WebP bytes are preserved", () => {
  const path = c.escolaId + "/" + c.candidaturaId + "/certificado_001.webp";
  assert.equal(documentarySourcePath(c.escolaId, c.candidaturaId, {documentos:{notas:path}}), path);
  for (const bad of [ids[7]+"/"+c.candidaturaId+"/certificado.pdf", path+"/", path.replace("certificado_001.webp","../other.pdf"),"https://example.org/file.pdf"]) {
    assert.throws(() => documentarySourcePath(c.escolaId,c.candidaturaId,{documentos:{notas:bad}}), /SOURCE_INVALID/);
  }
  assert.equal(documentaryMime(Buffer.from("RIFF0000WEBP")), "image/webp");
  assert.throws(() => documentaryMime(Buffer.from("not an academic document")), /FORMAT_INVALID/);
});
test("documentary actions require distinct target, review hash and exact role", () => {
  assert.equal(isDocumentaryBalcaoRole("diretor"),true);
  assert.equal(isDocumentaryBalcaoRole("admin_financeiro"),false);
  const launch = { acao:"lancar_exame_dependencia", matricula_id:c.matriculaId, dependencia_id:ids[6],
    motivo:"Conferência do resultado académico",sessao_id:ids[7],componente_id:ids[5],nota:12 };
  assert.equal(documentaryBalcaoOperation.safeParse(launch).success,true);
  assert.equal(documentaryBalcaoOperation.safeParse({...launch, turma_disciplina_id:ids[0]}).success,false);
  assert.equal(documentaryBalcaoOperation.safeParse({...launch, nota:21}).success,false);
  assert.equal(documentaryBalcaoOperation.safeParse({acao:"ratificar_dependencia_documental",matricula_id:c.matriculaId,candidatura_id:c.candidaturaId,historico_id:c.historicoId,disciplina_id:c.disciplinaId,escola_origem:"Escola de origem",referencia_documental:"Certificado 001",motivo:launch.motivo}).success,false);
});

test("PAP act shares immutable archive verification and has a distinct finalista/session target", async () => {
  const f = fixture();
  const pap = { escolaId: ids[0], matriculaId: ids[5], sessaoId: ids[7], expectedSha256: c.expectedSha256 };
  let actualPath = "";
  const upload = f.io.uploadOnce;
  f.io.uploadOnce = async (path, value, mime) => { actualPath = path; assert.equal(mime, "application/pdf"); await upload(path, value, mime); };
  const first = await archiveReviewedPapAct(pap, f.io);
  assert.equal(actualPath, [pap.escolaId, "raa-professional", "v1", pap.matriculaId, pap.sessaoId, "acta", c.expectedSha256].join("/"));
  assert.deepEqual(await archiveReviewedPapAct(pap, f.io), first);
  f.corrupt();
  await assert.rejects(archiveReviewedPapAct(pap, f.io), /ARCHIVE_MISMATCH/);
});
test("PAP act rejects non-PDF evidence before archive writes", async () => {
  const f = fixture();
  const image = Buffer.from("RIFF0000WEBP");
  f.io.readSource = async () => new Blob([image]);
  await assert.rejects(archiveReviewedPapAct({ escolaId: ids[0], matriculaId: ids[5], sessaoId: ids[7], expectedSha256: documentarySha256(image) }, f.io), /FORMAT_INVALID/);
  assert.equal(f.writes(), 0);
});
